import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import SentDm from '@sentdm/sentdm';
import { apiError, BERT, contactIdFor, CARLA, consentEvent, createTestApp, DAY, HOUR, isoAgo, MINUTE, receivedEvent, sentMessage, START, statusEvent, TEMPLATES, type TestApp } from './helpers';

let app: TestApp;
let ana: { id: string; cookie: string };
let ben: { id: string; cookie: string };
let counter = 0;
const rid = () => `req-${String(++counter).padStart(8, '0')}`;

before(async () => {
  app = await createTestApp();
  ana = await app.addPerson('ana');
  ben = await app.addPerson('ben');
});
after(async () => app.close());

async function thread(phone: string, events: unknown[]): Promise<string> {
  for (const event of events) await app.postEvent(event);
  const row = await app.store.getThreadByPhone(phone);
  return row?.id as string;
}

const whatsappIn = (phone: string, agoMs: number) => receivedEvent({ from: phone, text: 'Is Saturday open?', channel: 'whatsapp', at: isoAgo(agoMs) });

describe('free text replies and the window', () => {
  test('a reply inside the WhatsApp window is sent on WhatsApp and recorded with who sent it', async () => {
    const id = await thread('+12125550160', [whatsappIn('+12125550160', 3 * HOUR)]);
    const answer = await app.post(`/api/threads/${id}/reply`, { text: 'Yes, 9 to 1.', channel: 'whatsapp', requestId: rid() }, ana.cookie);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(app.sent.sends.at(-1)?.channel, 'whatsapp');
    assert.equal(app.sent.sends.at(-1)?.to, '+12125550160');
    assert.equal(answer.body.message.sentBy.displayName, 'Ana');
    assert.equal(answer.body.message.source, 'reply');
    assert.equal(answer.body.message.status, 'QUEUED');
    assert.equal(answer.body.thread.assignedTo.id, ana.id, 'replying takes the thread');
    assert.equal(answer.body.thread.unread, 0);
  });

  test('the window closes at 24 hours: 23 h 59 min is free text, 24 h 1 min is template only', async () => {
    const open = await thread('+12125550161', [whatsappIn('+12125550161', 24 * HOUR - MINUTE)]);
    const closed = await thread('+12125550162', [whatsappIn('+12125550162', 24 * HOUR + MINUTE)]);
    const before = app.sent.sends.length;
    assert.equal((await app.post(`/api/threads/${open}/reply`, { text: 'Hi', channel: 'whatsapp', requestId: rid() }, ana.cookie)).status, 200);
    const refused = await app.post(`/api/threads/${closed}/reply`, { text: 'Hi', channel: 'whatsapp', requestId: rid() }, ana.cookie);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'template_required');
    assert.equal(refused.body.gate.reason, 'window_closed');
    assert.equal(app.sent.sends.length, before + 1, 'nothing was sent for the closed window');
  });

  test('the window is the last inbound WhatsApp message, and each new one resets it', async () => {
    const id = await thread('+12125550163', [whatsappIn('+12125550163', 30 * HOUR)]);
    assert.equal((await app.get(`/api/threads/${id}`, ana.cookie)).body.whatsapp.open, false);
    await app.postEvent(whatsappIn('+12125550163', HOUR));
    const detail = (await app.get(`/api/threads/${id}`, ana.cookie)).body;
    assert.equal(detail.whatsapp.open, true);
    assert.equal(detail.whatsapp.closesAt, isoAgo(-23 * HOUR));
  });

  test('an outbound template never opens the WhatsApp window', async () => {
    const id = await thread('+12125550164', [whatsappIn('+12125550164', 2 * DAY), statusEvent({ id: 'tpl-1', to: '+12125550164', status: 'DELIVERED', channel: 'whatsapp', template: 'reopen_conversation', body: 'Hi', at: isoAgo(HOUR) })]);
    const detail = (await app.get(`/api/threads/${id}`, ana.cookie)).body;
    assert.equal(detail.whatsapp.open, false);
    assert.equal(detail.gates.find((g: { channel: string }) => g.channel === 'whatsapp').mode, 'template_only');
  });

  test('SMS: free text is allowed once the contact has replied, on any channel', async () => {
    const id = await thread('+12125550165', [whatsappIn('+12125550165', 40 * HOUR), statusEvent({ id: 'sms-out-1', to: '+12125550165', status: 'DELIVERED', channel: 'sms', body: 'Earlier text', at: isoAgo(39 * HOUR) })]);
    const detail = (await app.get(`/api/threads/${id}`, ana.cookie)).body;
    const sms = detail.gates.find((g: { channel: string }) => g.channel === 'sms');
    assert.equal(sms.mode, 'free_form');
    assert.equal(sms.reason, 'replied');
    assert.equal((await app.post(`/api/threads/${id}/reply`, { text: 'Hello by text', channel: 'sms', requestId: rid() }, ana.cookie)).status, 200);
  });

  test('SMS: a contact who never replied can be written to for 7 days after a template, then needs another', async () => {
    const recent = await thread('+12125550166', [statusEvent({ id: 'tpl-2', to: '+12125550166', status: 'DELIVERED', template: 'reopen_conversation', body: 'Hi', at: isoAgo(6 * DAY) })]);
    const old = await thread('+12125550167', [statusEvent({ id: 'tpl-3', to: '+12125550167', status: 'DELIVERED', template: 'reopen_conversation', body: 'Hi', at: isoAgo(8 * DAY) })]);
    const never = await thread('+12125550168', [statusEvent({ id: 'free-1', to: '+12125550168', status: 'BLOCKED', channel: 'sent', reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', at: isoAgo(DAY) })]);
    const gate = async (id: string, channel = 'sms') => (await app.get(`/api/threads/${id}`, ana.cookie)).body.gates.find((g: { channel: string }) => g.channel === channel);
    assert.equal((await gate(recent)).reason, 'template_recent');
    assert.equal((await gate(old)).reason, 'no_conversation');
    assert.equal((await gate(never, 'auto')).mode, 'template_only', 'a thread that only has a blocked message still offers the auto gate');
    const refused = await app.post(`/api/threads/${never}/reply`, { text: 'Hi', channel: 'sms', requestId: rid() }, ana.cookie);
    assert.equal(refused.body.code, 'template_required');
  });

  test('a bare STOP is not a reply, it opts the contact out', async () => {
    const id = await thread('+12125550169', [receivedEvent({ from: '+12125550169', text: 'stop', at: isoAgo(HOUR) })]);
    const detail = (await app.get(`/api/threads/${id}`, ana.cookie)).body;
    assert.equal(detail.optedOut, true);
    assert.equal(detail.gates.find((g: { channel: string }) => g.channel === 'sms').mode, 'unavailable');
    assert.equal((await app.store.getThread(id))?.lastReplyAt, null);
  });

  test('an opted out contact cannot be written to on any channel, free text or template', async () => {
    const id = await thread('+12125550170', [whatsappIn('+12125550170', HOUR), consentEvent({ from: '+12125550170', optOut: true })]);
    const before = app.sent.sends.length;
    const text = await app.post(`/api/threads/${id}/reply`, { text: 'Hi', channel: 'whatsapp', requestId: rid() }, ana.cookie);
    assert.equal(text.body.code, 'opted_out');
    const template = await app.post(`/api/threads/${id}/reply-template`, { templateId: TEMPLATES[0]?.id, parameters: { customer_name: 'A', business_name: 'B' }, channel: 'sms', requestId: rid() }, ana.cookie);
    assert.equal(template.body.code, 'opted_out');
    assert.equal(app.sent.sends.length, before);
    assert.ok((await app.get(`/api/threads/${id}`, ana.cookie)).body.gates.every((g: { mode: string }) => g.mode === 'unavailable'));
  });

  test('the text is checked', async () => {
    const id = await thread('+12125550171', [whatsappIn('+12125550171', HOUR)]);
    const send = (body: unknown) => app.post(`/api/threads/${id}/reply`, body, ana.cookie);
    assert.equal((await send({ text: '   ', channel: 'whatsapp', requestId: rid() })).status, 400);
    assert.equal((await send({ text: 'x'.repeat(1001), channel: 'whatsapp', requestId: rid() })).body.code, 'invalid_text');
    assert.equal((await send({ text: 'Hi', channel: 'telegram', requestId: rid() })).body.code, 'invalid_channel');
    assert.equal((await send({ text: 'Hi', channel: 'whatsapp', requestId: 'short' })).body.code, 'invalid_request_id');
    assert.equal((await send({ text: 'Hi', channel: 'whatsapp' })).body.code, 'invalid_request_id');
  });

  test('a reply to a thread that does not exist is 404', async () => {
    assert.equal((await app.post('/api/threads/nope/reply', { text: 'Hi', channel: 'sms', requestId: rid() }, ana.cookie)).status, 404);
  });
});

describe('idempotency', () => {
  test('a request id sends once, and a repeat answers with the same message', async () => {
    const id = await thread('+12125550172', [whatsappIn('+12125550172', HOUR)]);
    const key = rid();
    const before = app.sent.sends.length;
    const one = await app.post(`/api/threads/${id}/reply`, { text: 'Once', channel: 'whatsapp', requestId: key }, ana.cookie);
    const two = await app.post(`/api/threads/${id}/reply`, { text: 'Once', channel: 'whatsapp', requestId: key }, ana.cookie);
    assert.equal(app.sent.sends.length, before + 1);
    assert.equal(one.body.message.id, two.body.message.id);
    assert.equal(app.sent.sends.at(-1)?.idempotencyKey, key, 'Sent gets the same key, so it deduplicates too');
  });

  test('two requests with one id at the same moment make one message', async () => {
    const id = await thread('+12125550173', [whatsappIn('+12125550173', HOUR)]);
    const key = rid();
    const [a, b] = await Promise.all([1, 2].map(() => app.post(`/api/threads/${id}/reply`, { text: 'Race', channel: 'whatsapp', requestId: key }, ana.cookie)));
    assert.equal(a?.status, 200);
    assert.equal(b?.status, 200);
    const stored = (await app.store.listMessages(id, 50)).messages.filter((m) => m.body === 'Race');
    assert.equal(stored.length, 1);
  });

  test('a request id cannot be moved to another thread', async () => {
    const one = await thread('+12125550174', [whatsappIn('+12125550174', HOUR)]);
    const two = await thread('+12125550175', [whatsappIn('+12125550175', HOUR)]);
    const key = rid();
    await app.post(`/api/threads/${one}/reply`, { text: 'A', channel: 'whatsapp', requestId: key }, ana.cookie);
    assert.equal((await app.post(`/api/threads/${two}/reply`, { text: 'A', channel: 'whatsapp', requestId: key }, ana.cookie)).body.code, 'request_id_reused');
  });
});

describe('who may reply', () => {
  test('a thread held by someone else needs a take over', async () => {
    const id = await thread('+12125550176', [whatsappIn('+12125550176', HOUR)]);
    await app.post(`/api/threads/${id}/assign`, { assignTo: ana.id }, ana.cookie);
    const refused = await app.post(`/api/threads/${id}/reply`, { text: 'Mine now', channel: 'whatsapp', requestId: rid() }, ben.cookie);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'assigned_to_other');
    assert.equal(refused.body.assignee.displayName, 'Ana');
    const taken = await app.post(`/api/threads/${id}/reply`, { text: 'Mine now', channel: 'whatsapp', requestId: rid(), takeOver: true }, ben.cookie);
    assert.equal(taken.status, 200);
    assert.equal(taken.body.thread.assignedTo.displayName, 'Ben');
  });

  test('take, release and hand over', async () => {
    const id = await thread('+12125550177', [whatsappIn('+12125550177', HOUR)]);
    const take = await app.post(`/api/threads/${id}/assign`, { assignTo: ana.id }, ana.cookie);
    assert.equal(take.body.assignedTo.displayName, 'Ana');
    const steal = await app.post(`/api/threads/${id}/assign`, { assignTo: ben.id }, ben.cookie);
    assert.equal(steal.status, 403);
    assert.equal(steal.body.code, 'not_allowed');
    assert.equal((await app.post(`/api/threads/${id}/assign`, { assignTo: ben.id }, ana.cookie)).body.assignedTo.displayName, 'Ben', 'the holder hands it over');
    assert.equal((await app.post(`/api/threads/${id}/assign`, { assignTo: null }, ben.cookie)).body.assignedTo, null);
    const admin = await app.signIn();
    assert.equal((await app.post(`/api/threads/${id}/assign`, { assignTo: ana.id }, admin)).body.assignedTo.displayName, 'Ana');
    assert.equal((await app.post(`/api/threads/${id}/assign`, { assignTo: null }, admin)).body.assignedTo, null, 'an admin releases any thread');
  });

  test('two people taking a free thread at once: one wins, one gets 409', async () => {
    const id = await thread('+12125550178', [whatsappIn('+12125550178', HOUR)]);
    // The browser sends what it saw as expectedAssignee, so the one that lost is told the thread changed hands, never that it is not allowed.
    const [a, b] = await Promise.all([
      app.post(`/api/threads/${id}/assign`, { assignTo: ana.id, expectedAssignee: null }, ana.cookie),
      app.post(`/api/threads/${id}/assign`, { assignTo: ben.id, expectedAssignee: null }, ben.cookie),
    ]);
    assert.equal([a, b].filter((r) => r.status === 200).length, 1);
    const loser = [a, b].find((r) => r.status !== 200);
    assert.equal(loser?.status, 409);
    assert.equal(loser?.body.code, 'assignee_changed');
  });

  test('a take that arrives after another take is a 409 and not a 403, because the person acted on a stale screen', async () => {
    const id = await thread('+12125550193', [whatsappIn('+12125550193', HOUR)]);
    assert.equal((await app.post(`/api/threads/${id}/assign`, { assignTo: ana.id, expectedAssignee: null }, ana.cookie)).status, 200);
    const late = await app.post(`/api/threads/${id}/assign`, { assignTo: ben.id, expectedAssignee: null }, ben.cookie);
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'assignee_changed');
    // Without an expectation the request is judged on what the thread is now.
    const blind = await app.post(`/api/threads/${id}/assign`, { assignTo: ben.id }, ben.cookie);
    assert.equal(blind.status, 403);
    assert.equal(blind.body.code, 'not_allowed');
  });

  test('a stale expectation is a 409', async () => {
    const id = await thread('+12125550179', [whatsappIn('+12125550179', HOUR)]);
    await app.post(`/api/threads/${id}/assign`, { assignTo: ana.id }, ana.cookie);
    const stale = await app.post(`/api/threads/${id}/assign`, { assignTo: null, expectedAssignee: ben.id }, ana.cookie);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'assignee_changed');
  });

  test('assigning to a person who does not exist or is switched off is refused', async () => {
    const id = await thread('+12125550180', [whatsappIn('+12125550180', HOUR)]);
    const admin = await app.signIn();
    assert.equal((await app.post(`/api/threads/${id}/assign`, { assignTo: 'nobody' }, admin)).body.code, 'unknown_user');
  });
});

