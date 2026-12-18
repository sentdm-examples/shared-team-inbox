import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPostgresSchema, PostgresStore } from '../src/postgres-store';
import { TABLES } from '../src/sql-store';
import { applyMessageEvent, parseMessageEvent } from '../src/ingest';
import type { Store } from '../src/store';
import { BERT, receivedEvent, START } from './helpers';
import { POSTGRES_URL } from './store-open';

// The first three run only against a real Postgres database (TEST_DATABASE_URL). They check what SQLite cannot: that the locks hold across
// two separate connection pools, which is what several instances of the app behind one database look like.

const skip = POSTGRES_URL === '' ? 'set TEST_DATABASE_URL to run the Postgres only tests' : false;
const at = new Date(START);

async function two(): Promise<[PostgresStore, PostgresStore]> {
  const first = await PostgresStore.connect(POSTGRES_URL);
  const second = await PostgresStore.connect(POSTGRES_URL);
  await first.backend.run(`TRUNCATE ${TABLES.join(', ')}`);
  return [first, second];
}

test('the same event delivered to two instances at once is applied once', { skip }, async () => {
  const [first, second] = await two();
  try {
    const event = parseMessageEvent(receivedEvent({ id: 'pg-in-1', from: BERT, text: 'Hello' }), at);
    assert.ok(event);
    const apply = (store: Store) =>
      store.atomically(async (ops) => ((await ops.claimEvent('evt-pg', at.toISOString())) ? applyMessageEvent(ops, event) : 'duplicate'));
    const outcomes = await Promise.all([apply(first), apply(second), apply(first), apply(second)]);
    assert.deepEqual([...outcomes].sort(), ['applied', 'duplicate', 'duplicate', 'duplicate']);
    const thread = await first.getThreadByPhone(BERT);
    assert.equal(thread?.unreadCount, 1);
    assert.equal((await first.listMessages(thread?.id as string, 10)).messages.length, 1);
  } finally {
    await first.close();
    await second.close();
  }
});

test('messages for one number recorded by two instances at once leave a thread that adds up', { skip }, async () => {
  const [first, second] = await two();
  try {
    const record = (store: Store, i: number) =>
      store.recordMessages([{ id: `pg-race-${i}`, phone: BERT, direction: 'inbound', channel: i % 2 ? 'whatsapp' : 'sms', status: 'RECEIVED', statusAt: new Date(START + i).toISOString(), body: `message ${i}`, createdAt: new Date(START + i).toISOString(), source: 'webhook' }]);
    await Promise.all(Array.from({ length: 20 }, (_, i) => record(i % 2 === 0 ? first : second, i)));
    const thread = await first.getThreadByPhone(BERT);
    assert.equal((await first.listMessages(thread?.id as string, 50)).messages.length, 20);
    assert.equal(thread?.unreadCount, 20);
    assert.equal(thread?.lastMessagePreview, 'message 19');
    assert.deepEqual([...(thread?.channels ?? [])].sort(), ['sms', 'whatsapp']);
    assert.equal((await first.threadCounts('x')).all, 1);
  } finally {
    await first.close();
    await second.close();
  }
});

test('two instances taking one thread: exactly one wins', { skip }, async () => {
  const [first, second] = await two();
  try {
    const now = new Date(START).toISOString();
    for (const [i, store] of [first, second].entries()) await store.createUser({ id: `9a000000-0000-4000-8000-00000000000${i + 1}`, username: `u${i}`, displayName: `U${i}`, role: 'agent', passwordHash: 'x', now });
    const [result] = await first.recordMessages([{ id: 'pg-take', phone: BERT, direction: 'inbound', channel: 'sms', status: 'RECEIVED', statusAt: now, body: 'x', createdAt: now, source: 'webhook' }]);
    const id = result?.thread.id as string;
    const results = await Promise.all([first.setAssignee(id, null, '9a000000-0000-4000-8000-000000000001'), second.setAssignee(id, null, '9a000000-0000-4000-8000-000000000002')]);
    assert.equal(results.filter((row) => row !== null).length, 1);
  } finally {
    await first.close();
    await second.close();
  }
});

// These two need no database. They pin how the schema is created, because a session scoped advisory lock leaked behind the PgBouncer of a
// pooled Neon address on 2026-12-16 (in the sibling example) and then blocked every later start of the app, including its health check.
function recordingPool(failOn?: RegExp) {
  const queries: string[] = [];
  let released = 0;
  return {
    queries,
    released: () => released,
    pool: {
      connect: async () => ({
        query: async (sql: string) => {
          queries.push(sql.trim().replace(/\s+/g, ' ').slice(0, 60));
          if (failOn?.test(sql)) throw new Error('boom');
          return {};
        },
        release: () => {
          released += 1;
        },
      }),
    },
  };
}

test('the schema is created in one transaction under a transaction scoped lock, never a session lock', async () => {
  const recorded = recordingPool();
  await createPostgresSchema(recorded.pool);
  assert.equal(recorded.queries[0], 'BEGIN');
  assert.match(recorded.queries[1] ?? '', /^SELECT pg_advisory_xact_lock\(\$1\)$/);
  assert.equal(recorded.queries.at(-1), 'COMMIT');
  assert.ok(recorded.queries.slice(2, -1).every((sql) => /^CREATE (TABLE|INDEX) IF NOT EXISTS/.test(sql)));
  assert.ok(!recorded.queries.some((sql) => /pg_advisory_(un)?lock\(/.test(sql)));
  assert.equal(recorded.released(), 1);
});

test('a failed schema statement rolls back, releases the connection and fails the start', async () => {
  const recorded = recordingPool(/CREATE INDEX/);
  await assert.rejects(createPostgresSchema(recorded.pool), /boom/);
  assert.equal(recorded.queries.at(-1), 'ROLLBACK');
  assert.ok(!recorded.queries.includes('COMMIT'));
  assert.equal(recorded.released(), 1);
});
