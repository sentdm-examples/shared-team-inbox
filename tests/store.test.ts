import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { RecordMessage, Store } from '../src/store';
import { advanceStatus } from '../src/store';
import { BERT, CARLA, contactIdFor, DANA, DAY, HOUR, isoAgo, MINUTE, nextId, START } from './helpers';
import { openTestStore } from './store-open';

let store: Store;
let close: () => Promise<void>;

before(async () => {
  ({ store, close } = await openTestStore());
});
after(async () => close());

const USER = { id: '9a000000-0000-4000-8000-000000000001', username: 'ana', displayName: 'Ana', role: 'agent' as const, passwordHash: 'x', now: new Date(START).toISOString() };

beforeEach(async () => {
  const { rawRows } = await import('./store-open');
  for (const table of ['notes', 'messages', 'threads', 'users', 'seen_events', 'unattributed_events', 'meta']) await rawRows(store, `DELETE FROM ${table}`);
  await store.createUser(USER);
});

function msg(overrides: Partial<RecordMessage> & Pick<RecordMessage, 'phone'>): RecordMessage {
  return {
    id: nextId('s'),
    direction: 'inbound',
    channel: 'sms',
    status: 'RECEIVED',
    statusAt: isoAgo(0),
    body: 'Hi',
    createdAt: isoAgo(0),
    source: 'webhook',
    ...overrides,
  };
}

describe('status rank', () => {
  test('moves forward only, and the final states are locked', () => {
    assert.equal(advanceStatus('QUEUED', 'SENT'), true);
    assert.equal(advanceStatus('DELIVERED', 'SENT'), false);
    assert.equal(advanceStatus('SENT', 'DELIVERED'), true);
    assert.equal(advanceStatus('DELIVERED', 'READ'), true);
    assert.equal(advanceStatus('READ', 'DELIVERED'), false);
    assert.equal(advanceStatus('FAILED', 'DELIVERED'), false);
    assert.equal(advanceStatus('DELIVERED', 'FAILED'), false);
    assert.equal(advanceStatus('QUEUED', 'BLOCKED'), true);
    assert.equal(advanceStatus('RECEIVED', 'DELIVERED'), false);
    assert.equal(advanceStatus('SIMULATED', 'DELIVERED'), false);
    assert.equal(advanceStatus('QUEUED', 'UNKNOWN'), false);
  });
});