describe('template replies', () => {
  const body = (extra: Record<string, unknown> = {}) => ({ templateId: TEMPLATES[0]?.id, parameters: { customer_name: 'Bert', business_name: 'Maple Street Dental' }, channel: 'whatsapp', requestId: rid(), ...extra });

  test('a template goes out with its parameters even when the window is closed', async () => {
    const id = await thread('+12125550181', [whatsappIn('+12125550181', 3 * DAY)]);
    const answer = await app.post(`/api/threads/${id}/reply-template`, body(), ana.cookie);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const sent = app.sent.sends.at(-1);
    assert.equal(sent?.op, 'template');
    assert.deepEqual(sent?.parameters, { customer_name: 'Bert', business_name: 'Maple Street Dental' });
    assert.equal(answer.body.message.templateName, 'reopen_conversation');
    assert.equal(answer.body.message.body, 'Hi Bert, this is Maple Street Dental. Reply here.');
  });

  test('every variable is needed, and the values are checked', async () => {
    const id = await thread('+12125550182', [whatsappIn('+12125550182', 3 * DAY)]);
    const send = (parameters: Record<string, unknown>) => app.post(`/api/threads/${id}/reply-template`, body({ parameters, requestId: rid() }), ana.cookie);
    const missing = await send({ customer_name: 'Bert' });
    assert.equal(missing.body.code, 'missing_variable');
    assert.equal(missing.body.variable, 'business_name');
    assert.equal((await send({ customer_name: 'Bert', business_name: 'Line\nbreak' })).body.code, 'invalid_variable');
    assert.equal((await send({ customer_name: 'a     b', business_name: 'x' })).body.code, 'invalid_variable');
    assert.equal((await send({ customer_name: '  ', business_name: 'x' })).body.code, 'missing_variable');
  });

  test('only approved templates of the account, and only on a channel they support', async () => {
    const id = await thread('+12125550183', [whatsappIn('+12125550183', 3 * DAY)]);
    assert.equal((await app.post(`/api/threads/${id}/reply-template`, body({ templateId: 'not-a-template' }), ana.cookie)).body.code, 'unknown_template');
    const smsOnly = await app.post(`/api/threads/${id}/reply-template`, body({ templateId: TEMPLATES[1]?.id, parameters: {} }), ana.cookie);
    assert.equal(smsOnly.body.code, 'unknown_template');
    assert.equal((await app.post(`/api/threads/${id}/reply-template`, body({ templateId: TEMPLATES[1]?.id, parameters: {}, channel: 'sms' }), ana.cookie)).status, 200);
  });

  test('the list can be filtered by channel', async () => {
    const all = await app.get('/api/templates', ana.cookie);
    assert.equal(all.body.templates.length, 2);
    const whatsapp = await app.get('/api/templates?channel=whatsapp', ana.cookie);
    assert.deepEqual(whatsapp.body.templates.map((t: { name: string }) => t.name), ['reopen_conversation']);
  });
});

