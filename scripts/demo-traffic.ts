import type { ThreadDetail, ThreadList, ThreadSummary, UserView } from '../lib/client/types';
import { DEMO_CONTACTS } from './demo-data';

// Drives the running demo through the app's own HTTP API and the mock's control route, the way staff and Sent would: an admin signs in
// and adds three people, the first import runs, then each person does their part of the day. Nothing here touches the database.
// The text and the names are fixed, so every run looks the same.

export const DEMO_PASSPHRASE = 'inbox-demo-passphrase';
export const ADMIN_USERNAME = 'admin';
export const LIVE_PHONE = '+12125550103';
export const LIVE_TEXT = 'Thanks, see you Thursday';
export const LIVE_CHANNEL = 'whatsapp';

export const DEMO_PEOPLE = [
  { username: 'ana', displayName: 'Ana' },
  { username: 'ben', displayName: 'Ben' },
  { username: 'chen', displayName: 'Chen' },
] as const;

const scenarioPhone = (scenario: string): string => {
  const found = DEMO_CONTACTS.find((contact) => contact.scenario === scenario);
  if (!found) throw new Error(`The demo data has no scenario ${scenario}.`);
  return found.phone;
};

// Threads that end with a message from the contact, shown unread. The first import marks everything read, so the demo marks these unread.
const UNREAD = ['reschedule-unread', 'whatsapp-open', 'media-only', 'html-text', 'new-patient', 'directions', 'rcs', 'insurance'];
const MARKED_READ = ['rcs', 'insurance'];

export interface DemoDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

export interface DemoSummary {
  people: Array<{ username: string; displayName: string; role: string }>;
  threads: ThreadSummary[];
  webhook: { posted: number; answeredOk: number; failed: number; liveMessageSource: string | null };
}

// A signed in person: a cookie and the JSON rules of the API (a JSON content type on every write).
class Session {
  private cookie = '';
  user: UserView | null = null;