describe('recordMessages', () => {
  test('one thread per number across channels', async () => {
    await store.recordMessages([
      msg({ phone: BERT, channel: 'sms', createdAt: isoAgo(2 * DAY) }),
      msg({ phone: BERT, channel: 'whatsapp', createdAt: isoAgo(HOUR) }),
      msg({ phone: BERT, channel: 'rcs', createdAt: isoAgo(MINUTE) }),
      msg({ phone: CARLA }),
    ]);
    const page = await store.listThreads({ filter: 'all', userId: USER.id, limit: 10 });
    assert.equal(page.threads.length, 2);
    const bert = (await store.getThreadByPhone(BERT)) as NonNullable<Awaited<ReturnType<Store['getThreadByPhone']>>>;
    assert.deepEqual(bert.channels, ['sms', 'whatsapp', 'rcs']);
    assert.equal(bert.lastChannel, 'rcs');
  });

  test('the same message id is stored once, and a repeat changes nothing', async () => {
    const first = msg({ id: 'dup-1', phone: BERT });
    const [one] = await store.recordMessages([first]);
    const [two] = await store.recordMessages([first]);
    assert.equal(one?.created, true);
    assert.equal(two?.created, false);
    assert.equal(two?.changed, false);
    assert.equal((await store.listMessages((one as { thread: { id: string } }).thread.id, 10)).messages.length, 1);
  });

  test('the same id twice in one batch is one message', async () => {
    const results = await store.recordMessages([msg({ id: 'twice', phone: BERT }), msg({ id: 'twice', phone: BERT, body: 'Hi' })]);
    assert.equal(results.length, 2);
    const thread = await store.getThreadByPhone(BERT);
    assert.equal((await store.listMessages(thread?.id as string, 10)).messages.length, 1);
  });

  test('a status event moves a message forward and an older status is ignored', async () => {
    const base = msg({ id: 'out-1', phone: BERT, direction: 'outbound', status: 'QUEUED' });
    await store.recordMessages([base]);
    await store.recordMessages([{ ...base, status: 'DELIVERED' }]);
    const [late] = await store.recordMessages([{ ...base, status: 'SENT' }]);
    assert.equal(late?.message.status, 'DELIVERED');
    assert.equal(late?.changed, false);
  });

  test('a webhook row learns who sent it when the reply path records the same id', async () => {
    await store.recordMessages([msg({ id: 'out-2', phone: BERT, direction: 'outbound', status: 'QUEUED', source: 'webhook' })]);
    const [result] = await store.recordMessages([msg({ id: 'out-2', phone: BERT, direction: 'outbound', status: 'QUEUED', source: 'reply', sentBy: USER.id, clientRequestId: 'req-12345678' })]);
    assert.equal(result?.message.sentBy, USER.id);
    assert.equal((await store.findByRequestId('req-12345678'))?.id, 'out-2');
  });

  test('a pseudo channel is replaced by the real one, and a sync fixes the creation time', async () => {
    await store.recordMessages([msg({ id: 'out-3', phone: BERT, direction: 'outbound', status: 'QUEUED', channel: 'auto', createdAt: isoAgo(5 * MINUTE) })]);
    const [result] = await store.recordMessages([msg({ id: 'out-3', phone: BERT, direction: 'outbound', status: 'SENT', channel: 'whatsapp', createdAt: isoAgo(6 * MINUTE), source: 'sync' })]);
    assert.equal(result?.message.channel, 'whatsapp');
    assert.equal(result?.message.createdAt, isoAgo(6 * MINUTE));
  });

  test('a late message does not become the last one', async () => {
    await store.recordMessages([msg({ phone: BERT, body: 'newest', createdAt: isoAgo(MINUTE) })]);
    await store.recordMessages([msg({ phone: BERT, body: 'older', createdAt: isoAgo(HOUR) })]);
    const thread = await store.getThreadByPhone(BERT);
    assert.equal(thread?.lastMessagePreview, 'newest');
    assert.equal(thread?.lastMessageAt, isoAgo(MINUTE));
  });

  test('contact facts from a read are kept on the thread', async () => {
    await store.recordMessages([msg({ phone: BERT, source: 'sync', contact: { contactId: contactIdFor(BERT), customerId: '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10', region: 'US', phoneInternational: '+1 212 555 0123' } })]);
    const thread = await store.getThreadByPhone(BERT);
    assert.equal(thread?.contactId, contactIdFor(BERT));
    assert.equal(thread?.phoneInternational, '+1 212 555 0123');
  });

  test('text is stored exactly, including markup', async () => {
    const text = 'Is <b>this</b> right? <script>alert(1)</script> \'; DROP TABLE messages; --';
    const [result] = await store.recordMessages([msg({ phone: BERT, body: text })]);
    assert.equal(result?.message.body, text);
    assert.equal(await store.countUsers(), 1);
  });
});

describe('thread facts', () => {
  test('the facts behind the reply rules come from the messages', async () => {
    await store.recordMessages([
      msg({ phone: BERT, channel: 'whatsapp', body: 'STOP', createdAt: isoAgo(3 * HOUR) }),
      msg({ phone: BERT, channel: 'whatsapp', body: 'Is Saturday open?', createdAt: isoAgo(2 * HOUR) }),
      msg({ phone: BERT, channel: 'sms', body: 'Also by text', createdAt: isoAgo(HOUR) }),
      msg({ phone: BERT, direction: 'outbound', status: 'DELIVERED', templateName: 'reopen_conversation', body: 'Template text', createdAt: isoAgo(90 * MINUTE) }),
      msg({ phone: BERT, direction: 'outbound', status: 'DELIVERED', templateName: 'FREE_TEXT_SYS_TEMPLATE', body: 'Free text', createdAt: isoAgo(30 * MINUTE) }),
    ]);
    const thread = await store.getThreadByPhone(BERT);
    assert.equal(thread?.lastWhatsAppInboundAt, isoAgo(2 * HOUR), 'a bare STOP does not open the window');
    assert.equal(thread?.lastReplyAt, isoAgo(HOUR));
    assert.equal(thread?.lastTemplateAt, isoAgo(90 * MINUTE), 'free text is not a template');
    assert.equal(thread?.lastInboundChannel, 'sms');
  });

  test('a refused template does not count as a template', async () => {
    await store.recordMessages([msg({ phone: CARLA, direction: 'outbound', status: 'FAILED', templateName: 'reopen_conversation', body: 'x', createdAt: isoAgo(HOUR) })]);
    assert.equal((await store.getThreadByPhone(CARLA))?.lastTemplateAt, null);
  });
});