describe('when Sent refuses', () => {
  test('a refused send is a readable error and stores nothing', async () => {
    const id = await thread('+12125550184', [whatsappIn('+12125550184', HOUR)]);
    app.sent.failNext('sendText', apiError(400, 'VALIDATION_001', 'Request validation failed'));
    const before = (await app.store.listMessages(id, 50)).messages.length;
    const answer = await app.post(`/api/threads/${id}/reply`, { text: 'Hi', channel: 'whatsapp', requestId: rid() }, ana.cookie);
    assert.equal(answer.status, 400);
    assert.match(answer.body.error, /Sent rejected the request/);
    assert.equal((await app.store.listMessages(id, 50)).messages.length, before);
  });

  test('Sent unreachable is a 503 with a plain message', async () => {
    const id = await thread('+12125550185', [whatsappIn('+12125550185', HOUR)]);
    app.sent.failNext('sendText', new SentDm.APIConnectionError({ message: 'down' }));
    const answer = await app.post(`/api/threads/${id}/reply`, { text: 'Hi', channel: 'whatsapp', requestId: rid() }, ana.cookie);
    assert.equal(answer.status, 503);
    assert.match(answer.body.error, /Could not reach Sent/);
  });

  test('a blocked send comes back later as a webhook and shows its reason on the thread', async () => {
    const id = await thread('+12125550186', [statusEvent({ id: 'old-tpl', to: '+12125550186', status: 'DELIVERED', template: 'reopen_conversation', body: 'Hi', at: isoAgo(9 * DAY) })]);
    app.sent.failNext('sendText');
    await app.post(`/api/threads/${id}/reply`, { text: 'Free text', channel: 'auto', requestId: rid() }, ana.cookie).catch(() => undefined);
    const message = await app.post(`/api/threads/${id}/reply-template`, { templateId: TEMPLATES[0]?.id, parameters: { customer_name: 'A', business_name: 'B' }, channel: 'sms', requestId: rid() }, ana.cookie);
    const messageId = message.body.message.id;
    await app.postEvent(statusEvent({ id: messageId, to: '+12125550186', status: 'BLOCKED', channel: 'sent', reasonCode: 'BUSINESS_003', reason: 'The account balance is too low to send this message.' }));
    const detail = (await app.get(`/api/threads/${id}`, ana.cookie)).body;
    assert.equal(detail.blocked.code, 'BUSINESS_003');
    assert.match(detail.blocked.help, /balance/);
    assert.equal(detail.messages.at(-1).status, 'BLOCKED');
    const handled = await app.post(`/api/threads/${id}/dismiss-blocked`, {}, ana.cookie);
    assert.equal(handled.body.blocked, null);
  });
});

