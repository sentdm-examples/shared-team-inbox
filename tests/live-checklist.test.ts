import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { MessageView, SetupView, ThreadDetail } from '../lib/client/types';
import { assigneeStep, blockedStep, conversationStep, evaluate, inboundStep, noteStep, optOutSteps, render, replyStep, run, setupStep, whatsappStep } from '../scripts/live-checklist';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();

let n = 0;
const message = (over: Partial<MessageView>): MessageView => ({
  id: `m${++n}`,
  direction: 'inbound',
  channel: 'sms',
  status: 'RECEIVED',
  body: 'hello',
  header: null,
  footer: null,
  buttons: [],
  hasMedia: false,
  templateName: null,
  reasonCode: null,
  reason: null,
  sentBy: null,
  source: 'webhook',
  createdAt: at(1),
  ...over,
});

const thread = (over: Partial<ThreadDetail> = {}): ThreadDetail => ({
  id: 't1',
  phone: '+12125550123',
  phoneDisplay: '(212) 555-0123',
  label: null,
  title: '(212) 555-0123',
  region: 'US',
  status: 'open',
  assignedTo: null,
  channels: ['sms'],
  lastChannel: 'sms',
  lastMessageAt: at(1),
  lastMessagePreview: 'hello',
  lastDirection: 'inbound',
  unread: 0,
  optedOut: false,
  blocked: null,
  whatsapp: null,
  contactId: 'c1',
  conversationId: 'conv1',
  messages: [],
  hasOlder: false,
  notes: [],
  gates: [],
  replyChannel: 'sms',
  ...over,
});

const doneSetup = (state: 'done' | 'todo' = 'done'): SetupView => ({
  items: [
    { id: 'api_key', label: 'Sent API key', state: 'done', detail: '' },
    { id: 'webhook', label: 'Webhook at Sent', state, detail: '' },
  ],
  sandbox: false,
  accountId: 'a',
  webhookUrl: null,
  lastSyncAt: null,
  ignoredEvents: [],
});

describe('inbound and conversation steps', () => {
  test('pass when an inbound SMS came from a webhook event', () => {
    assert.equal(inboundStep(thread({ messages: [message({ source: 'webhook' })] })).verdict, 'PASS');
  });
  test('fail when the SMS only came from reading the list, and when there is none', () => {
    const synced = inboundStep(thread({ messages: [message({ source: 'sync' })] }));
    assert.equal(synced.verdict, 'FAIL');
    assert.match(synced.detail, /webhook/);
    assert.equal(inboundStep(thread()).verdict, 'FAIL');
  });
  test('the conversation id must be present', () => {
    assert.equal(conversationStep(thread()).verdict, 'PASS');
    assert.equal(conversationStep(thread({ conversationId: null })).verdict, 'FAIL');
  });
});

describe('replyStep', () => {
  const reply = (status: MessageView['status'], over: Partial<MessageView> = {}) => message({ direction: 'outbound', source: 'reply', status, ...over });
  test('passes at SENT, DELIVERED and READ', () => {
    for (const status of ['SENT', 'DELIVERED', 'READ'] as const) assert.equal(replyStep(thread({ messages: [reply(status)] })).verdict, 'PASS');
  });
  test('fails with a sandbox hint for SIMULATED, and for QUEUED or FAILED', () => {
    assert.match(replyStep(thread({ messages: [reply('SIMULATED')] })).detail, /SENT_SANDBOX/);
    assert.equal(replyStep(thread({ messages: [reply('QUEUED')] })).verdict, 'FAIL');
    assert.equal(replyStep(thread({ messages: [reply('FAILED', { reasonCode: 'X' })] })).verdict, 'FAIL');
  });
  test('a template reply or a message that did not come from the inbox is not a free-text reply', () => {
    assert.equal(replyStep(thread({ messages: [reply('DELIVERED', { templateName: 't' }), reply('DELIVERED', { source: 'sync' })] })).verdict, 'FAIL');
  });
});

