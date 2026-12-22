import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { MessageView, SetupView, ThreadDetail, ThreadList } from '../lib/client/types';

// npm run live:checklist: checks what the app stored after you followed docs/try-it-live.md with your own phone.
// It only reads. It signs in, finds the thread of your phone, and prints PASS, FAIL or SKIP for each step from the thread as the app
// holds it. It cannot see your handset: a message that is stored as DELIVERED is one that Sent reported delivered, and what
// you saw on the phone is yours to compare. The exit code is 1 when any step fails.

export type Verdict = 'PASS' | 'FAIL' | 'SKIP';

export interface Result {
  name: string;
  verdict: Verdict;
  detail: string;
}

export interface Evidence {
  thread: ThreadDetail;
  // The thread of a second number that never wrote, for the blocked send step. Absent when you did not try it.
  blockedThread?: ThreadDetail | null;
  // The admin's setup page. Null when the signed in person is not an admin.
  setup: SetupView | null;
  // The display name or user name the thread should be held by now, or 'none' for released. Absent: any holder passes.
  assignee?: string;
  now: number;
}

const OPT_OUT = new Set(['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END']);
const OPT_IN = new Set(['START', 'UNSTOP', 'SUBSCRIBE']);
const keyword = (text: string) => text.trim().toUpperCase();
const result = (name: string, verdict: Verdict, detail: string): Result => ({ name, verdict, detail });
const pass = (name: string, detail: string) => result(name, 'PASS', detail);
const fail = (name: string, detail: string) => result(name, 'FAIL', detail);
const skip = (name: string, detail: string) => result(name, 'SKIP', detail);

const inbound = (thread: ThreadDetail, channel?: string): MessageView[] => thread.messages.filter((m) => m.direction === 'inbound' && (channel === undefined || m.channel === channel));
const REACHED = ['SENT', 'DELIVERED', 'READ'];

export function setupStep(setup: SetupView | null): Result {
  const name = 'Setup page shows every item done';
  if (!setup) return skip(name, 'the signed in person is not an admin, so /api/setup was not read. Sign in as an admin to check it');
  const open = setup.items.filter((item) => item.state !== 'done');
  if (open.length === 0) return pass(name, `${setup.items.length} of ${setup.items.length} items are done`);
  return fail(name, `${open.map((item) => `${item.label} is ${item.state}`).join('; ')}. Open /setup for the fix of each`);
}

export function inboundStep(thread: ThreadDetail): Result {
  const name = 'Inbound SMS arrived through the webhook';
  const texts = inbound(thread).filter((m) => m.channel === 'sms' || m.channel === 'mms');
  if (texts.length === 0) return fail(name, 'no inbound SMS is stored for this phone. Send a text to your Sent number first, then see the troubleshooting table');
  const viaWebhook = texts.find((m) => m.source === 'webhook');
  if (viaWebhook) return pass(name, `message ${viaWebhook.id} was stored from a signed webhook event`);
  return fail(name, `${texts.length} inbound SMS found, but each came from reading GET /v3/conversations and none from a webhook event. Sent is not reaching POST /webhooks/sent`);
}

export function conversationStep(thread: ThreadDetail): Result {
  const name = 'Conversation read from Sent matches';
  if (thread.contactId && thread.conversationId) return pass(name, `contact ${thread.contactId}, conversation ${thread.conversationId}`);
  return fail(name, 'the thread has no conversation id, so Sent has not told the app the customer and contact ids. Press Refresh from Sent and run this again');
}

export function replyStep(thread: ThreadDetail): Result {
  const name = 'Free-text reply was sent';
  const replies = thread.messages.filter((m) => m.direction === 'outbound' && m.source === 'reply' && m.templateName === null && m.channel !== 'whatsapp');
  if (replies.length === 0) return fail(name, 'no free-text reply sent from the inbox was found on SMS, RCS or auto. Reply in the thread first');
  const reached = replies.find((m) => REACHED.includes(m.status));
  if (reached) return pass(name, `reply ${reached.id} has status ${reached.status}`);
  if (replies.every((m) => m.status === 'SIMULATED')) return fail(name, 'the reply is SIMULATED: SENT_SANDBOX is on, so Sent checked it and delivered nothing. Set SENT_SANDBOX=false and reply again');
  const last = replies[replies.length - 1] as MessageView;
  return fail(name, `the latest reply has status ${last.status}${last.reasonCode ? ` (${last.reasonCode})` : ''}, not SENT or DELIVERED`);
}

