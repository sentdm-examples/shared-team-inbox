import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DEMO_CONTACTS } from '../scripts/demo-data';
import { type Stack, startStack } from './stack';

let stack: Stack;
let cookie: string;
let ana: string;
const phone = (scenario: string) => DEMO_CONTACTS.find((c) => c.scenario === scenario)?.phone as string;

before(async () => {
  stack = await startStack();
  cookie = await stack.signIn();
});
after(async () => stack.close());

const threadFor = async (number: string) => {
  const list = await stack.fetch('/api/threads?filter=all&limit=100', { cookie });
  return list.body.threads.find((t: { phone: string }) => t.phone === number);
};
const detail = async (number: string) => (await stack.fetch(`/api/threads/${(await threadFor(number)).id}`, { cookie })).body;
let key = 0;
const rid = () => `stack-req-${String(++key).padStart(6, '0')}`;

describe('the first read, over the real SDK and the mock', () => {
  test('GET /v3/conversations becomes one thread per contact, the staff see channels, windows and reasons', async () => {
    const list = await stack.fetch('/api/threads?filter=all&limit=100', { cookie });
    assert.equal(list.status, 200);
    assert.equal(list.body.threads.length, DEMO_CONTACTS.length);
    assert.ok(list.body.lastSyncAt);
    assert.equal(list.body.counts.unread, 0, 'a first import is read');
    const two = await threadFor(phone('two-channels'));
    assert.deepEqual([...two.channels].sort(), ['sms', 'whatsapp']);
    const open = await threadFor(phone('whatsapp-open'));
    assert.equal(open.whatsapp.open, true);
    const closed = await threadFor(phone('whatsapp-closed'));
    assert.equal(closed.whatsapp.open, false);
    assert.equal(closed.blocked.code, 'WHATSAPP_TEMPLATE_REQUIRED');
    const blocked = await threadFor(phone('sms-blocked'));
    assert.equal(blocked.blocked.code, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(blocked.blocked.status, 'BLOCKED');
  });

  test('the conversation id the app computes is the one Sent serves', async () => {
    const view = await detail(phone('two-channels'));
    assert.ok(view.conversationId);
    const answer = await fetch(`${stack.mock.url}/v3/conversations/${view.conversationId}?page=1&page_size=100`, { headers: { 'x-api-key': 'mock-api-key-for-the-offline-demo' } });
    const body = (await answer.json()) as { data: { messages: Array<{ id: string }> } };
    assert.deepEqual(body.data.messages.map((m) => m.id).sort(), view.messages.map((m: { id: string }) => m.id).sort());
  });

  test('markup in a message arrives as text', async () => {
    const view = await detail(phone('html-text'));
    assert.ok(view.messages.some((m: { body: string }) => m.body.includes('<script>')));
  });

  test('a message with no text is kept as an empty body', async () => {
    const view = await detail(phone('media-only'));
    assert.ok(view.messages.some((m: { direction: string; body: string }) => m.direction === 'inbound' && m.body === ''));
  });
});

describe('a message that arrives', () => {
  // Webhook times have a resolution of one second, so a message must come after the second the first read happened in.
  before(async () => new Promise((resolve) => setTimeout(resolve, 1100)));

  test('a signed webhook makes it unread within a moment, and a duplicate delivery counts once', async () => {
    const before = stack.mock.state.deliveries.length;
    const posted = await fetch(`${stack.mock.url}/__mock/inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: phone('whatsapp-open'), channel: 'whatsapp', text: 'Thanks, see you Thursday', duplicate: true }) });
    assert.equal(posted.status, 200);
    await stack.until(async () => (await threadFor(phone('whatsapp-open'))).unread === 1, `the inbound message (unread is ${(await threadFor(phone('whatsapp-open'))).unread})`);
    await stack.until(() => stack.mock.state.deliveries.length >= before + 2, 'both deliveries');
    const thread = await detail(phone('whatsapp-open'));
    assert.equal(thread.unread, 1);
    assert.equal(thread.messages.filter((m: { body: string }) => m.body === 'Thanks, see you Thursday').length, 1);
    const last = thread.messages.at(-1);
    assert.equal(last.source, 'webhook');
    const mine = stack.mock.state.deliveries.filter((d) => JSON.stringify(d.body).includes('Thanks, see you Thursday'));
    assert.equal(mine.length, 2);
    assert.equal(new Set(mine.map((d) => d.eventId)).size, 1, 'the same webhook-id twice');
    assert.ok(mine.every((d) => d.status === 200));
  });

  test('a brand new number makes a new thread', async () => {
    await fetch(`${stack.mock.url}/__mock/inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: '+12125550177', channel: 'sms', text: 'Is this the dental office?' }) });
    await stack.until(async () => (await threadFor('+12125550177')) !== undefined, 'the new thread');
    assert.equal((await threadFor('+12125550177')).unread, 1);
  });

  test('the app answers the mock 401 for a body signed with another secret', async () => {
    const body = JSON.stringify({ field: 'message', event: 'message.received', payload: {} });
    const response = await fetch(`${stack.appUrl}/webhooks/sent`, { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': 'x', 'webhook-timestamp': String(Math.floor(Date.now() / 1000)), 'webhook-signature': 'v1,AAAA' }, body });
    assert.equal(response.status, 401);
  });
});