describe('sandbox mode', () => {
  test('the reply is checked by Sent and shown as simulated', async () => {
    const sandbox = await createTestApp({ sandbox: true });
    try {
      const admin = await sandbox.signIn();
      await sandbox.postEvent(whatsappIn(BERT, HOUR));
      const id = (await sandbox.store.getThreadByPhone(BERT))?.id;
      const answer = await sandbox.post(`/api/threads/${id}/reply`, { text: 'Test', channel: 'whatsapp', requestId: rid() }, admin);
      assert.equal(answer.body.message.status, 'SIMULATED');
      assert.equal((await sandbox.get('/api/config')).body.sandbox, true);
    } finally {
      await sandbox.close();
    }
  });
});

describe('notes, labels, status and read state', () => {
  test('notes are internal: they are never sent, and only the author or an admin deletes them', async () => {
    const id = await thread('+12125550187', [whatsappIn('+12125550187', HOUR)]);
    const before = app.sent.sends.length;
    const added = await app.post(`/api/threads/${id}/notes`, { body: 'Offered Thursday by phone' }, ana.cookie);
    assert.equal(added.body.notes[0].body, 'Offered Thursday by phone');
    assert.equal(added.body.notes[0].author.displayName, 'Ana');
    assert.equal(app.sent.sends.length, before);
    assert.equal((await app.store.listMessages(id, 50)).messages.some((m) => m.body.includes('Thursday by phone')), false);
    const noteId = added.body.notes[0].id;
    assert.equal((await app.request('DELETE', `/api/threads/${id}/notes/${noteId}`, { cookie: ben.cookie })).status, 403);
    assert.equal((await app.request('DELETE', `/api/threads/${id}/notes/${noteId}`, { cookie: ana.cookie })).body.notes.length, 0);
    const again = await app.post(`/api/threads/${id}/notes`, { body: 'Another' }, ana.cookie);
    assert.equal((await app.request('DELETE', `/api/threads/${id}/notes/${again.body.notes[0].id}`, { cookie: await app.signIn() })).status, 200, 'an admin may');
    assert.equal((await app.post(`/api/threads/${id}/notes`, { body: '' }, ana.cookie)).body.code, 'invalid_note');
    assert.equal((await app.post(`/api/threads/${id}/notes`, { body: 'x'.repeat(2001) }, ana.cookie)).body.code, 'invalid_note');
  });

  test('a note on one thread cannot be deleted through another', async () => {
    const one = await thread('+12125550188', [whatsappIn('+12125550188', HOUR)]);
    const two = await thread('+12125550189', [whatsappIn('+12125550189', HOUR)]);
    const note = (await app.post(`/api/threads/${one}/notes`, { body: 'Private' }, ana.cookie)).body.notes[0].id;
    assert.equal((await app.request('DELETE', `/api/threads/${two}/notes/${note}`, { cookie: ana.cookie })).status, 404);
  });

  test('label, done and reopen, read and unread', async () => {
    const id = await thread('+12125550190', [whatsappIn('+12125550190', HOUR)]);
    assert.equal((await app.request('PATCH', `/api/threads/${id}`, { body: { label: '  Maria   Lopez ' }, cookie: ana.cookie })).body.title, 'Maria Lopez');
    assert.equal((await app.request('PATCH', `/api/threads/${id}`, { body: { label: 'x'.repeat(81) }, cookie: ana.cookie })).status, 400);
    assert.equal((await app.request('PATCH', `/api/threads/${id}`, { body: { label: null }, cookie: ana.cookie })).body.label, null);
    assert.equal((await app.post(`/api/threads/${id}/status`, { status: 'done' }, ana.cookie)).body.status, 'done');
    assert.equal((await app.post(`/api/threads/${id}/status`, { status: 'closed' }, ana.cookie)).status, 400);
    app.clock.ms = START + 2 * MINUTE;
    try {
      await app.postEvent(whatsappIn('+12125550190', -MINUTE));
      assert.equal((await app.get(`/api/threads/${id}`, ana.cookie)).body.status, 'open', 'a new message reopens it');
      assert.equal((await app.post(`/api/threads/${id}/read`, {}, ana.cookie)).body.unread, 0);
      assert.equal((await app.post(`/api/threads/${id}/unread`, {}, ana.cookie)).body.unread, 1);
    } finally {
      app.clock.ms = START;
    }
  });
});

