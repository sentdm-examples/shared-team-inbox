import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { parseMessageEvent } from '../src/ingest';
import { REPLAY_WINDOW_SECONDS } from '../src/signature';
import { ACCOUNT_ID, BERT, CARLA, consentEvent, createTestApp, fakeSecret, HOUR, MINUTE, OTHER_ACCOUNT_ID, receivedEvent, START, statusEvent, type TestApp } from './helpers';

let app: TestApp;
before(async () => {
  app = await createTestApp();
});
after(async () => app.close());

const threadOf = async (phone: string) => app.store.getThreadByPhone(phone);

describe('parsing', () => {
  const at = new Date(START);
  test('a received message names the contact by inbound_number', () => {
    const event = parseMessageEvent(receivedEvent({ id: 'r1', from: BERT, text: 'Hi', channel: 'whatsapp' }), at);
    assert.equal(event?.kind, 'received');
    assert.equal(event?.kind === 'received' && event.record.phone, BERT);
    assert.equal(event?.kind === 'received' && event.record.channel, 'whatsapp');
  });

  test('a status event names the contact by outbound_number, the recipient', () => {
    const event = parseMessageEvent(statusEvent({ id: 'o1', to: BERT, status: 'DELIVERED', body: 'Thanks' }), at);
    assert.equal(event?.kind === 'status' && event.record.phone, BERT);
    assert.equal(event?.kind === 'status' && event.record.direction, 'outbound');
  });

  test('the pseudo channels sent and auto are stored as auto', () => {
    const body = statusEvent({ id: 'o2', to: BERT, status: 'BLOCKED', channel: 'sent', reasonCode: 'BUSINESS_003' });
    assert.equal(parseMessageEvent(body, at)?.kind === 'status' && (parseMessageEvent(body, at) as { record: { channel: string } }).record.channel, 'auto');
  });

  test('events this app does not use, and events with no usable number, are ignored', () => {
    assert.equal(parseMessageEvent({ field: 'call', event: 'call.completed', payload: {} }, at), null);
    assert.equal(parseMessageEvent({ field: 'message', event: 'message.charged', payload: { message_id: 'x', outbound_number: BERT } }, at), null);
    assert.equal(parseMessageEvent({ field: 'contact', event: 'contact.help', payload: { from: BERT } }, at), null);
    assert.equal(parseMessageEvent(receivedEvent({ from: 'not a number', text: 'x' }), at), null);
    assert.equal(parseMessageEvent('nope', at), null);
    assert.equal(parseMessageEvent(null, at), null);
  });

  test('hidden characters are removed from text', () => {
    const event = parseMessageEvent(receivedEvent({ from: BERT, text: 'a\u202Eb\u200Bc\u0000d\r\ne' }), at);
    assert.equal(event?.kind === 'received' && event.record.body, 'abcd\ne');
  });
});