describe('unread and read', () => {
  test('a new inbound message is unread, reading clears it, mark unread brings back one', async () => {
    await store.recordMessages([msg({ phone: BERT, createdAt: isoAgo(2 * MINUTE) }), msg({ phone: BERT, createdAt: isoAgo(MINUTE) })]);
    const thread = (await store.getThreadByPhone(BERT)) as { id: string; unreadCount: number };
    assert.equal(thread.unreadCount, 2);
    assert.equal((await store.markRead(thread.id, isoAgo(0)))?.unreadCount, 0);
    assert.equal((await store.markUnread(thread.id))?.unreadCount, 1);
    await store.recordMessages([msg({ phone: BERT, createdAt: new Date(START + MINUTE).toISOString() })]);
    assert.equal((await store.getThread(thread.id))?.unreadCount, 2);
  });

  test('the first import marks what it reads as read', async () => {
    await store.recordMessages([msg({ phone: BERT, source: 'sync', createdAt: isoAgo(DAY), newThreadReadAt: isoAgo(0) })]);
    assert.equal((await store.getThreadByPhone(BERT))?.unreadCount, 0);
  });

  test('our own messages are never unread', async () => {
    await store.recordMessages([msg({ phone: BERT, direction: 'outbound', status: 'DELIVERED' })]);
    assert.equal((await store.getThreadByPhone(BERT))?.unreadCount, 0);
  });
});

describe('blocked', () => {
  const outbound = (status: string, ago: number, extra: Partial<RecordMessage> = {}) => msg({ phone: BERT, direction: 'outbound', status, createdAt: isoAgo(ago), ...extra });

  test('the latest outbound message decides, and a later success clears it', async () => {
    const [blocked] = await store.recordMessages([outbound('BLOCKED', HOUR, { id: 'b-1', channel: 'auto', reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation' })]);
    assert.equal(blocked?.thread.blockedCode, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(blocked?.thread.blockedStatus, 'BLOCKED');
    const [fixed] = await store.recordMessages([outbound('DELIVERED', MINUTE, { id: 'b-2', templateName: 'reopen_conversation' })]);
    assert.equal(fixed?.thread.blockedMessageId, null);
  });

  test('Mark handled hides the current one, and the next failure shows again', async () => {
    await store.recordMessages([outbound('FAILED', HOUR, { id: 'f-1', reasonCode: 'WHATSAPP_TEMPLATE_REQUIRED', channel: 'whatsapp' })]);
    const thread = (await store.getThreadByPhone(BERT)) as { id: string };
    assert.equal((await store.dismissBlocked(thread.id))?.blockedMessageId, null);
    const [again] = await store.recordMessages([outbound('BLOCKED', MINUTE, { id: 'f-2', reasonCode: 'BUSINESS_003' })]);
    assert.equal(again?.thread.blockedCode, 'BUSINESS_003');
  });

  test('a message that fails later turns the thread blocked', async () => {
    await store.recordMessages([outbound('QUEUED', MINUTE, { id: 'q-1' })]);
    const [failed] = await store.recordMessages([outbound('FAILED', MINUTE, { id: 'q-1', reasonCode: 'DELIVERY_003', reason: 'No route' })]);
    assert.equal(failed?.thread.blockedCode, 'DELIVERY_003');
  });
});

describe('opt out', () => {
  test('an older signal never overwrites a newer one', async () => {
    await store.applyOptOut({ phone: DANA, optedOut: true, at: isoAgo(MINUTE) });
    await store.applyOptOut({ phone: DANA, optedOut: false, at: isoAgo(HOUR) });
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, true);
    await store.applyOptOut({ phone: DANA, optedOut: false, at: isoAgo(0) });
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, false);
  });
});

describe('opt out from the history', () => {
  test('the last consent keyword decides, and a newer contact signal wins over it', async () => {
    await store.recordMessages([msg({ phone: DANA, body: 'STOP', createdAt: isoAgo(2 * HOUR), source: 'sync' })]);
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, true);
    await store.recordMessages([msg({ phone: DANA, body: ' start ', createdAt: isoAgo(HOUR), source: 'sync' })]);
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, false);
    await store.recordMessages([msg({ phone: DANA, body: 'Cancel', createdAt: isoAgo(30 * MINUTE), source: 'sync' })]);
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, true);
    await store.applyOptOut({ phone: DANA, optedOut: false, at: isoAgo(MINUTE) });
    await store.recordMessages([msg({ phone: DANA, body: 'Thanks', createdAt: isoAgo(0) })]);
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, false, 'the contact event is newer than the keyword');
  });

  test('a sentence that contains a keyword is not one', async () => {
    await store.recordMessages([msg({ phone: DANA, body: 'please stop calling me about the other thing' })]);
    assert.equal((await store.getThreadByPhone(DANA))?.optedOut, false);
  });
});