export function whatsappStep(thread: ThreadDetail, now: number): Result[] {
  const indicator = 'WhatsApp window indicator';
  const template = 'WhatsApp template reply when the window is closed';
  const written = inbound(thread, 'whatsapp');
  if (!thread.channels.includes('whatsapp') || written.length === 0) {
    const detail = 'this thread has no inbound WhatsApp message, so the WhatsApp steps were not done';
    return [skip(indicator, detail), skip(template, detail)];
  }
  const window = thread.whatsapp;
  if (!window) return [fail(indicator, 'the thread has WhatsApp messages but the app shows no window'), skip(template, 'no window to check')];
  const closes = Date.parse(window.closesAt);
  const last = Date.parse(window.lastInboundAt);
  const consistent = window.open === now < closes && Math.abs(closes - last - 24 * 3_600_000) < 1000;
  const shown = consistent ? pass(indicator, `the window is ${window.open ? `open until ${window.closesAt}` : `closed since ${window.closesAt}`}, 24 hours after the last inbound WhatsApp message`) : fail(indicator, `the window (open ${window.open}, closes ${window.closesAt}) does not match 24 hours after ${window.lastInboundAt}`);
  if (window.open) return [shown, skip(template, 'the window is still open, so a template is not needed. Run this again after it closes if you want to check the template path')];
  const sent = thread.messages.filter((m) => m.direction === 'outbound' && m.channel === 'whatsapp' && m.templateName !== null && m.source === 'reply');
  if (sent.length === 0) return [shown, fail(template, 'the window is closed and no WhatsApp template reply was sent from the inbox. Send one from the template tab')];
  const reached = sent.find((m) => REACHED.includes(m.status));
  return [shown, reached ? pass(template, `template ${reached.templateName} has status ${reached.status}`) : fail(template, `the template reply has status ${sent[sent.length - 1]?.status}`)];
}

export function blockedStep(thread: ThreadDetail | null | undefined): Result {
  const name = 'A blocked or failed send shows its reason';
  if (!thread) return skip(name, 'no --blocked-phone was given');
  const stopped = thread.messages.filter((m) => m.direction === 'outbound' && ['BLOCKED', 'FAILED', 'FILTERED'].includes(m.status));
  if (stopped.length === 0) return skip(name, 'no blocked or failed send is stored for that phone. The account may have allowed the free-text send, which is a fine result');
  const withoutReason = stopped.filter((m) => !m.reasonCode && !m.reason);
  if (withoutReason.length > 0) return fail(name, `${withoutReason.length} stopped send has no reason from Sent`);
  const shown = thread.blocked;
  if (!shown && thread.messages.at(-1)?.status === stopped.at(-1)?.status) return fail(name, 'the latest send was stopped but the thread shows no blocked indicator. It may have been dismissed with Mark handled');
  const latest = stopped.at(-1) as MessageView;
  return pass(name, `${latest.status} with ${latest.reasonCode ?? 'a reason'}${shown?.help ? ', and the indicator carries advice' : ''}`);
}

export function optOutSteps(thread: ThreadDetail): Result[] {
  const stopName = 'STOP shows the opted-out state';
  const startName = 'START clears it';
  const keywords = inbound(thread).filter((m) => OPT_OUT.has(keyword(m.body)) || OPT_IN.has(keyword(m.body)));
  const lastStop = keywords.findLast((m) => OPT_OUT.has(keyword(m.body)));
  if (!lastStop) return [fail(stopName, 'no inbound STOP is stored. Text STOP to your Sent number'), skip(startName, 'STOP was not sent')];
  const later = keywords.filter((m) => m.createdAt > lastStop.createdAt && OPT_IN.has(keyword(m.body)));
  if (later.length === 0) {
    return [thread.optedOut ? pass(stopName, 'the thread shows the opted-out state and the composer is closed') : fail(stopName, 'STOP arrived but the thread is not marked opted out. Sent sends contact.opt_out: check that the webhook subscribes to contact events'), skip(startName, 'START was not sent yet')];
  }
  return [
    pass(stopName, 'a STOP message is stored, and START came after it. The checklist cannot see the state between the two'),
    thread.optedOut ? fail(startName, 'START arrived after STOP but the thread is still marked opted out. Check that the webhook subscribes to contact events, then Refresh this thread') : pass(startName, 'the thread is no longer opted out'),
  ];
}

export function noteStep(thread: ThreadDetail): Result {
  const name = 'Internal note exists and was not sent';
  if (thread.notes.length === 0) return fail(name, 'no internal note is stored on this thread. Add one in the note tab');
  const leaked = thread.notes.filter((note) => thread.messages.some((m) => m.direction === 'outbound' && m.body.includes(note.body)));
  if (leaked.length > 0) return fail(name, `${leaked.length} note text appears in an outbound message`);
  return pass(name, `${thread.notes.length} note${thread.notes.length === 1 ? '' : 's'} stored, and no outbound message holds a note text`);
}

export function assigneeStep(thread: ThreadDetail, expected?: string): Result {
  const name = 'Take and release changed the assignee';
  const holder = thread.assignedTo;
  if (expected === undefined) {
    return holder ? pass(name, `the thread is held by ${holder.displayName}. A release is not recorded as history, so run again with --assignee none after releasing to check it`) : fail(name, 'the thread has no assignee. Take it as a second person and run this again, or pass --assignee none after a release');
  }
  if (expected.toLowerCase() === 'none') return holder ? fail(name, `the thread is still held by ${holder.displayName}`) : pass(name, 'the thread is released');
  if (!holder) return fail(name, `the thread has no assignee, expected ${expected}`);
  return holder.displayName.toLowerCase() === expected.toLowerCase() ? pass(name, `the thread is held by ${holder.displayName}`) : fail(name, `the thread is held by ${holder.displayName}, expected ${expected}`);
}

