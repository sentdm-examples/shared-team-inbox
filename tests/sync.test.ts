import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { BERT, CARLA, createTestApp, DAY, HOUR, isoAgo, MINUTE, sentMessage, START, type TestApp } from './helpers';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp({ syncIntervalSeconds: 60, syncMaxPages: 3 });
});
afterEach(async () => app.close());

const many = (count: number, phone = BERT) => Array.from({ length: count }, (_, i) => sentMessage({ phone, createdAt: isoAgo(i * MINUTE + MINUTE), body: `message ${i}` }));

describe('reading GET /v3/conversations', () => {
  test('the first read imports every page it is allowed to and marks the threads read', async () => {
    app.sent.messages = [...many(150, BERT), ...many(10, CARLA)];
    const result = await app.syncer.run();
    assert.equal(result.pages, 2);
    assert.equal(result.added, 160);
    const bert = await app.store.getThreadByPhone(BERT);
    assert.equal(bert?.unreadCount, 0, 'an import does not open with everything unread');
    assert.equal((await app.store.threadCounts('x')).all, 2);
    assert.equal(await app.syncer.lastSyncAt(), new Date(START).toISOString());
  });

  test('a read stops at SYNC_MAX_PAGES', async () => {
    app.sent.messages = many(450);
    const result = await app.syncer.run();
    assert.equal(result.pages, 3);
    assert.equal(result.fetched, 300);
  });

  test('a later read stops after the first page that holds nothing new', async () => {
    app.sent.messages = many(250);
    await app.syncer.run();
    app.sent.calls.length = 0;
    app.clock.ms += 5 * MINUTE;
    const result = await app.syncer.run();
    assert.equal(app.sent.calls.filter((call) => call === 'listMessages').length, 1);
    assert.equal(result.added, 0);
    assert.equal(result.updated, 0);
  });

  test('a message that arrived while the webhook was down is added and is unread', async () => {
    app.sent.messages = many(3);
    await app.syncer.run();
    app.sent.messages.unshift(sentMessage({ phone: BERT, createdAt: new Date(START + MINUTE).toISOString(), body: 'Missed webhook' }));
    app.clock.ms += 5 * MINUTE;
    const result = await app.syncer.run();
    assert.equal(result.added, 1);
    const thread = await app.store.getThreadByPhone(BERT);
    assert.equal(thread?.unreadCount, 1);
    assert.equal(thread?.lastMessagePreview, 'Missed webhook');
  });

  test('a status that moved at Sent is picked up', async () => {
    const queued = sentMessage({ phone: BERT, direction: 'outbound', status: 'QUEUED', createdAt: isoAgo(MINUTE), body: 'On our way' });
    app.sent.messages = [queued];
    await app.syncer.run();
    app.sent.messages = [{ ...queued, status: 'DELIVERED' }];
    app.clock.ms += 5 * MINUTE;
    const result = await app.syncer.run();
    assert.equal(result.updated, 1);
    const thread = await app.store.getThreadByPhone(BERT);
    assert.equal((await app.store.listMessages(thread?.id as string, 5)).messages[0]?.status, 'DELIVERED');
  });

  test('a failed read is recorded and thrown, and the next read clears the error', async () => {
    app.sent.failNext('listMessages');
    await assert.rejects(app.syncer.run());
    assert.match((await app.syncer.lastError()) ?? '', /boom/);
    assert.equal(await app.syncer.lastSyncAt(), null);
    app.sent.messages = many(1);
    await app.syncer.run();
    assert.equal(await app.syncer.lastError(), null);
  });

  test('two reads at once share one request to Sent', async () => {
    app.sent.messages = many(5);
    const [a, b] = await Promise.all([app.syncer.run(), app.syncer.run()]);
    assert.deepEqual(a, b);
    assert.equal(app.sent.calls.filter((call) => call === 'listMessages').length, 1);
  });

  test('the same read twice stores each message once', async () => {
    app.sent.messages = many(20);
    await app.syncer.run();
    app.clock.ms += 5 * MINUTE;
    await app.syncer.run();
    const thread = await app.store.getThreadByPhone(BERT);
    assert.equal((await app.store.listMessages(thread?.id as string, 100)).messages.length, 20);
  });
});

describe('when the thread list asks for a fresh read', () => {
  test('the first list waits for the read, later lists do not start another within the interval', async () => {
    app.sent.messages = many(2);
    const cookie = await app.signIn();
    const first = await app.get('/api/threads', cookie);
    assert.equal(first.body.threads.length, 1);
    assert.equal(first.body.lastSyncAt, new Date(START).toISOString());
    await app.get('/api/threads', cookie);
    assert.equal(app.sent.calls.filter((call) => call === 'listMessages').length, 1);
  });

  test('after the interval a read starts in the background and the list still answers', async () => {
    app.sent.messages = many(2);
    const cookie = await app.signIn();
    await app.get('/api/threads', cookie);
    app.clock.ms += 2 * MINUTE;
    app.sent.failNext('listMessages');
    const answer = await app.get('/api/threads', cookie);
    assert.equal(answer.status, 200, 'a failing Sent does not break the list');
  });

  test('a failed attempt is not repeated on every poll', async () => {
    const cookie = await app.signIn();
    app.sent.failNext('listMessages');
    await app.get('/api/threads', cookie);
    await app.get('/api/threads', cookie);
    await app.get('/api/threads', cookie);
    assert.equal(app.sent.calls.filter((call) => call === 'listMessages').length, 1);
  });

  test('POST /api/sync reads now, and a Sent error comes back as a readable 502', async () => {
    app.sent.messages = many(1);
    const cookie = await app.signIn();
    const ok = await app.post('/api/sync', {}, cookie);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.added, 1);
    app.sent.failNext('listMessages', new (await import('@sentdm/sentdm')).default.AuthenticationError(401, { error: { code: 'AUTH_001', message: 'bad key' } }, 'bad key', new Headers()));
    const bad = await app.post('/api/sync', {}, cookie);
    assert.equal(bad.status, 502);
    assert.match(bad.body.error, /API key/);
  });
});

describe('the time a thread was last read', () => {
  test('a day old import is read', async () => {
    app.sent.messages = [sentMessage({ phone: BERT, createdAt: isoAgo(DAY + HOUR) })];
    await app.syncer.run();
    assert.equal((await app.store.getThreadByPhone(BERT))?.unreadCount, 0);
  });
});