describe('assignment', () => {
  test('compare and set: the second taker loses', async () => {
    const [result] = await store.recordMessages([msg({ phone: BERT })]);
    const id = result?.thread.id as string;
    await store.createUser({ ...USER, id: '9a000000-0000-4000-8000-000000000002', username: 'ben', displayName: 'Ben' });
    assert.equal((await store.setAssignee(id, null, USER.id))?.assignedTo, USER.id);
    assert.equal(await store.setAssignee(id, null, '9a000000-0000-4000-8000-000000000002'), null);
    assert.equal((await store.setAssignee(id, USER.id, null))?.assignedTo, null);
  });
});

describe('list, filters, search and pages', () => {
  beforeEach(async () => {
    await store.recordMessages([
      msg({ phone: BERT, body: 'Can I move my cleaning to Thursday?', createdAt: isoAgo(MINUTE) }),
      msg({ phone: CARLA, channel: 'whatsapp', body: 'Is Saturday open?', createdAt: isoAgo(HOUR) }),
      msg({ phone: DANA, body: 'Thank you', createdAt: isoAgo(DAY) }),
      msg({ phone: DANA, direction: 'outbound', status: 'FAILED', reasonCode: 'DELIVERY_003', createdAt: isoAgo(DAY - MINUTE) }),
    ]);
  });

  const phones = async (query: Partial<Parameters<Store['listThreads']>[0]> = {}) =>
    (await store.listThreads({ filter: 'all', userId: USER.id, limit: 10, ...query })).threads.map((thread) => thread.phone);

  test('newest first', async () => assert.deepEqual(await phones(), [BERT, CARLA, DANA]));

  test('the filters', async () => {
    const carla = (await store.getThreadByPhone(CARLA)) as { id: string };
    await store.setAssignee(carla.id, null, USER.id);
    await store.setThreadStatus((await store.getThreadByPhone(DANA))?.id as string, 'done', isoAgo(0));
    assert.deepEqual(await phones({ filter: 'open' }), [BERT, CARLA]);
    assert.deepEqual(await phones({ filter: 'mine' }), [CARLA]);
    assert.deepEqual(await phones({ filter: 'unassigned' }), [BERT]);
    assert.deepEqual(await phones({ filter: 'unread' }), [BERT, CARLA]);
    assert.deepEqual(await phones({ filter: 'done' }), [DANA]);
    assert.deepEqual(await phones({ filter: 'blocked' }), [], 'a done thread is not blocked work');
    await store.setThreadStatus((await store.getThreadByPhone(DANA))?.id as string, 'open', isoAgo(0));
    assert.deepEqual(await phones({ filter: 'blocked' }), [DANA]);
    assert.deepEqual(await store.threadCounts(USER.id), { all: 3, open: 3, mine: 1, unassigned: 2, unread: 3, blocked: 1, done: 0 });
  });

  test('search finds text, numbers and labels, and treats wildcards as text', async () => {
    assert.deepEqual(await phones({ q: 'thursday' }), [BERT]);
    assert.deepEqual(await phones({ q: '555 0124' }), [CARLA]);
    await store.setLabel((await store.getThreadByPhone(DANA))?.id as string, 'Dana Wu');
    assert.deepEqual(await phones({ q: 'dana' }), [DANA]);
    assert.deepEqual(await phones({ q: '%' }), []);
    assert.deepEqual(await phones({ q: "' OR 1=1 --" }), []);
  });

  test('channel filter', async () => assert.deepEqual(await phones({ channel: 'whatsapp' }), [CARLA]));

  test('pages by cursor without repeats', async () => {
    const first = await store.listThreads({ filter: 'all', userId: USER.id, limit: 2 });
    assert.equal(first.threads.length, 2);
    assert.ok(first.nextCursor);
    const second = await store.listThreads({ filter: 'all', userId: USER.id, limit: 2, cursor: first.nextCursor as string });
    assert.deepEqual(second.threads.map((t) => t.phone), [DANA]);
    assert.equal(second.nextCursor, null);
  });

  test('messages page backwards, oldest first', async () => {
    const batch = Array.from({ length: 7 }, (_, i) => msg({ id: `page-${i}`, phone: '+12125550130', body: `n${i}`, createdAt: isoAgo((10 - i) * MINUTE) }));
    const [first] = await store.recordMessages(batch);
    const id = first?.thread.id as string;
    const newest = await store.listMessages(id, 3);
    assert.deepEqual(newest.messages.map((m) => m.body), ['n4', 'n5', 'n6']);
    assert.equal(newest.hasOlder, true);
    const older = await store.listMessages(id, 3, 'page-4');
    assert.deepEqual(older.messages.map((m) => m.body), ['n1', 'n2', 'n3']);
    const oldest = await store.listMessages(id, 3, 'page-1');
    assert.deepEqual(oldest.messages.map((m) => m.body), ['n0']);
    assert.equal(oldest.hasOlder, false);
  });
});

