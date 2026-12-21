import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, describe, test } from 'node:test';
import { DEMO_CONTACTS, demoSeed } from '../scripts/demo-data';
import { conversationIdFor, MOCK_API_KEY, type MockSeed, type MockSent, startMock } from '../scripts/mock-sent';
import { verifySignature } from '../src/signature';

const SECRET = `whsec_${Buffer.from('mock-test-secret-0123456789').toString('base64')}`;
const NOW = Date.parse('2026-12-18T12:00:00Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NAMESPACE = '9f4e6a2c-0b1d-4c3e-8a5f-2d7e6c1b0a99';
const ALICE = '+12125550120';
const BOB = '+12125550121';

interface Received {
  headers: Record<string, string>;
  raw: Buffer;
  body: { field: string; event: string; timestamp: string; payload: Record<string, unknown> };
}

interface Hook {
  url: string;
  received: Received[];
  answer: number;
  close(): Promise<void>;
}

async function startHook(): Promise<Hook> {
  const received: Received[] = [];
  const hook: Hook = { url: '', received, answer: 200, close: async () => {} };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      received.push({ headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])), raw, body: JSON.parse(raw.toString('utf8')) });
      res.writeHead(hook.answer, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  hook.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks/sent`;
  hook.close = async () => {
    server.close();
    server.closeAllConnections();
  };
  return hook;
}

// The answers are checked field by field, so the parsed JSON is left loose on purpose.
// biome-ignore lint/suspicious/noExplicitAny: test JSON
type Json = any;

const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

interface Harness {
  mock: MockSent;
  hook: Hook;
  clock: { now: number };
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: Json }>;
}

async function harness(seed: MockSeed | 'demo' | 'empty' = 'empty', options: { webhook?: boolean } = {}): Promise<Harness> {
  const hook = await startHook();
  const clock = { now: NOW };
  const mock = await startMock({ port: 0, webhookSecret: SECRET, webhookUrl: options.webhook ? hook.url : undefined, now: () => clock.now, seed, deliveryDelayMs: 20 });
  cleanups.push(async () => {
    await mock.close();
    await hook.close();
  });
  const call: Harness['call'] = async (method, path, body, headers = {}) => {
    const key: Record<string, string> = path.startsWith('/__mock') ? {} : { 'x-api-key': MOCK_API_KEY };
    const res = await fetch(`${mock.url}${path}`, {
      method,
      headers: { ...key, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  return { mock, hook, clock, call };
}

async function waitFor(check: () => boolean, what: string, timeoutMs = 4000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const v5 = (name: string) => {
  const bytes = createHash('sha1').update(Buffer.from(NAMESPACE.replace(/-/g, ''), 'hex')).update(name).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const seedOf = (messages: MockSeed['messages']): MockSeed => ({ contacts: [], messages, templates: [] });
const inboundSeed = (phone: string, channel: 'sms' | 'whatsapp', ageMs: number, text = 'Hello'): MockSeed['messages'][number] => ({ phone, direction: 'INBOUND', channel, text, status: 'RECEIVED', at: NOW - ageMs });
const reminderSeed = (phone: string, ageMs: number): MockSeed['messages'][number] => ({ phone, direction: 'OUTBOUND', channel: 'sms', text: 'Reminder', status: 'DELIVERED', at: NOW - ageMs, templateName: 'appointment_reminder' });
const withTemplates = (seed: MockSeed): MockSeed => ({ ...seed, templates: demoSeed(NOW).templates });

const send = (h: Harness, body: Record<string, unknown>, headers?: Record<string, string>) => h.call('POST', '/v3/messages', body, headers);
const last = (h: Harness) => h.mock.state.messages[h.mock.state.messages.length - 1];

describe('envelopes and auth', () => {
  test('a wrong or missing key gets 401 in the error envelope', async () => {
    const h = await harness();
    for (const headers of [{} as Record<string, string>, { 'x-api-key': 'another-key' }]) {
      const res = await fetch(`${h.mock.url}/v3/me`, { headers });
      const json: Json = await res.json();
      assert.equal(res.status, 401);
      assert.equal(json.success, false);
      assert.equal(json.status, 401);
      assert.equal(json.error.code, 'AUTH_002');
      assert.ok(json.error.doc_url);
      assert.equal(json.meta.version, 'v3');
    }
  });

  test('/v3/me answers the organization in the success envelope', async () => {
    const h = await harness();
    const res = await h.call('GET', '/v3/me');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.error, null);
    assert.match(res.json.meta.request_id, /^req_/);
    assert.equal(res.json.data.id, h.mock.accountId);
    assert.equal(res.json.data.channels.sms.phone_number, '+12125550100');
    assert.equal(res.json.data.channels.rcs.configured, false);
    assert.deepEqual(res.json.data.profiles, []);
  });

  test('x-profile-id and the idempotency key are recorded', async () => {
    const h = await harness();
    await h.call('GET', '/v3/conversations?page=2&page_size=5', undefined, { 'x-profile-id': 'profile-one' });
    const seen = h.mock.state.requests[0];
    assert.equal(seen?.profileId, 'profile-one');
    assert.deepEqual(seen?.query, { page: '2', page_size: '5' });
    assert.equal(seen?.path, '/v3/conversations');
  });

  test('another api key can be set', async () => {
    const mock = await startMock({ port: 0, webhookSecret: SECRET, apiKey: 'custom-key', accountId: 'acct-one' });
    cleanups.push(() => mock.close());
    assert.equal((await fetch(`${mock.url}/v3/me`, { headers: { 'x-api-key': MOCK_API_KEY } })).status, 401);
    const ok = await fetch(`${mock.url}/v3/me`, { headers: { 'x-api-key': 'custom-key' } });
    const json: Json = await ok.json();
    assert.equal(json.data.id, 'acct-one');
    assert.equal(mock.accountId, 'acct-one');
  });
});

describe('conversations', () => {
  test('paging is validated', async () => {
    const h = await harness();
    for (const query of ['page=0', 'page=-1', 'page=abc', 'page_size=0', 'page_size=101', 'page_size=x']) {
      const res = await h.call('GET', `/v3/conversations?${query}`);
      assert.equal(res.status, 400, query);
      assert.equal(res.json.error.code, 'VALIDATION_001');
      assert.equal(res.json.success, false);
    }
    const good = await h.call('GET', '/v3/conversations?page=1&page_size=100');
    assert.equal(good.status, 200);
    assert.deepEqual(good.json.data.pagination, { page: 1, page_size: 100, total_count: 0, total_pages: 0, has_more: false, cursors: null });
  });

  test('messages come newest first, in pages, with the live field set', async () => {
    const messages: MockSeed['messages'] = [
      inboundSeed(ALICE, 'sms', 3 * HOUR, 'oldest'),
      inboundSeed(ALICE, 'sms', 1 * HOUR, 'newest'),
      inboundSeed(BOB, 'sms', 2 * HOUR, 'middle'),
    ];
    const h = await harness(seedOf(messages));
    const first = await h.call('GET', '/v3/conversations?page=1&page_size=2');
    assert.deepEqual(first.json.data.messages.map((m: Json) => m.message_body.content), ['newest', 'middle']);
    assert.deepEqual(first.json.data.pagination, { page: 1, page_size: 2, total_count: 3, total_pages: 2, has_more: true, cursors: null });
    const second = await h.call('GET', '/v3/conversations?page=2&page_size=2');
    assert.deepEqual(second.json.data.messages.map((m: Json) => m.message_body.content), ['oldest']);
    assert.equal(second.json.data.pagination.has_more, false);

    const message = first.json.data.messages[0];
    assert.deepEqual(Object.keys(message), [
      'id', 'customer_id', 'contact_id', 'phone', 'phone_international', 'region_code', 'parent_message_id', 'template_id', 'template_name', 'template_category',
      'channel', 'message_body', 'status', 'direction', 'created_at', 'price', 'active_contact_price', 'events',
    ]);
    assert.deepEqual(Object.keys(message.message_body), ['header', 'content', 'footer', 'buttons', 'subject', 'media', 'headerMedia']);
    assert.match(message.created_at, /^2026-12-18T11:00:00\.000000\+00:00$/);
    assert.equal(message.customer_id, h.mock.accountId);
    assert.equal(message.events, null);
    assert.equal(message.direction, 'INBOUND');
  });

  test('reason_code and reason exist only on messages that have them', async () => {
    const h = await harness(
      seedOf([
        inboundSeed(ALICE, 'sms', 3 * HOUR),
        { phone: ALICE, direction: 'OUTBOUND', channel: 'auto', text: 'x', status: 'BLOCKED', at: NOW - HOUR, reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation' },
      ]),
    );
    const [blocked, plain] = (await h.call('GET', '/v3/conversations')).json.data.messages;
    assert.equal(blocked.reason_code, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(blocked.reason, 'No open conversation');
    assert.equal('reason_code' in plain, false);
    assert.equal('reason' in plain, false);
  });

  test('the conversation id is the uuid v5 of customer_id:contact_id and selects one contact', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', 3 * HOUR, 'a1'), inboundSeed(BOB, 'sms', 2 * HOUR, 'b1'), inboundSeed(ALICE, 'whatsapp', HOUR, 'a2')]));
    const alice = h.mock.state.contacts.find((c) => c.phone_number === ALICE);
    assert.ok(alice);
    assert.equal(alice.id, v5(ALICE));
    const id = conversationIdFor(alice.customer_id, alice.id);
    assert.equal(id, v5(`${alice.customer_id}:${alice.id}`.toLowerCase()));
    assert.equal(id[14], '5');
    const res = await h.call('GET', `/v3/conversations/${id}`);
    assert.deepEqual(res.json.data.messages.map((m: Json) => m.message_body.content), ['a2', 'a1']);
    assert.ok(res.json.data.messages.every((m: Json) => m.contact_id === alice.id));
    const unknown = await h.call('GET', `/v3/conversations/${v5('nobody')}`);
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.json.data.messages, []);
    assert.equal((await h.call('GET', `/v3/conversations/${id}?page=0`)).status, 400);
  });

  test('contact ids are the same across runs', async () => {
    const one = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR)]));
    const two = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR)]));
    assert.equal(one.mock.state.contacts[0]?.id, two.mock.state.contacts[0]?.id);
  });
});

describe('contacts, templates and webhooks routes', () => {
  test('contacts by id and by phone, with the E.164 check', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR)]));
    const list = await h.call('GET', `/v3/contacts?phone=${encodeURIComponent(ALICE)}`);
    assert.equal(list.json.data.contacts.length, 1);
    assert.equal(list.json.data.pagination.total_count, 1);
    const contact = list.json.data.contacts[0];
    assert.deepEqual(Object.keys(contact), [
      'id', 'customer_id', 'phone_number', 'format_e164', 'format_international', 'format_national', 'format_rfc', 'country_code', 'region_code',
      'available_channels', 'default_channel', 'opt_out', 'is_inherited', 'created_at', 'updated_at',
    ]);
    assert.equal(contact.available_channels, 'sms,whatsapp');
    assert.equal(contact.opt_out, false);
    assert.equal(contact.is_inherited, false);
    assert.equal((await h.call('GET', `/v3/contacts/${contact.id}`)).json.data.phone_number, ALICE);
    assert.equal((await h.call('GET', '/v3/contacts/nope')).status, 404);
    const bad = await h.call('GET', '/v3/contacts?phone=2125550120');
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'VALIDATION_002');
    assert.equal(bad.json.error.message, 'Invalid phone number format');
    assert.equal((await h.call('GET', `/v3/contacts?phone=${encodeURIComponent(BOB)}`)).json.data.contacts.length, 0);
  });

  test('templates include approved and non approved ones with numbered variables', async () => {
    const h = await harness('demo');
    const res = await h.call('GET', '/v3/templates?page=1&page_size=100');
    const templates = res.json.data.templates;
    assert.deepEqual(templates.map((t: Json) => t.status).sort(), ['APPROVED', 'APPROVED', 'APPROVED', 'APPROVED', 'DRAFT', 'PENDING']);
    const reminder = templates.find((t: Json) => t.name === 'appointment_reminder');
    assert.deepEqual(reminder.variables, ['customer_name', 'appointment_time']);
    assert.match(reminder.definition.body.sms.template, /^Hi \{\{0:variable\}\}, .* \{\{1:variable\}\}\./);
    assert.deepEqual(reminder.definition.body.sms.variables[1], { id: 1, name: 'appointment_time', type: 'variable', props: { variableType: 'text', sample: 'Tuesday at 10:00 AM' } });
    assert.equal(reminder.definition.definitionVersion, '1.0');
    assert.equal(reminder.is_published, true);
    assert.equal(res.json.data.pagination.total_count, 6);
  });

  test('the webhook list names the url the mock posts to', async () => {
    const h = await harness('empty', { webhook: true });
    const res = await h.call('GET', '/v3/webhooks');
    assert.equal(res.json.data.webhooks[0].endpoint_url, h.hook.url);
    assert.equal(res.json.data.webhooks[0].webhook_version, 2);
  });
});

describe('POST /v3/messages', () => {
  test('exactly one of text and template', async () => {
    const h = await harness('demo');
    for (const body of [{ to: [ALICE] }, { to: [ALICE], text: 'hi', template: { name: 'thanks_for_visiting', parameters: { customer_name: 'A' } } }]) {
      const res = await send(h, body);
      assert.equal(res.status, 400);
      assert.equal(res.json.error.code, 'VALIDATION_001');
      assert.deepEqual(res.json.error.details, { template: ["Provide exactly one of 'template' or 'text'"] });
    }
  });

  test('recipients, template and variables are validated', async () => {
    const h = await harness('demo');
    const before = h.mock.state.messages.length;
    assert.equal((await send(h, { to: [], text: 'hi' })).status, 400);
    assert.equal((await send(h, { to: ['2125550120'], text: 'hi' })).status, 400);
    assert.equal((await send(h, { to: [ALICE], template: { name: 'no_such_template' } })).status, 400);
    assert.equal((await send(h, { to: [ALICE], template: { name: 'new_patient_welcome', parameters: { customer_name: 'A' } } })).status, 400);
    assert.equal((await send(h, { to: [ALICE], template: { name: 'insurance_update', parameters: { customer_name: 'A' } } })).status, 400);
    const missing = await send(h, { to: [ALICE], template: { name: 'appointment_reminder', parameters: { customer_name: 'Alice' } } });
    assert.equal(missing.status, 400);
    assert.equal(missing.json.error.code, 'VALIDATION_001');
    assert.deepEqual(missing.json.error.details, { parameters: ["Missing value for variable 'appointment_time'"] });
    assert.equal((await send(h, { to: [ALICE], text: 'hi', channel: ['telegram'] })).status, 400);
    assert.equal(h.mock.state.messages.length, before);
  });

  test('a template send answers 202 with recipients and renders the text', async () => {
    const h = await harness('demo');
    const res = await send(h, { to: [ALICE], template: { name: 'appointment_reminder', parameters: { customer_name: 'Alice', appointment_time: 'Monday at 9:00 AM' } } });
    assert.equal(res.status, 202);
    assert.equal(res.json.data.status, 'QUEUED');
    assert.equal(res.json.data.template_name, 'appointment_reminder');
    const [recipient] = res.json.data.recipients;
    assert.equal(recipient.to, ALICE);
    assert.equal(recipient.body, 'Hi Alice, this is Maple Street Dental. Your appointment is on Monday at 9:00 AM. Reply here if you need to change it.');
    const stored = last(h);
    assert.equal(stored?.id, recipient.message_id);
    assert.equal(stored?.channel, 'whatsapp');
    assert.equal(stored?.status, 'QUEUED');
    assert.equal(stored?.direction, 'OUTBOUND');
  });

  test('a template by id works, and a free-form answer names FREE_TEXT_SYS_TEMPLATE', async () => {
    const h = await harness(withTemplates(seedOf([inboundSeed(ALICE, 'sms', HOUR)])));
    const tpl = h.mock.state.templates.find((t) => t.name === 'thanks_for_visiting');
    const byId = await send(h, { to: [BOB], template: { id: tpl?.id, parameters: { customer_name: 'Bob' } } });
    assert.equal(byId.status, 202);
    assert.equal(byId.json.data.template_id, tpl?.id);
    const free = await send(h, { to: [ALICE], text: 'See you soon' });
    assert.equal(free.json.data.template_name, 'FREE_TEXT_SYS_TEMPLATE');
    assert.equal(last(h)?.template_name, 'FREE_TEXT_SYS_TEMPLATE');
  });

  test('the idempotency key replays the first answer without a second message', async () => {
    const h = await harness('demo');
    const body = { to: [ALICE], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'Alice' } } };
    const before = h.mock.state.messages.length;
    const one = await send(h, body, { 'idempotency-key': 'reply-key-0001' });
    const two = await send(h, body, { 'idempotency-key': 'reply-key-0001' });
    assert.equal(one.status, 202);
    assert.equal(two.status, 202);
    assert.equal(two.json.data.recipients[0].message_id, one.json.data.recipients[0].message_id);
    assert.equal(h.mock.state.messages.length, before + 1);
    const other = await send(h, body, { 'idempotency-key': 'reply-key-0002' });
    assert.notEqual(other.json.data.recipients[0].message_id, one.json.data.recipients[0].message_id);
    assert.equal(h.mock.state.messages.length, before + 2);
    assert.equal(h.mock.state.requests.filter((r) => r.idempotencyKey === 'reply-key-0001').length, 2);
  });

  test('a sandbox send validates, answers 202 and stores nothing', async () => {
    const h = await harness('demo', { webhook: true });
    const before = h.mock.state.messages.length;
    const contacts = h.mock.state.contacts.length;
    const res = await send(h, { to: [ALICE], text: 'hi', sandbox: true });
    assert.equal(res.status, 202);
    assert.match(res.json.data.recipients[0].message_id, /^[0-9a-f-]{36}$/);
    assert.equal((await send(h, { to: [ALICE], sandbox: true })).status, 400);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(h.mock.state.messages.length, before);
    assert.equal(h.mock.state.contacts.length, contacts);
    assert.equal(h.mock.state.deliveries.length, 0);
    assert.equal(h.hook.received.length, 0);
  });

  test('one message per recipient and per channel', async () => {
    const h = await harness('demo');
    const res = await send(h, { to: [ALICE, BOB], channel: ['sms', 'whatsapp'], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'X' } } });
    assert.equal(res.json.data.recipients.length, 4);
    assert.equal(h.mock.state.messages.filter((m) => m.status === 'QUEUED').length, 4);
    const bad = await send(h, { to: [ALICE], channel: ['rcs'], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'X' } } });
    assert.equal(bad.status, 400);
  });
});

describe('free-form gates', () => {
  test('WhatsApp is open at 23 h 59 min after the last inbound and closed at 24 h 1 min', async () => {
    const open = await harness(seedOf([inboundSeed(ALICE, 'whatsapp', 23 * HOUR + 59 * MIN)]));
    assert.equal((await send(open, { to: [ALICE], text: 'Hello', channel: ['whatsapp'] })).status, 202);
    assert.equal(last(open)?.status, 'QUEUED');
    assert.equal(last(open)?.channel, 'whatsapp');

    const shut = await harness(seedOf([inboundSeed(ALICE, 'whatsapp', 24 * HOUR + MIN)]));
    assert.equal((await send(shut, { to: [ALICE], text: 'Hello', channel: ['whatsapp'] })).status, 202);
    const failed = last(shut);
    assert.equal(failed?.status, 'FAILED');
    assert.equal(failed?.reason_code, 'WHATSAPP_TEMPLATE_REQUIRED');
    assert.equal(failed?.reason, 'Only a template message can be sent outside the 24-hour customer service window');
  });

  test('the WhatsApp window follows the injected clock', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'whatsapp', 23 * HOUR)]));
    await send(h, { to: [ALICE], text: 'one', channel: ['whatsapp'] });
    assert.equal(last(h)?.status, 'QUEUED');
    h.clock.now += 2 * HOUR;
    await send(h, { to: [ALICE], text: 'two', channel: ['whatsapp'] });
    assert.equal(last(h)?.status, 'FAILED');
  });

  test('a STOP keyword does not open the WhatsApp window, and an SMS inbound does not either', async () => {
    const stop = await harness(seedOf([inboundSeed(ALICE, 'whatsapp', HOUR, ' stop ')]));
    await send(stop, { to: [ALICE], text: 'Hello', channel: ['whatsapp'] });
    assert.equal(last(stop)?.status, 'FAILED');
    const sms = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR)]));
    await send(sms, { to: [ALICE], text: 'Hello', channel: ['whatsapp'] });
    assert.equal(last(sms)?.status, 'FAILED');
  });

  test('SMS free-form is allowed once the contact ever replied, however long ago', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', 90 * DAY)]));
    await send(h, { to: [ALICE], text: 'Hello', channel: ['sms'] });
    assert.equal(last(h)?.status, 'QUEUED');
    assert.equal(last(h)?.channel, 'sms');
  });

  test('a contact who never replied is blocked on free-form, as auto, with the reason', async () => {
    const h = await harness();
    const res = await send(h, { to: [ALICE], text: 'Hello' });
    assert.equal(res.status, 202);
    const blocked = last(h);
    assert.equal(blocked?.status, 'BLOCKED');
    assert.equal(blocked?.channel, 'auto');
    assert.equal(blocked?.reason_code, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(blocked?.reason, 'No open conversation with this contact. Send an approved template to start one before sending free-form content.');
    await send(h, { to: [ALICE], text: 'Hello again', channel: ['sms'] });
    assert.equal(last(h)?.status, 'BLOCKED');
    assert.equal(last(h)?.channel, 'auto');
  });

  test('a bare opt-out keyword is not a reply', async () => {
    for (const word of ['STOP', 'cancel', ' Unsubscribe ', 'QUIT', 'end']) {
      const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR, word)]));
      await send(h, { to: [ALICE], text: 'Hello', channel: ['sms'] });
      assert.equal(last(h)?.status, 'BLOCKED', word);
    }
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR, 'Please stop by on Friday')]));
    await send(h, { to: [ALICE], text: 'Hello', channel: ['sms'] });
    assert.equal(last(h)?.status, 'QUEUED');
  });

  test('a template within 7 days opens free-form SMS, an older one does not', async () => {
    const recent = await harness(withTemplates(seedOf([reminderSeed(ALICE, 6 * DAY + 23 * HOUR)])));
    await send(recent, { to: [ALICE], text: 'Hello' });
    assert.equal(last(recent)?.status, 'QUEUED');
    const old = await harness(withTemplates(seedOf([reminderSeed(ALICE, 7 * DAY + HOUR)])));
    await send(old, { to: [ALICE], text: 'Hello' });
    assert.equal(last(old)?.status, 'BLOCKED');
  });

  test('a template that was blocked or failed does not open a conversation', async () => {
    const h = await harness(
      withTemplates(seedOf([{ phone: ALICE, direction: 'OUTBOUND', channel: 'sms', text: 'x', status: 'FAILED', at: NOW - HOUR, templateName: 'appointment_reminder' }])),
    );
    await send(h, { to: [ALICE], text: 'Hello' });
    assert.equal(last(h)?.status, 'BLOCKED');
  });

  test('a template send then opens the conversation for free-form', async () => {
    const h = await harness('demo');
    await send(h, { to: [ALICE], text: 'First' });
    assert.equal(last(h)?.status, 'BLOCKED');
    await send(h, { to: [ALICE], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'Alice' } } });
    assert.equal(last(h)?.status, 'QUEUED');
    await send(h, { to: [ALICE], text: 'Second' });
    assert.equal(last(h)?.status, 'QUEUED');
  });

  test('an opted out contact is filtered for text and for templates', async () => {
    const h = await harness(
      withTemplates({ contacts: [{ phone: ALICE, optOut: true }], messages: [inboundSeed(ALICE, 'sms', HOUR, 'Hi')], templates: [] }),
    );
    await send(h, { to: [ALICE], text: 'Hello' });
    const filtered = last(h);
    assert.equal(filtered?.status, 'FILTERED');
    assert.equal(filtered?.reason_code, 'BUSINESS_004');
    assert.equal(filtered?.reason, 'The recipient has opted out of messages');
    await send(h, { to: [ALICE], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'Alice' } } });
    assert.equal(last(h)?.status, 'FILTERED');
  });

  test('templates are accepted for a contact that never wrote, on WhatsApp too', async () => {
    const h = await harness('demo');
    await send(h, { to: [ALICE], channel: ['whatsapp'], template: { name: 'reopen_conversation', parameters: { customer_name: 'Alice', business_name: 'Maple Street Dental' } } });
    assert.equal(last(h)?.status, 'QUEUED');
    assert.equal(last(h)?.channel, 'whatsapp');
    assert.equal(last(h)?.reason_code, undefined);
  });

  test('channel auto picks WhatsApp while the window is open and SMS once it is shut', async () => {
    const open = await harness(seedOf([inboundSeed(ALICE, 'whatsapp', 2 * HOUR)]));
    await send(open, { to: [ALICE], text: 'Hello' });
    assert.equal(last(open)?.channel, 'whatsapp');
    assert.equal(last(open)?.status, 'QUEUED');
    const shut = await harness(seedOf([inboundSeed(ALICE, 'whatsapp', 30 * HOUR)]));
    await send(shut, { to: [ALICE], text: 'Hello' });
    assert.equal(last(shut)?.channel, 'sms');
    assert.equal(last(shut)?.status, 'QUEUED');
  });

  test('channel auto uses RCS for a contact that has it', async () => {
    const h = await harness({ contacts: [{ phone: ALICE, availableChannels: 'sms,whatsapp,rcs' }], messages: [inboundSeed(ALICE, 'sms', 30 * HOUR)], templates: [] });
    await send(h, { to: [ALICE], text: 'Hello' });
    assert.equal(last(h)?.channel, 'rcs');
  });

  test('an accepted send moves to SENT and DELIVERED, a refused one stays as it is', async () => {
    const h = await harness('demo');
    await send(h, { to: [ALICE], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'Alice' } } });
    const message = last(h);
    assert.equal(message?.status, 'QUEUED');
    await waitFor(() => message?.status === 'DELIVERED', 'DELIVERED');
    await send(h, { to: [BOB], text: 'Hello' });
    const blocked = last(h);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(blocked?.status, 'BLOCKED');
  });
});

describe('webhook delivery', () => {
  test('an accepted send posts queued, sent and delivered with a signature that verifies', async () => {
    const h = await harness('demo', { webhook: true });
    const res = await send(h, { to: [ALICE], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'Alice' } } });
    const messageId = res.json.data.recipients[0].message_id;
    // The hook has the three events a moment before the mock has written the third delivery to its own record, so wait for both.
    await waitFor(() => h.hook.received.length === 3 && h.mock.state.deliveries.length === 3, 'three events and three delivery records');
    assert.deepEqual(h.hook.received.map((r) => r.body.event), ['message.queued', 'message.sent', 'message.delivered']);
    for (const r of h.hook.received) {
      const headers = { signedId: r.headers['webhook-id'] ?? '', timestamp: r.headers['webhook-timestamp'] ?? '', signature: r.headers['webhook-signature'] ?? '' };
      assert.equal(verifySignature(r.raw, headers, SECRET, NOW / 1000), true);
      assert.equal(verifySignature(r.raw, headers, `whsec_${Buffer.from('another-secret-0123456789').toString('base64')}`, NOW / 1000), false);
      assert.equal(headers.timestamp, String(NOW / 1000));
      assert.equal(r.body.field, 'message');
      assert.equal(r.body.payload.message_id, messageId);
      assert.equal(r.body.payload.account_id, h.mock.accountId);
      assert.equal(r.body.payload.outbound_number, ALICE);
      assert.equal(r.body.payload.channel, 'whatsapp');
      assert.equal(r.body.payload.template_name, 'thanks_for_visiting');
      assert.equal(r.body.payload.body, 'Hi Alice, thank you for visiting Maple Street Dental today. We hope to see you again soon.');
      assert.equal('reason_code' in r.body.payload, false);
    }
    assert.deepEqual(h.hook.received.map((r) => r.body.payload.message_status), ['QUEUED', 'SENT', 'DELIVERED']);
    assert.equal(new Set(h.hook.received.map((r) => r.headers['webhook-id'])).size, 3);
    assert.deepEqual(h.mock.state.deliveries.map((d) => [d.event, d.status, d.attempt]), [['message.queued', 200, 1], ['message.sent', 200, 1], ['message.delivered', 200, 1]]);
  });

  test('a blocked send posts message.blocked with the reason', async () => {
    const h = await harness('empty', { webhook: true });
    await send(h, { to: [ALICE], text: 'Hello' });
    await waitFor(() => h.hook.received.length === 1, 'the blocked event');
    const event = h.hook.received[0];
    assert.equal(event?.body.event, 'message.blocked');
    assert.equal(event?.body.payload.message_status, 'BLOCKED');
    assert.equal(event?.body.payload.channel, 'auto');
    assert.equal(event?.body.payload.reason_code, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(typeof event?.body.payload.reason, 'string');
    assert.equal(event?.body.payload.template_name, 'FREE_TEXT_SYS_TEMPLATE');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(h.hook.received.length, 1);
  });

  test('failed and filtered sends post their events', async () => {
    const h = await harness({ contacts: [{ phone: BOB, optOut: true }], messages: [inboundSeed(ALICE, 'whatsapp', 30 * HOUR), inboundSeed(BOB, 'sms', HOUR)], templates: [] }, { webhook: true });
    await send(h, { to: [ALICE], text: 'Hello', channel: ['whatsapp'] });
    await send(h, { to: [BOB], text: 'Hello' });
    await waitFor(() => h.hook.received.length === 2, 'two events');
    assert.deepEqual(h.hook.received.map((r) => r.body.event), ['message.failed', 'message.filtered']);
    assert.deepEqual(h.hook.received.map((r) => r.body.payload.reason_code), ['WHATSAPP_TEMPLATE_REQUIRED', 'BUSINESS_004']);
  });

  test('an inbound message posts message.received with the numbers of both sides', async () => {
    const h = await harness('empty', { webhook: true });
    const res = await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'Can I move my cleaning?', messageId: '11111111-2222-4333-8444-555555555555', at: new Date(NOW - 5 * MIN).toISOString() });
    assert.equal(res.status, 200);
    assert.equal(res.json.messageId, '11111111-2222-4333-8444-555555555555');
    assert.equal(res.json.eventIds.length, 1);
    await waitFor(() => h.hook.received.length === 1, 'the received event');
    const event = h.hook.received[0];
    assert.equal(event?.body.event, 'message.received');
    assert.equal(event?.headers['webhook-id'], res.json.eventIds[0]);
    assert.deepEqual(event?.body.payload, {
      message_id: '11111111-2222-4333-8444-555555555555',
      updated_at: '2026-12-18T12:00:00Z',
      account_id: h.mock.accountId,
      inbound_number: ALICE,
      outbound_number: '+12125550100',
      text: 'Can I move my cleaning?',
      channel: 'sms',
      received_at: '2026-12-18T11:55:00Z',
    });
    const stored = last(h);
    assert.equal(stored?.direction, 'INBOUND');
    assert.equal(stored?.status, 'RECEIVED');
    assert.equal(stored?.created_at, '2026-12-18T11:55:00.000000+00:00');
    assert.equal(h.mock.state.contacts.length, 1);
  });

  test('deliver:false stores the message and posts nothing', async () => {
    const h = await harness('empty', { webhook: true });
    const res = await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'Quiet', deliver: false });
    assert.deepEqual(res.json.eventIds, []);
    assert.equal(h.mock.state.messages.length, 1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(h.hook.received.length, 0);
  });

  test('duplicate:true posts the same event twice with the same webhook-id', async () => {
    const h = await harness('empty', { webhook: true });
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'Hello', duplicate: true });
    await waitFor(() => h.hook.received.length === 2, 'two deliveries');
    assert.equal(h.hook.received[0]?.headers['webhook-id'], h.hook.received[1]?.headers['webhook-id']);
    assert.deepEqual(h.hook.received[0]?.body, h.hook.received[1]?.body);
    assert.equal(h.mock.state.messages.length, 1);
    assert.deepEqual(h.mock.state.deliveries.map((d) => d.attempt), [1, 2]);
  });

  test('faults make the next deliveries fail without calling the app', async () => {
    const h = await harness('empty', { webhook: true });
    const set = await h.call('POST', '/__mock/faults', { webhookStatus: 500, times: 2 });
    assert.equal(set.status, 200);
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'one' });
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'two' });
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'three' });
    await waitFor(() => h.mock.state.deliveries.length === 3, 'three deliveries');
    assert.deepEqual(h.mock.state.deliveries.map((d) => [d.status, d.faulted]), [[500, true], [500, true], [200, false]]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(h.hook.received.length, 1);
    assert.equal(h.hook.received[0]?.body.payload.text, 'three');
    const state = await h.call('GET', '/__mock/state');
    assert.equal(state.json.counts.messages, 3);
    assert.equal(state.json.counts.failedDeliveries, 2);
    assert.equal(state.json.deliveries.length, 3);
  });

  test('the status the app answers is recorded', async () => {
    const h = await harness('empty', { webhook: true });
    h.hook.answer = 401;
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'Hello' });
    await waitFor(() => h.mock.state.deliveries.length === 1, 'one delivery');
    assert.equal(h.mock.state.deliveries[0]?.status, 401);
    assert.equal(h.mock.state.deliveries[0]?.faulted, false);
  });

  test('an opt-out keyword sets opt_out and posts message.received and contact.opt_out', async () => {
    const h = await harness('empty', { webhook: true });
    const res = await h.call('POST', '/__mock/inbound', { from: ALICE, text: ' stop ' });
    assert.equal(res.json.eventIds.length, 2);
    await waitFor(() => h.hook.received.length === 2, 'two events');
    assert.deepEqual(h.hook.received.map((r) => `${r.body.field}:${r.body.event}`), ['message:message.received', 'contact:contact.opt_out']);
    const contactEvent = h.hook.received[1];
    const message = last(h);
    assert.deepEqual(contactEvent?.body.payload, {
      account_id: h.mock.accountId,
      contact_id: h.mock.state.contacts[0]?.id,
      from: ALICE,
      to: '+12125550100',
      opt_out: true,
      source: 'INBOUND_KEYWORD',
      channel: 'sms',
      text: ' stop ',
      message_id: message?.id,
      template_id: null,
    });
    assert.equal(h.mock.state.contacts[0]?.opt_out, true);
    const contact = (await h.call('GET', `/v3/contacts/${h.mock.state.contacts[0]?.id}`)).json.data;
    assert.equal(contact.opt_out, true);
    await send(h, { to: [ALICE], text: 'Hello' });
    assert.equal(last(h)?.status, 'FILTERED');
  });

  test('START, UNSTOP and SUBSCRIBE reverse it with contact.opt_in', async () => {
    for (const word of ['START', 'unstop', 'Subscribe']) {
      const h = await harness({ contacts: [{ phone: ALICE, optOut: true }], messages: [], templates: [] }, { webhook: true });
      await h.call('POST', '/__mock/inbound', { from: ALICE, text: word });
      await waitFor(() => h.hook.received.length === 2, 'two events');
      assert.equal(h.hook.received[1]?.body.event, 'contact.opt_in');
      assert.equal(h.hook.received[1]?.body.payload.opt_out, false);
      assert.equal(h.mock.state.contacts[0]?.opt_out, false);
    }
  });

  test('an ordinary text posts only message.received', async () => {
    const h = await harness('empty', { webhook: true });
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'Stop by Friday works', channel: 'whatsapp' });
    await waitFor(() => h.hook.received.length === 1, 'one event');
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(h.hook.received.length, 1);
    assert.equal(h.hook.received[0]?.body.payload.channel, 'whatsapp');
    assert.equal(h.mock.state.contacts[0]?.opt_out, false);
  });

  test('POST /__mock/status updates the message and posts the matching event', async () => {
    const h = await harness('demo', { webhook: true });
    const sent = await send(h, { to: [ALICE], template: { name: 'thanks_for_visiting', parameters: { customer_name: 'Alice' } } });
    const id = sent.json.data.recipients[0].message_id;
    await waitFor(() => h.hook.received.length === 3, 'delivery events');
    const res = await h.call('POST', '/__mock/status', { messageId: id, status: 'FAILED', reasonCode: 'DELIVERY_001', reason: 'Carrier rejected the message' });
    assert.equal(res.status, 200);
    await waitFor(() => h.hook.received.length === 4, 'the failed event');
    const event = h.hook.received[3];
    assert.equal(event?.body.event, 'message.failed');
    assert.equal(event?.body.payload.reason_code, 'DELIVERY_001');
    assert.equal(event?.headers['webhook-id'], res.json.eventId);
    const stored = h.mock.state.messages.find((m) => m.id === id);
    assert.equal(stored?.status, 'FAILED');
    assert.equal(stored?.reason, 'Carrier rejected the message');
    assert.equal((await h.call('POST', '/__mock/status', { messageId: id, status: 'WAVED' })).status, 400);
    assert.equal((await h.call('POST', '/__mock/status', { messageId: 'nope', status: 'READ' })).status, 404);
  });

  test('without a webhook url nothing is posted or recorded', async () => {
    const h = await harness('empty');
    await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'Hello' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(h.mock.state.deliveries.length, 0);
  });
});

describe('control routes', () => {
  test('health, inbound validation and the clock', async () => {
    const h = await harness();
    assert.deepEqual((await h.call('GET', '/__mock/health')).json, { ok: true });
    assert.equal((await h.call('POST', '/__mock/inbound', { from: 'nope', text: 'x' })).status, 400);
    assert.equal((await h.call('POST', '/__mock/inbound', { from: ALICE })).status, 400);
    assert.equal((await h.call('POST', '/__mock/inbound', { from: ALICE, text: 'x', channel: 'fax' })).status, 400);
    assert.equal((await h.call('POST', '/__mock/clock', { advanceMs: 1000 })).status, 400);
    assert.equal((await h.call('GET', '/__mock/nothing')).status, 404);
  });

  test('the clock moves when no clock was injected', async () => {
    const mock = await startMock({ port: 0, webhookSecret: SECRET });
    cleanups.push(() => mock.close());
    const before = Date.now();
    const res = await fetch(`${mock.url}/__mock/clock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ advanceMs: 3 * DAY }) });
    const json: Json = await res.json();
    assert.ok(Date.parse(json.now) >= before + 3 * DAY);
  });

  test('an API fault answers an error for the next requests of one family, then goes away', async () => {
    const h = await harness();
    assert.equal((await h.call('POST', '/__mock/faults', { api: 'conversations', status: 429, times: 2, retryAfterSeconds: 1 })).status, 200);
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${h.mock.url}/v3/conversations`, { headers: { 'x-api-key': MOCK_API_KEY } });
      assert.equal(res.status, 429);
      assert.equal(res.headers.get('retry-after'), '1');
      const json: Json = await res.json();
      assert.equal(json.error.code, 'BUSINESS_002');
    }
    assert.equal((await h.call('GET', '/v3/conversations')).status, 200);
    assert.equal((await h.call('GET', '/v3/me')).status, 200);
    const seen = await h.call('GET', '/__mock/requests?path=/v3/conversations');
    assert.deepEqual(seen.json.requests.map((r: Json) => r.faulted ?? false), [true, true, false]);
  });

  test('a fault on sends can be limited to one recipient and clears on request', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR), inboundSeed(BOB, 'sms', HOUR)]));
    await h.call('POST', '/__mock/faults', { api: 'messages', status: 503, times: 5, phone: ALICE });
    assert.equal((await send(h, { to: [BOB], text: 'hi', channel: ['sms'] })).status, 202);
    const refused = await send(h, { to: [ALICE], text: 'hi', channel: ['sms'] });
    assert.equal(refused.status, 503);
    assert.equal(refused.json.error.code, 'INTERNAL_001');
    await h.call('POST', '/__mock/faults', { clear: true });
    assert.equal((await send(h, { to: [ALICE], text: 'hi again', channel: ['sms'] })).status, 202);
    assert.equal(h.mock.state.messages.filter((m) => m.phone === ALICE && m.direction === 'OUTBOUND').length, 1);
  });

  test('a delay fault lets the request finish after the wait, so a client that gave up has still sent', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR)]));
    await h.call('POST', '/__mock/faults', { api: 'messages', delayMs: 150 });
    const started = Date.now();
    const res = await send(h, { to: [ALICE], text: 'slow', channel: ['sms'] });
    assert.equal(res.status, 202);
    assert.ok(Date.now() - started >= 140);
    assert.equal(h.mock.state.messages.filter((m) => m.direction === 'OUTBOUND').length, 1);
  });

  test('an outcome makes the next send to one number end blocked, with the reason, and then goes away', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR), inboundSeed(BOB, 'sms', HOUR)]), { webhook: true });
    const set = await h.call('POST', '/__mock/outcomes', { phone: ALICE, status: 'blocked', reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation' });
    assert.equal(set.status, 200);
    await send(h, { to: [BOB], text: 'fine', channel: ['sms'] });
    await send(h, { to: [ALICE], text: 'refused', channel: ['sms'] });
    await send(h, { to: [ALICE], text: 'accepted now', channel: ['sms'] });
    const mine = h.mock.state.messages.filter((m) => m.phone === ALICE && m.direction === 'OUTBOUND');
    assert.deepEqual(mine.map((m) => [m.message_body.content, m.status === 'BLOCKED' ? m.reason_code : 'ok']), [['refused', 'CONVERSATION_TEMPLATE_REQUIRED'], ['accepted now', 'ok']]);
    await waitFor(() => h.hook.received.some((r) => r.body.event === 'message.blocked'), 'the blocked event');
    assert.equal(h.hook.received.find((r) => r.body.event === 'message.blocked')?.body.payload.reason_code, 'CONVERSATION_TEMPLATE_REQUIRED');
    for (const body of [{ phone: 'x', status: 'BLOCKED' }, { phone: ALICE, status: 'DELIVERED' }, { phone: ALICE, status: 'BLOCKED', times: 0 }]) {
      assert.equal((await h.call('POST', '/__mock/outcomes', body)).status, 400, JSON.stringify(body));
    }
  });

  test('the opt out of a contact can be changed without a message or a webhook, and a send is then filtered', async () => {
    const h = await harness(seedOf([inboundSeed(ALICE, 'sms', HOUR)]), { webhook: true });
    assert.equal((await h.call('POST', '/__mock/contact', { phone: ALICE, optOut: true })).status, 200);
    assert.equal((await send(h, { to: [ALICE], text: 'hello', channel: ['sms'] })).status, 202);
    assert.equal(last(h)?.status, 'FILTERED');
    assert.equal(last(h)?.reason_code, 'BUSINESS_004');
    assert.equal(h.hook.received.some((r) => r.body.event === 'contact.opt_out'), false, 'no contact event was posted');
    assert.equal((await h.call('GET', `/v3/contacts?phone=${encodeURIComponent(ALICE)}`)).json.data.contacts[0].opt_out, true);
    assert.equal((await h.call('POST', '/__mock/contact', { phone: 'x', optOut: true })).status, 400);
    assert.equal((await h.call('POST', '/__mock/contact', { phone: ALICE, optOut: 'yes' })).status, 400);
  });

  test('fault requests are validated', async () => {
    const h = await harness();
    for (const body of [{ api: 'nothing', status: 503 }, { api: 'messages' }, { api: 'messages', status: 418 }, { api: 'messages', status: 503, times: 0 }, { api: 'messages', delayMs: -1 }, { api: 'messages', status: 429, retryAfterSeconds: 999 }, { api: 'messages', status: 503, phone: 'x' }]) {
      assert.equal((await h.call('POST', '/__mock/faults', body)).status, 400, JSON.stringify(body));
    }
  });

  test('the webhook list can be turned off, deactivated and narrowed', async () => {
    const h = await harness('empty', { webhook: true });
    const listed = async () => (await h.call('GET', '/v3/webhooks')).json.data.webhooks as Json[];
    await h.call('POST', '/__mock/webhook-config', { active: false, failures: 4 });
    assert.deepEqual([(await listed())[0].is_active, (await listed())[0].consecutive_failures], [false, 4]);
    await h.call('POST', '/__mock/webhook-config', { active: true, failures: 0, eventTypes: ['message'] });
    assert.deepEqual((await listed())[0].event_types, ['message']);
    await h.call('POST', '/__mock/webhook-config', { present: false });
    assert.deepEqual(await listed(), []);
    assert.equal((await h.call('POST', '/__mock/webhook-config', { eventTypes: ['voice'] })).status, 400);
  });

  test('an unknown route answers 404 in the envelope', async () => {
    const h = await harness();
    const res = await h.call('GET', '/v3/nothing');
    assert.equal(res.status, 404);
    assert.equal(res.json.success, false);
  });
});

describe('demo seed', () => {
  const seed = demoSeed(NOW);
  const byPhone = (phone: string) => seed.messages.filter((m) => m.phone === phone);
  const phoneOf = (scenario: string) => DEMO_CONTACTS.find((c) => c.scenario === scenario)?.phone ?? '';

  test('has at least 14 threads and 80 to 120 messages', () => {
    assert.ok(DEMO_CONTACTS.length >= 14);
    assert.equal(new Set(DEMO_CONTACTS.map((c) => c.phone)).size, DEMO_CONTACTS.length);
    assert.equal(new Set(DEMO_CONTACTS.map((c) => c.scenario)).size, DEMO_CONTACTS.length);
    assert.ok(seed.messages.length >= 80 && seed.messages.length <= 120, `${seed.messages.length} messages`);
    for (const contact of DEMO_CONTACTS) assert.ok(byPhone(contact.phone).length >= 2, contact.scenario);
    assert.equal(seed.contacts.length, DEMO_CONTACTS.length);
    assert.ok(DEMO_CONTACTS.every((c) => c.label.length > 0));
  });

  test('every number is fictional and plain text stays ASCII', () => {
    const phones = new Set([...seed.contacts.map((c) => c.phone), ...seed.messages.map((m) => m.phone), ...DEMO_CONTACTS.map((c) => c.phone)]);
    for (const phone of phones) {
      assert.match(phone, /^\+1212555\d{4}$/);
      assert.ok(phone !== '+12125550100' && phone !== '+12125550101', 'the org numbers are not contacts');
    }
    for (const m of seed.messages) assert.ok(m.text.replace(/\n/g, ' ').split('').every((ch) => ch >= ' ' && ch <= '~'), m.text);
    assert.ok(seed.messages.every((m) => m.at < NOW));
    assert.deepEqual(demoSeed(NOW), demoSeed(NOW));
  });

  test('the unread SMS thread ends with an inbound 12 minutes ago and no staff reply', () => {
    const thread = byPhone(phoneOf('reschedule-unread')).sort((a, b) => a.at - b.at);
    const final = thread[thread.length - 1];
    assert.equal(final?.direction, 'INBOUND');
    assert.equal(final?.at, NOW - 12 * MIN);
    assert.equal(final?.text, 'Can I move my cleaning from Tuesday to Thursday?');
    assert.ok(thread.filter((m) => m.direction === 'OUTBOUND').every((m) => m.templateName));
    assert.ok(thread.some((m) => m.templateName === 'appointment_reminder' && m.status === 'DELIVERED' && m.at === NOW - 3 * DAY));
  });

  test('the WhatsApp threads: window open for one, closed with a failed reply for the other', () => {
    const open = byPhone(phoneOf('whatsapp-open')).filter((m) => m.direction === 'INBOUND');
    assert.equal(Math.max(...open.map((m) => m.at)), NOW - 3 * HOUR);
    const closed = byPhone(phoneOf('whatsapp-closed'));
    assert.equal(Math.max(...closed.filter((m) => m.direction === 'INBOUND').map((m) => m.at)), NOW - 30 * HOUR);
    const failed = closed.find((m) => m.status === 'FAILED');
    assert.equal(failed?.reasonCode, 'WHATSAPP_TEMPLATE_REQUIRED');
    assert.equal(failed?.at, NOW - 28 * HOUR);
  });

  test('the blocked, opted out, RCS, two channel, closed and plain text scenarios exist', () => {
    const blocked = byPhone(phoneOf('sms-blocked'));
    assert.equal(blocked.some((m) => m.direction === 'INBOUND'), false);
    const message = blocked.find((m) => m.status === 'BLOCKED');
    assert.equal(message?.channel, 'auto');
    assert.equal(message?.reasonCode, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.ok(blocked.filter((m) => m.templateName).every((m) => m.at < NOW - 7 * DAY));

    const out = phoneOf('opted-out');
    assert.equal(seed.contacts.find((c) => c.phone === out)?.optOut, true);
    assert.ok(byPhone(out).some((m) => m.direction === 'INBOUND' && m.text === 'STOP' && m.at === NOW - 5 * DAY));
    assert.ok(byPhone(out).some((m) => m.status === 'FILTERED' && m.reasonCode === 'BUSINESS_004'));

    const rcs = byPhone(phoneOf('rcs'));
    assert.ok(rcs.some((m) => m.channel === 'rcs' && m.direction === 'INBOUND' && m.text.startsWith('Tapped:')));
    assert.ok(rcs.some((m) => m.channel === 'rcs' && m.direction === 'OUTBOUND'));

    const two = new Set(byPhone(phoneOf('two-channels')).map((m) => m.channel));
    assert.ok(two.has('sms') && two.has('whatsapp'));

    const closed = byPhone(phoneOf('closed'));
    assert.ok(closed.every((m) => m.at < NOW - 5 * DAY));
    assert.ok(closed.every((m) => m.direction === 'INBOUND' || m.status === 'DELIVERED'));

    assert.ok(byPhone(phoneOf('html-text')).some((m) => m.text === 'Is <b>this</b> price right? <script>alert(1)</script>'));
    assert.ok(byPhone(phoneOf('media-only')).some((m) => m.direction === 'INBOUND' && m.channel === 'whatsapp' && m.text === ''));
    assert.ok(byPhone(phoneOf('multi-line')).some((m) => m.text.includes('\n')));
  });

  test('the mock serves the demo seed with the opt-out and the reasons in place', async () => {
    const h = await harness('demo');
    const all = await h.call('GET', '/v3/conversations?page=1&page_size=100');
    assert.equal(all.json.data.pagination.total_count, seed.messages.length);
    const times = all.json.data.messages.map((m: Json) => Date.parse(m.created_at));
    assert.deepEqual([...times].sort((a, b) => b - a), times);
    assert.equal(all.json.data.messages.filter((m: Json) => 'reason_code' in m).length, 3);
    assert.equal(h.mock.state.contacts.filter((c) => c.opt_out).length, 1);
    assert.equal(h.mock.state.contacts.find((c) => c.phone_number === phoneOf('rcs'))?.available_channels, 'sms,whatsapp,rcs');

    await send(h, { to: [phoneOf('whatsapp-open')], text: 'Parking is behind the building.', channel: ['whatsapp'] });
    assert.equal(last(h)?.status, 'QUEUED');
    await send(h, { to: [phoneOf('whatsapp-closed')], text: 'Hello', channel: ['whatsapp'] });
    assert.equal(last(h)?.status, 'FAILED');
    await send(h, { to: [phoneOf('sms-blocked')], text: 'Hello' });
    assert.equal(last(h)?.status, 'BLOCKED');
    await send(h, { to: [phoneOf('opted-out')], text: 'Hello' });
    assert.equal(last(h)?.status, 'FILTERED');
    await send(h, { to: [phoneOf('reschedule-unread')], text: 'Thursday at 2 PM works.' });
    assert.equal(last(h)?.status, 'QUEUED');
  });
});