export function evaluate(evidence: Evidence): Result[] {
  const { thread } = evidence;
  return [
    setupStep(evidence.setup),
    inboundStep(thread),
    conversationStep(thread),
    replyStep(thread),
    ...whatsappStep(thread, evidence.now),
    blockedStep(evidence.blockedThread),
    ...optOutSteps(thread),
    noteStep(thread),
    assigneeStep(thread, evidence.assignee),
  ];
}

export function render(results: Result[]): string {
  const lines = results.map((r) => `${r.verdict}  ${r.name}: ${r.detail}`);
  const passed = results.filter((r) => r.verdict === 'PASS').length;
  const failed = results.filter((r) => r.verdict === 'FAIL').length;
  const skipped = results.filter((r) => r.verdict === 'SKIP').length;
  lines.push('', `${passed} of ${results.length} passed, ${failed} failed, ${skipped} skipped.`);
  return lines.join('\n');
}

export const USAGE = `Usage:
  npm run live:checklist -- --url <address> --username <name> --password <password> --phone <E.164 number>
                            [--blocked-phone <E.164 number>] [--assignee <name|none>]

  --url            Address of the running app, for example https://abc.ngrok-free.dev or http://127.0.0.1:3000.
  --username       User name to sign in with. An admin also gets the check of the setup page. Default admin.
  --password       Password. The variable INBOX_PASSWORD is read when the flag is missing, which keeps it out of the shell history.
  --phone          Your phone in E.164 form. The thread is found by this number, or by its last four digits.
  --blocked-phone  A second number that never wrote to you, used for the blocked send step.
  --assignee       The display name that should hold the thread now, or "none" after a release.

The run only reads: it signs in, lists threads and reads one. It sends nothing and changes nothing.
Exit code 1 when any step fails.`;

export interface RunDeps {
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

const FLAGS = {
  url: { type: 'string' },
  username: { type: 'string' },
  password: { type: 'string' },
  phone: { type: 'string' },
  'blocked-phone': { type: 'string' },
  assignee: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export class ChecklistError extends Error {}

class Reader {
  private cookie = '';
  constructor(
    private readonly base: string,
    private readonly request: typeof fetch,
  ) {}

  async signIn(username: string, password: string): Promise<void> {
    const response = await this.request(`${this.base}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (!response.ok || !cookie) throw new ChecklistError(`Signing in as ${username} failed with ${response.status}. Check the user name and the password.`);
    this.cookie = cookie;
  }

  async get<T>(path: string, allow: number[] = []): Promise<T | null> {
    const response = await this.request(`${this.base}${path}`, { headers: { cookie: this.cookie } });
    if (allow.includes(response.status)) return null;
    if (!response.ok) throw new ChecklistError(`GET ${path} answered ${response.status}.`);
    return (await response.json()) as T;
  }
}

// The thread of `phone`: the exact number first, then the only thread whose number ends in the same four digits.
async function findThread(reader: Reader, phone: string): Promise<ThreadDetail | null> {
  const last4 = phone.replace(/\D/g, '').slice(-4);
  const all: ThreadList['threads'] = [];
  let cursor: string | null = null;
  do {
    const page: ThreadList | null = await reader.get<ThreadList>(`/api/threads?filter=all&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    if (!page) break;
    all.push(...page.threads);
    cursor = page.nextCursor;
  } while (cursor);
  const exact = all.find((thread) => thread.phone === phone);
  const byDigits = all.filter((thread) => thread.phone.endsWith(last4));
  const found = exact ?? (byDigits.length === 1 ? byDigits[0] : undefined);
  return found ? reader.get<ThreadDetail>(`/api/threads/${found.id}`) : null;
}

export async function run(argv: string[], env: Record<string, string | undefined>, deps: RunDeps = {}): Promise<number> {
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  let values: ReturnType<typeof parseArgs<{ options: typeof FLAGS }>>['values'];
  try {
    values = parseArgs({ args: argv, options: FLAGS }).values;
  } catch (err) {
    error(`${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`);
    return 1;
  }
  if (values.help) {
    log(USAGE);
    return 0;
  }
  const password = values.password ?? env.INBOX_PASSWORD;
  if (!values.url || !password || !values.phone) {
    error(USAGE);
    return 1;
  }

  const reader = new Reader(values.url.replace(/\/+$/, ''), deps.fetch ?? fetch);
  try {
    await reader.signIn(values.username ?? 'admin', password);
    const thread = await findThread(reader, values.phone);
    if (!thread) {
      error(`No thread was found for ${values.phone}. Send a text from that phone to your Sent number first, and check that the address is the app you are testing.`);
      return 1;
    }
    const blockedThread = values['blocked-phone'] ? await findThread(reader, values['blocked-phone']) : null;
    const setup = await reader.get<SetupView>('/api/setup', [403]);
    const results = evaluate({ thread, blockedThread, setup, assignee: values.assignee, now: (deps.now ?? Date.now)() });
    log(render(results));
    return results.some((r) => r.verdict === 'FAIL') ? 1 : 0;
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await run(process.argv.slice(2), process.env));
}