describe('reopening', () => {
  test('a new inbound message reopens a done thread, an old one read late does not', async () => {
    const [first] = await store.recordMessages([msg({ phone: BERT, createdAt: isoAgo(DAY) })]);
    const id = first?.thread.id as string;
    await store.setThreadStatus(id, 'done', isoAgo(HOUR));
    await store.recordMessages([msg({ phone: BERT, createdAt: isoAgo(2 * HOUR), source: 'sync' })]);
    assert.equal((await store.getThread(id))?.status, 'done');
    await store.recordMessages([msg({ phone: BERT, createdAt: isoAgo(MINUTE) })]);
    assert.equal((await store.getThread(id))?.status, 'open');
  });

  test('a reply in the same second as Mark done reopens it, because Sent gives times to the second', async () => {
    const [first] = await store.recordMessages([msg({ phone: BERT, createdAt: isoAgo(DAY) })]);
    const id = first?.thread.id as string;
    const doneAt = '2026-12-18T12:00:00.700Z';
    await store.setThreadStatus(id, 'done', doneAt);
    await store.recordMessages([msg({ phone: BERT, createdAt: '2026-12-18T11:59:59.000Z', source: 'sync' })]);
    assert.equal((await store.getThread(id))?.status, 'done', 'a message from the second before does not reopen it');
    await store.recordMessages([msg({ phone: BERT, createdAt: '2026-12-18T12:00:00.000Z' })]);
    assert.equal((await store.getThread(id))?.status, 'open');
  });
});