describe('refreshing one thread from Sent', () => {
  test('reads the conversation and the contact, and sets the opt out from Sent', async () => {
    const phone = '+12125550191';
    app.sent.messages = [sentMessage({ phone, createdAt: isoAgo(HOUR), body: 'From the read', channel: 'whatsapp' })];
    await app.postEvent(receivedEvent({ from: phone, text: 'Webhook only', at: isoAgo(2 * HOUR) }));
    const id = (await app.store.getThreadByPhone(phone))?.id as string;
    const cookie = ana.cookie;
    app.sent.contacts.set(contactIdFor(phone), { id: contactIdFor(phone), optOut: true, region: 'US', phoneInternational: '+1 212 555 0191' });
    const detail = (await app.post(`/api/threads/${id}/refresh`, {}, cookie)).body;
    assert.equal(detail.optedOut, true);
    assert.ok(detail.conversationId);
    assert.ok(detail.messages.some((m: { body: string }) => m.body === 'From the read'));
    assert.equal(detail.phoneDisplay, '+1 212 555 0191');
  });

  test('a thread that Sent has not described yet is a clear 409', async () => {
    await app.postEvent(receivedEvent({ from: '+12125550192', text: 'Only a webhook' }));
    const id = (await app.store.getThreadByPhone('+12125550192'))?.id;
    app.sent.messages = [];
    const answer = await app.post(`/api/threads/${id}/refresh`, {}, ana.cookie);
    assert.equal(answer.status, 409);
    assert.equal(answer.body.code, 'unknown_contact');
  });
});