describe('whatsappStep', () => {
  const win = (hoursAgo: number) => ({ open: hoursAgo < 24, lastInboundAt: at(hoursAgo), closesAt: new Date(NOW - hoursAgo * HOUR + 24 * HOUR).toISOString() });
  test('skips both steps without a WhatsApp message', () => {
    assert.deepEqual(whatsappStep(thread(), NOW).map((r) => r.verdict), ['SKIP', 'SKIP']);
  });
  test('an open window passes and the template step is skipped', () => {
    const t = thread({ channels: ['sms', 'whatsapp'], whatsapp: win(2), messages: [message({ channel: 'whatsapp' })] });
    assert.deepEqual(whatsappStep(t, NOW).map((r) => r.verdict), ['PASS', 'SKIP']);
  });
  test('a closed window needs a template reply that reached Sent', () => {
    const base = { channels: ['whatsapp' as const], whatsapp: win(30) };
    const inboundOnly = thread({ ...base, messages: [message({ channel: 'whatsapp', createdAt: at(30) })] });
    assert.deepEqual(whatsappStep(inboundOnly, NOW).map((r) => r.verdict), ['PASS', 'FAIL']);
    const answered = thread({ ...base, messages: [message({ channel: 'whatsapp' }), message({ direction: 'outbound', channel: 'whatsapp', templateName: 'reopen_conversation', status: 'DELIVERED', source: 'reply' })] });
    assert.deepEqual(whatsappStep(answered, NOW).map((r) => r.verdict), ['PASS', 'PASS']);
  });
  test('a window that disagrees with 24 hours after the last inbound message fails', () => {
    const t = thread({ channels: ['whatsapp'], whatsapp: { open: true, lastInboundAt: at(2), closesAt: at(-30) }, messages: [message({ channel: 'whatsapp' })] });
    assert.equal(whatsappStep(t, NOW)[0]?.verdict, 'FAIL');
  });
});