  constructor(
    private readonly base: string,
    private readonly deps: DemoDeps,
  ) {}

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { cookie: this.cookie };
    if (method !== 'GET') headers['content-type'] = 'application/json';
    const response = await this.deps.fetch(`${this.base}${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}), signal: AbortSignal.timeout(90_000) });
    const text = await response.text();
    const parsed = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string });
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${parsed.error ?? text}`);
    return parsed;
  }

  async signIn(username: string, password: string): Promise<UserView> {
    const response = await this.deps.fetch(`${this.base}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(90_000) });
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    const body = (await response.json()) as { user?: UserView; error?: string };
    if (!response.ok || !cookie || !body.user) throw new Error(`Signing in as ${username} failed with ${response.status}: ${body.error ?? 'no session'}`);
    this.cookie = cookie;
    this.user = body.user;
    return body.user;
  }
}

async function mockPost(deps: DemoDeps, mockUrl: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await deps.fetch(`${mockUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return (await response.json()) as Record<string, unknown>;
}

export async function runDemoSetup(baseUrl: string, mockUrl: string, overrides: Partial<DemoDeps> = {}): Promise<DemoSummary> {
  const deps: DemoDeps = { fetch, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log: () => {}, ...overrides };
  const admin = new Session(baseUrl, deps);
  await admin.signIn(ADMIN_USERNAME, DEMO_PASSPHRASE);

  const people = new Map<string, Session>();
  for (const person of DEMO_PEOPLE) {
    deps.log(`Adding ${person.displayName}.`);
    await admin.call('POST', '/api/team', { username: person.username, displayName: person.displayName, role: 'agent', password: DEMO_PASSPHRASE });
    const session = new Session(baseUrl, deps);
    await session.signIn(person.username, DEMO_PASSPHRASE);
    people.set(person.username, session);
  }
  const ana = people.get('ana') as Session;
  const ben = people.get('ben') as Session;
  const chen = people.get('chen') as Session;

  // The first read of the thread list imports the conversations from Sent. A development server compiles the route on the first call.
  deps.log('Importing the conversations from Sent.');
  const expected = DEMO_CONTACTS.length;
  let list: ThreadList = await admin.call('GET', '/api/threads?filter=all&limit=100');
  for (let attempt = 0; list.threads.length < expected && attempt < 60; attempt++) {
    await deps.sleep(500);
    list = await admin.call('GET', '/api/threads?filter=all&limit=100');
  }
  if (list.threads.length !== expected) throw new Error(`Expected ${expected} threads after the first import, found ${list.threads.length}.`);
  const idOf = (scenario: string): string => {
    const phone = scenarioPhone(scenario);
    const found = list.threads.find((thread) => thread.phone === phone);
    if (!found) throw new Error(`The thread of ${phone} was not imported.`);
    return found.id;
  };

  // The import reads messages only. The contact's opt-out flag comes from reading the contact, which a refresh of the thread does.
  await admin.call('POST', `/api/threads/${idOf('opted-out')}/refresh`);

  deps.log('Setting the patient names.');
  for (const contact of DEMO_CONTACTS) await admin.call('PATCH', `/api/threads/${idOf(contact.scenario)}`, { label: contact.label });

  const take = async (who: Session, scenario: string) => who.call('POST', `/api/threads/${idOf(scenario)}/assign`, { assignTo: who.user?.id, expectedAssignee: null });
  deps.log('Ana, Ben and Chen take their threads.');
  await take(ana, 'whatsapp-open');
  await take(ana, 'opted-out');
  await take(ben, 'rcs');
  await take(chen, 'new-patient');

  const note = (who: Session, scenario: string, body: string) => who.call('POST', `/api/threads/${idOf(scenario)}/notes`, { body });
  await note(chen, 'new-patient', 'Booked Monday at 8:45 AM by phone. The confirmation text is still to send.');
  await note(ana, 'whatsapp-closed', 'Offered a reschedule by phone, waiting for a reply');
  await note(ana, 'opted-out', 'Asked us to stop texting. Call only if the result is urgent.');

  await admin.call('POST', `/api/threads/${idOf('closed')}/status`, { status: 'done' });

  for (const scenario of UNREAD) await admin.call('POST', `/api/threads/${idOf(scenario)}/unread`);
  for (const scenario of MARKED_READ) await admin.call('POST', `/api/threads/${idOf(scenario)}/read`);

  // One live message through the mock, so the signed webhook path is used. The thread is polled by id, which does not read from Sent,
  // so it is the webhook that brings the message.
  deps.log('Posting one live WhatsApp message through the mock.');
  const posted = await mockPost(deps, mockUrl, '/__mock/inbound', { from: LIVE_PHONE, channel: LIVE_CHANNEL, text: LIVE_TEXT });
  if (typeof posted.messageId !== 'string') throw new Error(`The mock refused the live message: ${JSON.stringify(posted)}`);
  const liveId = idOf('whatsapp-open');
  let live: ThreadDetail | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    live = await admin.call<ThreadDetail>('GET', `/api/threads/${liveId}`);
    if (live.messages.some((message) => message.id === posted.messageId)) break;
    await deps.sleep(250);
  }
  const arrived = live?.messages.find((message) => message.id === posted.messageId);
  if (!arrived) throw new Error('The live message did not arrive through the webhook within 10 seconds.');

  const state = (await (await deps.fetch(`${mockUrl}/__mock/state`)).json()) as { deliveries?: Array<{ status: number; body: Record<string, unknown> }> };
  const deliveries = state.deliveries ?? [];
  const final: ThreadList = await admin.call('GET', '/api/threads?filter=all&limit=100');
  return {
    people: [{ username: ADMIN_USERNAME, displayName: 'Admin', role: 'admin' }, ...DEMO_PEOPLE.map((p) => ({ ...p, role: 'agent' }))],
    threads: final.threads,
    webhook: {
      posted: deliveries.length,
      answeredOk: deliveries.filter((d) => d.status >= 200 && d.status < 300).length,
      failed: deliveries.filter((d) => d.status < 200 || d.status >= 300).length,
      liveMessageSource: arrived.source,
    },
  };
}