describe('a reply', () => {
  test('inside the window it goes out through POST /v3/messages and its status comes back by webhook', async () => {
    const people = await stack.fetch('/api/team', { cookie });
    assert.ok(people.body.users.length >= 1);
    const made = await stack.fetch('/api/team', { method: 'POST', cookie, body: JSON.stringify({ username: 'ana', displayName: 'Ana', role: 'agent', password: 'ana-stack-passphrase' }) });
    assert.equal(made.status, 201);
    ana = await stack.signIn('ana', 'ana-stack-passphrase');
    const thread = await threadFor(phone('whatsapp-open'));
    const sent = await stack.fetch(`/api/threads/${thread.id}/reply`, { method: 'POST', cookie: ana, body: JSON.stringify({ text: 'See you Thursday at 10.', channel: 'whatsapp', requestId: rid() }) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const id = sent.body.message.id;
    const request = stack.mock.state.requests.find((r) => r.method === 'POST' && r.path === '/v3/messages');
    assert.ok(request);
    assert.deepEqual((request.body as { to: string[] }).to, [phone('whatsapp-open')]);
    await stack.until(async () => (await detail(phone('whatsapp-open'))).messages.find((m: { id: string }) => m.id === id)?.status === 'DELIVERED', 'the delivered status');
    const message = (await detail(phone('whatsapp-open'))).messages.find((m: { id: string }) => m.id === id);
    assert.equal(message.body, 'See you Thursday at 10.');
    assert.equal(message.sentBy.displayName, 'Ana');
    assert.equal(message.channel, 'whatsapp');
  });

  test('when the window is closed the app offers a template, and the template is delivered', async () => {
    const thread = await threadFor(phone('whatsapp-closed'));
    const refused = await stack.fetch(`/api/threads/${thread.id}/reply`, { method: 'POST', cookie: ana, body: JSON.stringify({ text: 'Hello?', channel: 'whatsapp', requestId: rid() }) });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'template_required');
    const templates = await stack.fetch('/api/templates?channel=whatsapp', { cookie: ana });
    const template = templates.body.templates.find((t: { name: string }) => t.name === 'reopen_conversation');
    assert.ok(template);
    assert.ok(!templates.body.templates.some((t: { name: string }) => t.name === 'new_patient_welcome'), 'a draft is not offered');
    const sent = await stack.fetch(`/api/threads/${thread.id}/reply-template`, { method: 'POST', cookie: ana, body: JSON.stringify({ templateId: template.id, parameters: { customer_name: 'Priya', business_name: 'Maple Street Dental' }, channel: 'whatsapp', requestId: rid() }) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.match(sent.body.message.body, /Priya/);
    await stack.until(async () => (await detail(phone('whatsapp-closed'))).messages.find((m: { id: string }) => m.id === sent.body.message.id)?.status === 'DELIVERED', 'the template delivery');
    assert.equal((await detail(phone('whatsapp-closed'))).blocked, null, 'a later delivery clears the blocked indicator');
  });

  test('a send that Sent blocks shows its reason', async () => {
    const thread = await threadFor(phone('rcs'));
    // The mock is told that this send ends BLOCKED. Moving the status after the send raced with the delivery of the mock (30 ms), which
    // on a slow database had already made the message DELIVERED, and a final state cannot be taken back.
    const forced = await fetch(`${stack.mock.url}/__mock/outcomes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: phone('rcs'), status: 'BLOCKED', reasonCode: 'BUSINESS_003', reason: 'The account balance is too low to send this message.' }) });
    assert.equal(forced.status, 200);
    const sent = await stack.fetch(`/api/threads/${thread.id}/reply`, { method: 'POST', cookie: ana, body: JSON.stringify({ text: 'Quick question', channel: 'rcs', requestId: rid() }) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    await stack.until(async () => (await detail(phone('rcs'))).blocked?.code === 'BUSINESS_003', 'the blocked status');
    const view = await detail(phone('rcs'));
    assert.match(view.blocked.help, /balance/);
  });

  test('free text to a contact who never replied is refused here and would be blocked by Sent', async () => {
    const thread = await threadFor(phone('sms-blocked'));
    const sends = stack.mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/v3/messages').length;
    const refused = await stack.fetch(`/api/threads/${thread.id}/reply`, { method: 'POST', cookie: ana, body: JSON.stringify({ text: 'Hi', channel: 'auto', requestId: rid() }) });
    assert.equal(refused.body.code, 'template_required');
    assert.equal(stack.mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/v3/messages').length, sends);
  });
});

describe('opt out', () => {
  test('STOP arrives as a message and a contact event, the composer closes, START opens it again', async () => {
    const number = phone('two-channels');
    const post = (text: string) => fetch(`${stack.mock.url}/__mock/inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: number, channel: 'sms', text }) });
    await post('STOP');
    await stack.until(async () => (await threadFor(number)).optedOut === true, 'the opt out');
    const view = await detail(number);
    assert.ok(view.gates.every((g: { mode: string }) => g.mode === 'unavailable'));
    const refused = await stack.fetch(`/api/threads/${view.id}/reply`, { method: 'POST', cookie: ana, body: JSON.stringify({ text: 'Hi', channel: 'sms', requestId: rid() }) });
    assert.equal(refused.body.code, 'opted_out');
    await post('START');
    await stack.until(async () => (await threadFor(number)).optedOut === false, 'the opt in');
  });

  test('the opted out contact of the seed shows as opted out from the STOP in the history, and Refresh this thread confirms it with Sent', async () => {
    const number = phone('opted-out');
    assert.equal((await threadFor(number)).optedOut, true);
    const refreshed = await stack.fetch(`/api/threads/${(await threadFor(number)).id}/refresh`, { method: 'POST', cookie, body: '{}' });
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
    assert.equal(refreshed.body.optedOut, true);
  });
});

describe('when the app was down', () => {
  test('a webhook that failed is filled in by the next read of GET /v3/conversations', async () => {
    const number = '+12125550178';
    await fetch(`${stack.mock.url}/__mock/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ webhookStatus: 503, times: 1 }) });
    await fetch(`${stack.mock.url}/__mock/inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: number, channel: 'sms', text: 'Did my webhook arrive?' }) });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(await threadFor(number), undefined);
    const read = await stack.fetch('/api/sync', { method: 'POST', cookie, body: '{}' });
    assert.equal(read.status, 200);
    assert.ok(read.body.added >= 1);
    assert.equal((await threadFor(number)).unread, 1, 'a missed message is unread');
  });
});

describe('the wire', () => {
  test('every webhook the mock made was accepted by the app, so every signature verified', () => {
    const made = stack.mock.state.deliveries.filter((d) => !d.faulted);
    assert.ok(made.length > 0);
    assert.deepEqual([...new Set(made.map((d) => d.status))], [200]);
  });
});