describe('blockedStep', () => {
  test('skips when no second number was given or nothing was stopped', () => {
    assert.equal(blockedStep(null).verdict, 'SKIP');
    assert.equal(blockedStep(thread({ messages: [message({})] })).verdict, 'SKIP');
  });
  test('passes when a stopped send carries its code and the indicator shows it', () => {
    const stopped = message({ direction: 'outbound', status: 'BLOCKED', reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation' });
    const blocked = { messageId: stopped.id, status: 'BLOCKED' as const, code: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'x', help: 'Send a template', at: at(1) };
    const result = blockedStep(thread({ messages: [stopped], blocked }));
    assert.equal(result.verdict, 'PASS');
    assert.match(result.detail, /CONVERSATION_TEMPLATE_REQUIRED/);
  });
  test('fails when a stopped send has no reason', () => {
    assert.equal(blockedStep(thread({ messages: [message({ direction: 'outbound', status: 'FAILED' })] })).verdict, 'FAIL');
  });
});

describe('optOutSteps', () => {
  const stop = message({ body: 'STOP', createdAt: at(5) });
  const start = message({ body: 'start', createdAt: at(3) });
  test('fails without a STOP', () => {
    assert.deepEqual(optOutSteps(thread()).map((r) => r.verdict), ['FAIL', 'SKIP']);
  });
  test('STOP alone must leave the thread opted out', () => {
    assert.deepEqual(optOutSteps(thread({ messages: [stop], optedOut: true })).map((r) => r.verdict), ['PASS', 'SKIP']);
    assert.equal(optOutSteps(thread({ messages: [stop], optedOut: false }))[0]?.verdict, 'FAIL');
  });
  test('START after STOP must clear it', () => {
    assert.deepEqual(optOutSteps(thread({ messages: [stop, start], optedOut: false })).map((r) => r.verdict), ['PASS', 'PASS']);
    assert.equal(optOutSteps(thread({ messages: [stop, start], optedOut: true }))[1]?.verdict, 'FAIL');
  });
});

describe('noteStep and assigneeStep', () => {
  const note = { id: 'n1', author: { id: 'u1', displayName: 'Ana' }, body: 'Call back after lunch', createdAt: at(1) };
  test('a note passes when no outbound message holds its text', () => {
    assert.equal(noteStep(thread({ notes: [note] })).verdict, 'PASS');
    assert.equal(noteStep(thread()).verdict, 'FAIL');
  });
  test('a note whose text went out fails', () => {
    assert.equal(noteStep(thread({ notes: [note], messages: [message({ direction: 'outbound', body: 'Hi. Call back after lunch' })] })).verdict, 'FAIL');
  });
  test('the assignee is compared with the expected name, and none means released', () => {
    const held = thread({ assignedTo: { id: 'u2', displayName: 'Ben' } });
    assert.equal(assigneeStep(held).verdict, 'PASS');
    assert.equal(assigneeStep(thread()).verdict, 'FAIL');
    assert.equal(assigneeStep(held, 'ben').verdict, 'PASS');
    assert.equal(assigneeStep(held, 'Chen').verdict, 'FAIL');
    assert.equal(assigneeStep(held, 'none').verdict, 'FAIL');
    assert.equal(assigneeStep(thread(), 'none').verdict, 'PASS');
  });
});

describe('setupStep and render', () => {
  test('passes on all done, fails on an open item, skips without admin rights', () => {
    assert.equal(setupStep(doneSetup()).verdict, 'PASS');
    assert.match(setupStep(doneSetup('todo')).detail, /Webhook at Sent is todo/);
    assert.equal(setupStep(null).verdict, 'SKIP');
  });
  test('the report counts the verdicts', () => {
    const text = render(evaluate({ thread: thread(), setup: null, now: NOW }));
    assert.match(text, /passed, \d+ failed, \d+ skipped\.$/);
  });
});

describe('run', () => {
  const full = thread({
    channels: ['sms'],
    assignedTo: { id: 'u2', displayName: 'Ben' },
    notes: [{ id: 'n1', author: { id: 'u1', displayName: 'Ana' }, body: 'private words', createdAt: at(1) }],
    messages: [
      message({ source: 'webhook', createdAt: at(8) }),
      message({ direction: 'outbound', source: 'reply', status: 'DELIVERED', createdAt: at(7) }),
      message({ body: 'STOP', createdAt: at(6) }),
      message({ body: 'START', createdAt: at(5) }),
    ],
  });

  function fakeFetch(options: { loginStatus?: number; threads?: ThreadDetail[]; setupStatus?: number } = {}): { fetch: typeof fetch; calls: string[] } {
    const calls: string[] = [];
    const impl = async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
      if (url.pathname === '/api/session/login') return options.loginStatus === 401 ? json({ error: 'no' }, 401) : json({ ok: true }, 200, { 'set-cookie': 'inbox_session=abc; HttpOnly' });
      if (url.pathname === '/api/threads') return json({ threads: (options.threads ?? [full]).map((t) => ({ ...t, messages: undefined })), nextCursor: null });
      if (url.pathname === '/api/threads/t1') return json(full);
      if (url.pathname === '/api/setup') return options.setupStatus === 403 ? json({ error: 'admin' }, 403) : json(doneSetup());
      return json({}, 404);
    };
    return { fetch: impl as typeof fetch, calls };
  }
  const capture = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, deps: { log: (l: string) => out.push(l), error: (l: string) => err.push(l), now: () => NOW } };
  };
  const args = ['--url', 'http://127.0.0.1:3000', '--password', 'pw', '--phone', '+12125550123'];

  test('prints a verdict per step, exits 0 when none fails, 1 when one does, and only reads', async () => {
    const { out, deps } = capture();
    const f = fakeFetch();
    assert.equal(await run(args, {}, { ...deps, fetch: f.fetch }), 0);
    assert.match(out.join('\n'), /PASS {2}Inbound SMS arrived through the webhook/);
    const wrong = capture();
    assert.equal(await run([...args, '--assignee', 'Chen'], {}, { ...wrong.deps, fetch: f.fetch }), 1);
    assert.match(wrong.out.join('\n'), /FAIL {2}Take and release/);
    assert.ok(f.calls.every((call) => call.startsWith('GET') || call === 'POST /api/session/login'));
  });

  test('finds the thread by the last four digits when the number is written differently', async () => {
    const { out, deps } = capture();
    const code = await run(['--url', 'http://127.0.0.1:3000', '--password', 'pw', '--phone', '+1 415 555 0123'], {}, { ...deps, fetch: fakeFetch().fetch });
    assert.match(out.join('\n'), /Inbound SMS/);
    assert.equal(code, 0);
  });

  test('reads the password from INBOX_PASSWORD, exits 1 on a bad sign in, an unknown phone or missing flags', async () => {
    const ok = capture();
    await run(args.filter((a) => a !== '--password' && a !== 'pw'), { INBOX_PASSWORD: 'pw' }, { ...ok.deps, fetch: fakeFetch().fetch });
    assert.ok(ok.out.length > 0);
    const bad = capture();
    assert.equal(await run(args, {}, { ...bad.deps, fetch: fakeFetch({ loginStatus: 401 }).fetch }), 1);
    assert.match(bad.err.join('\n'), /Signing in/);
    const none = capture();
    assert.equal(await run(['--url', 'http://127.0.0.1:3000', '--password', 'pw', '--phone', '+12125550199'], {}, { ...none.deps, fetch: fakeFetch().fetch }), 1);
    assert.match(none.err.join('\n'), /No thread was found/);
    assert.equal(await run([], {}, capture().deps), 1);
  });

  test('a non admin gets a SKIP for the setup step', async () => {
    const { out, deps } = capture();
    await run(args, {}, { ...deps, fetch: fakeFetch({ setupStatus: 403 }).fetch });
    assert.match(out.join('\n'), /SKIP {2}Setup page/);
  });
});