describe('events, notes, meta and users', () => {
  test('an event id is claimed once, and a rolled back transaction releases the claim', async () => {
    assert.equal(await store.claimEvent('e1', isoAgo(0)), true);
    assert.equal(await store.claimEvent('e1', isoAgo(0)), false);
    await assert.rejects(
      store.atomically(async (ops) => {
        await ops.claimEvent('e2', isoAgo(0));
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.equal(await store.claimEvent('e2', isoAgo(0)), true);
  });

  test('old event ids are pruned', async () => {
    await store.claimEvent('old', new Date(START - 40 * DAY).toISOString());
    await store.pruneEvents(new Date(START - 30 * DAY));
    assert.equal(await store.claimEvent('old', isoAgo(0)), true);
  });

  test('notes belong to a thread and keep their order', async () => {
    const [first] = await store.recordMessages([msg({ phone: BERT })]);
    const id = first?.thread.id as string;
    await store.addNote({ id: 'n-1', threadId: id, authorId: USER.id, body: 'first', now: isoAgo(2 * MINUTE) });
    await store.addNote({ id: 'n-2', threadId: id, authorId: USER.id, body: 'second', now: isoAgo(MINUTE) });
    assert.deepEqual((await store.listNotes(id)).map((n) => n.body), ['first', 'second']);
    await store.deleteNote('n-1');
    assert.deepEqual((await store.listNotes(id)).map((n) => n.id), ['n-2']);
  });

  test('meta values are replaced', async () => {
    await store.setMeta('k', 'a');
    await store.setMeta('k', 'b');
    assert.equal(await store.getMeta('k'), 'b');
    assert.equal(await store.getMeta('missing'), null);
  });

  test('user names are unique, and deactivating raises the token version', async () => {
    await assert.rejects(store.createUser({ ...USER, id: '9a000000-0000-4000-8000-000000000009' }), /duplicate username/);
    const before = (await store.getUser(USER.id))?.tokenVersion as number;
    const after = await store.updateUser(USER.id, { active: false });
    assert.equal(after?.active, false);
    assert.equal(after?.tokenVersion, before + 1);
  });

  test('unattributed events keep only the newest 500', async () => {
    for (let i = 0; i < 503; i++) await store.recordUnattributed({ eventId: `u${i}`, accountId: null, event: 'message.received', receivedAt: isoAgo(0), reason: 'x', body: '{}' });
    const kept = await store.listUnattributed(600);
    assert.equal(kept.length, 500);
    assert.equal(kept[0]?.eventId, 'u502');
  });
});

describe('the order of the list while the times of messages become exact', () => {
  const second = '2026-12-18T12:00:07';
  const phone = (index: number) => `+1${300 + index}5550100`;
  const pageThrough = async (limit: number, between?: () => Promise<void>) => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let round = 0; round < 20; round++) {
      const page = await store.listThreads({ filter: 'all', userId: USER.id, limit, ...(cursor && { cursor }) });
      seen.push(...page.threads.map((thread) => thread.phone));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
      if (round === 0) await between?.();
    }
    return seen;
  };

  test('threads whose last message falls in the same second keep their place when a read of Sent gives the exact times, and paging misses none', async () => {
    // A webhook gives the time of each message to the second. A read of GET /v3/conversations then gives the exact time and replaces it.
    const count = 30;
    await store.recordMessages(Array.from({ length: count }, (_, i) => msg({ id: `same-${i}`, phone: phone(i), createdAt: `${second}.000Z`, source: 'webhook' })));
    const before = await pageThrough(7);
    assert.equal(new Set(before).size, count);

    // The exact times are in the opposite order to the ids, so a key that kept the fractions would reorder the threads.
    const refine = async () => {
      await store.recordMessages(Array.from({ length: count }, (_, i) => msg({ id: `same-${i}`, phone: phone(i), createdAt: `${second}.${String(990 - i * 30).padStart(3, '0')}Z`, source: 'sync' })));
    };
    assert.deepEqual((await pageThrough(7, refine)).sort(), [...before].sort(), 'paging while the times change misses none and repeats none');
    assert.deepEqual(await pageThrough(7), before, 'and the order after is the order before');
    assert.equal((await store.getMessage('same-0'))?.createdAt, `${second}.990Z`, 'the exact time of the message itself is kept');
  });

  test('a later second still sorts after an earlier one, and a message in the next second moves the thread to the top', async () => {
    await store.recordMessages([msg({ id: 'o-1', phone: phone(1), createdAt: `${second}.900Z` }), msg({ id: 'o-2', phone: phone(2), createdAt: '2026-12-18T12:00:08.100Z' })]);
    assert.deepEqual(await pageThrough(10), [phone(2), phone(1)]);
    await store.recordMessages([msg({ id: 'o-3', phone: phone(1), createdAt: '2026-12-18T12:00:09.000Z' })]);
    assert.deepEqual(await pageThrough(10), [phone(1), phone(2)]);
  });

  test('a search with words and a number looks in the text, and only a search that is a number looks in the phone numbers', async () => {
    await store.recordMessages([msg({ id: 'n-1', phone: '+12125550137', body: 'Hello there' }), msg({ id: 'n-2', phone: '+12125550141', body: 'order 137 is ready' })]);
    assert.deepEqual(await phones137('order 137'), ['+12125550141']);
    assert.deepEqual((await phones137('137')).sort(), ['+12125550137', '+12125550141']);
    assert.deepEqual(await phones137('+1 212 555 0137'), ['+12125550137']);
  });

  const phones137 = async (q: string) => (await store.listThreads({ filter: 'all', userId: USER.id, limit: 10, q })).threads.map((thread) => thread.phone);
});