describe('the list', () => {
  test('counts, filters and search over HTTP', async () => {
    const fresh = await createTestApp();
    try {
      const admin = await fresh.signIn();
      await fresh.postEvent(receivedEvent({ from: BERT, text: 'Can I move my cleaning to Thursday?', at: isoAgo(MINUTE) }));
      await fresh.postEvent(receivedEvent({ from: CARLA, text: 'Is Saturday open?', channel: 'whatsapp', at: isoAgo(HOUR) }));
      fresh.sent.messages = [];
      fresh.clock.ms = START;
      const all = await fresh.get('/api/threads?filter=all', admin);
      assert.equal(all.body.threads.length, 2);
      assert.deepEqual(all.body.counts, { all: 2, open: 2, mine: 0, unassigned: 2, unread: 2, blocked: 0, done: 0 });
      assert.deepEqual((await fresh.get('/api/threads?q=thursday', admin)).body.threads.map((t: { phone: string }) => t.phone), [BERT]);
      assert.deepEqual((await fresh.get('/api/threads?channel=whatsapp', admin)).body.threads.map((t: { phone: string }) => t.phone), [CARLA]);
      assert.equal((await fresh.get('/api/threads?filter=nonsense', admin)).body.threads.length, 2, 'an unknown filter is open');
      assert.equal((await fresh.get('/api/threads?limit=1', admin)).body.nextCursor !== null, true);
    } finally {
      await fresh.close();
    }
  });
});
