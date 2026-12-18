import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { PostgresStore } from '../src/postgres-store';
import type { SqlStore } from '../src/sql-store';
import { SqliteStore } from '../src/sqlite-store';
import type { Store } from '../src/store';

export const POSTGRES_URL = process.env.TEST_DATABASE_URL ?? '';

// SQLite in memory, or, when TEST_DATABASE_URL is set, Postgres in a schema of its own. Several test apps can then run at once against one
// database without seeing each other's rows, and the schema is dropped when the store is closed.
export async function openTestStore(): Promise<{ store: Store; close(): Promise<void> }> {
  if (POSTGRES_URL) {
    const schema = `t_${randomBytes(6).toString('hex')}`;
    const admin = new pg.Client({ connectionString: POSTGRES_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(POSTGRES_URL);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const store = await PostgresStore.connect(url.toString());
    return {
      store,
      close: async () => {
        await store.close();
        await admin.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin.end();
      },
    };
  }
  const store = new SqliteStore(':memory:');
  return { store, close: () => store.close() };
}

// Reads rows the Store interface does not expose. Placeholders are `?` on both databases.
export function rawRows<T = Record<string, unknown>>(store: Store, sql: string, params: unknown[] = []): Promise<T[]> {
  return (store as SqlStore).backend.query<T>(sql, params);
}