describe('the endpoint', () => {
  test('a signed inbound message makes a thread with one unread message', async () => {
    const answer = await app.postEvent(receivedEvent({ id: 'in-1', from: BERT, text: 'Can I move my cleaning?', at: new Date(START).toISOString() }));
    assert.equal(answer.status, 200);
    assert.equal(answer.body.applied, true);
    const thread = await threadOf(BERT);
    assert.equal(thread?.unreadCount, 1);
    assert.equal(thread?.lastMessagePreview, 'Can I move my cleaning?');
  });

  test('the same event id is applied once', async () => {
    const event = receivedEvent({ id: 'in-dup', from: CARLA, text: 'Hello' });
    assert.equal((await app.postEvent(event, { id: 'evt-dup' })).body.applied, true);
    const again = await app.postEvent(event, { id: 'evt-dup' });
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    const thread = await threadOf(CARLA);
    assert.equal((await app.store.listMessages(thread?.id as string, 10)).messages.length, 1);
    assert.equal(thread?.unreadCount, 1);
  });

  test('a different event id for the same message id is still one message', async () => {
    const event = receivedEvent({ id: 'in-same', from: '+12125550140', text: 'Once' });
    await app.postEvent(event, { id: 'evt-a' });
    await app.postEvent(event, { id: 'evt-b' });
    const thread = await threadOf('+12125550140');
    assert.equal((await app.store.listMessages(thread?.id as string, 10)).messages.length, 1);
  });

  test('status events arrive out of order and the message ends as delivered', async () => {
    const to = '+12125550141';
    await app.postEvent(statusEvent({ id: 'out-9', to, status: 'DELIVERED', body: 'See you then' }));
    await app.postEvent(statusEvent({ id: 'out-9', to, status: 'SENT' }));
    await app.postEvent(statusEvent({ id: 'out-9', to, status: 'QUEUED' }));
    const thread = await threadOf(to);
    const [message] = (await app.store.listMessages(thread?.id as string, 10)).messages;
    assert.equal(message?.status, 'DELIVERED');
    assert.equal(message?.body, 'See you then');
    assert.equal(message?.direction, 'outbound');
  });

  test('message.blocked shows its reason on the thread', async () => {
    const to = '+12125550142';
    await app.postEvent(statusEvent({ id: 'blk-1', to, status: 'BLOCKED', channel: 'sent', reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation with this contact.' }));
    const thread = await threadOf(to);
    assert.equal(thread?.blockedStatus, 'BLOCKED');
    assert.equal(thread?.blockedCode, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(thread?.blockedReason, 'No open conversation with this contact.');
  });

  test('message.filtered for an opted-out contact marks the thread opted out', async () => {
    const to = '+12125550143';
    await app.postEvent(statusEvent({ id: 'flt-1', to, status: 'FILTERED', reasonCode: 'BUSINESS_004' }));
    assert.equal((await threadOf(to))?.optedOut, true);
  });

  test('contact events set and clear the opt out, newest signal wins', async () => {
    const from = '+12125550144';
    await app.postEvent(receivedEvent({ from, text: 'STOP', at: new Date(START).toISOString() }));
    await app.postEvent(consentEvent({ from, optOut: true, at: new Date(START).toISOString() }));
    assert.equal((await threadOf(from))?.optedOut, true);
    await app.postEvent(consentEvent({ from, optOut: false, at: new Date(START - HOUR).toISOString() }));
    assert.equal((await threadOf(from))?.optedOut, true, 'an older opt in is ignored');
    await app.postEvent(consentEvent({ from, optOut: false, at: new Date(START + MINUTE).toISOString() }));
    assert.equal((await threadOf(from))?.optedOut, false);
  });

  test('an opt out that arrives before its message still lands', async () => {
    const from = '+12125550145';
    await app.postEvent(consentEvent({ from, optOut: true }));
    await app.postEvent(receivedEvent({ from, text: 'STOP' }));
    const thread = await threadOf(from);
    assert.equal(thread?.optedOut, true);
    assert.equal(thread?.lastMessagePreview, 'STOP');
  });

  test('an event of another account is kept apart and not applied', async () => {
    const from = '+12125550146';
    const answer = await app.postEvent(receivedEvent({ from, text: 'Not ours', account: OTHER_ACCOUNT_ID }));
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ignored, 'another account');
    assert.equal(await threadOf(from), null);
    const kept = await app.store.listUnattributed(5);
    assert.equal(kept[0]?.accountId, OTHER_ACCOUNT_ID);
  });

  test('an event with no account id is not applied', async () => {
    const body = receivedEvent({ from: '+12125550147', text: 'No account' });
    delete (body.payload as { account_id?: string }).account_id;
    assert.equal((await app.postEvent(body)).body.ignored, 'another account');
    assert.equal(await threadOf('+12125550147'), null);
  });

  test('an unrelated event is acknowledged and ignored', async () => {
    const answer = await app.postEvent({ field: 'call', event: 'call.completed', payload: { account_id: ACCOUNT_ID } });
    assert.equal(answer.status, 200);
    assert.ok(answer.body.ignored);
  });

  test('a body that is not JSON is acknowledged when signed', async () => {
    const answer = await app.postEvent(null, { rawBody: 'not json at all' });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ignored, 'not json');
  });

  test('markup in a message is stored as typed', async () => {
    const text = '<img src=x onerror=alert(1)> and <script>steal()</script>';
    await app.postEvent(receivedEvent({ id: 'xss-1', from: '+12125550148', text }));
    const thread = await threadOf('+12125550148');
    assert.equal((await app.store.listMessages(thread?.id as string, 1)).messages[0]?.body, text);
  });
});

describe('what a bad request gets', () => {
  const event = () => receivedEvent({ from: '+12125550150', text: 'x' });

  test('a wrong signature is 401 and nothing is stored', async () => {
    const answer = await app.postEvent(event(), { secret: fakeSecret('another-secret-0123456789') });
    assert.equal(answer.status, 401);
    assert.equal(await threadOf('+12125550150'), null);
  });

  test('a body that was changed after signing is 401', async () => {
    const body = JSON.stringify(event());
    const answer = await app.postEvent(null, { rawBody: body.replace('"x"', '"y"'), signedBody: body });
    assert.equal(answer.status, 401);
  });

  test('a timestamp outside the five minute window is 401, inside it is accepted', async () => {
    const stale = await app.postEvent(event(), { timestamp: START - (REPLAY_WINDOW_SECONDS + 5) * 1000 });
    assert.equal(stale.status, 401);
    const future = await app.postEvent(event(), { timestamp: START + (REPLAY_WINDOW_SECONDS + 5) * 1000 });
    assert.equal(future.status, 401);
    const fresh = await app.postEvent(event(), { timestamp: START - (REPLAY_WINDOW_SECONDS - 5) * 1000 });
    assert.equal(fresh.status, 200);
  });

  test('missing signature headers are 400', async () => {
    const answer = await app.postEvent(event(), { headers: { 'webhook-signature': '' } });
    assert.equal(answer.status, 400);
  });

  test('an oversized body is 413', async () => {
    const answer = await app.postEvent(null, { rawBody: 'x'.repeat(200_000) });
    assert.equal(answer.status, 413);
  });

  test('without a configured secret every delivery is 503', async () => {
    const bare = await createTestApp({ webhookSecrets: [] });
    try {
      assert.equal((await bare.postEvent(event())).status, 503);
    } finally {
      await bare.close();
    }
  });

  test('a rotated secret still verifies while both are listed', async () => {
    const rotating = await createTestApp({ webhookSecrets: [fakeSecret('new-secret-0123456789-abcdef'), fakeSecret('webhook-secret-for-tests-0123456789')] });
    try {
      assert.equal((await rotating.postEvent(event())).status, 200);
      assert.equal((await rotating.postEvent(event(), { secret: fakeSecret('new-secret-0123456789-abcdef') })).status, 200);
    } finally {
      await rotating.close();
    }
  });

  test('a failed write releases the claim so that the retry is applied', async () => {
    const flaky = await createTestApp();
    try {
      const original = flaky.store.atomically.bind(flaky.store);
      let failures = 1;
      flaky.store.atomically = async (work) =>
        original(async (ops) => {
          const wrapped = Object.create(ops) as typeof ops;
          wrapped.recordMessages = async (inputs) => {
            if (failures-- > 0) throw new Error('disk full');
            return ops.recordMessages(inputs);
          };
          return work(wrapped);
        });
      const body = receivedEvent({ id: 'retry-1', from: '+12125550151', text: 'Please retry' });
      await assert.rejects(flaky.postEvent(body, { id: 'evt-retry' }), /disk full/);
      const retried = await flaky.postEvent(body, { id: 'evt-retry' });
      assert.equal(retried.body.applied, true);
      assert.equal((await flaky.store.getThreadByPhone('+12125550151'))?.lastMessagePreview, 'Please retry');
    } finally {
      await flaky.close();
    }
  });

  test('with a sender profile set, only its events are applied', async () => {
    const profile = 'a1b2c3d4-9dad-41d1-8aa4-00c04fd430c9';
    const scoped = await createTestApp({ profileId: profile });
    try {
      assert.equal((await scoped.postEvent(receivedEvent({ from: '+12125550152', text: 'Org event', account: ACCOUNT_ID }))).body.ignored, 'another account');
      assert.equal((await scoped.postEvent(receivedEvent({ from: '+12125550152', text: 'Profile event', account: profile }))).body.applied, true);
    } finally {
      await scoped.close();
    }
  });
});
