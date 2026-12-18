import { type Config, SYNC_PAGE_SIZE } from './config';
import { errorMessage } from './errors';
import { recordFromSent } from './ingest';
import type { Sent } from './sent';
import type { Store } from './store';
import type { SyncResult } from '../lib/client/types';

// Reads GET /v3/conversations into the store. That endpoint lists every message of the account, newest first, one page of at most 100 at
// a time. A read stops when a page held nothing new, when Sent has no more pages, or at SYNC_MAX_PAGES. The first read of an empty
// store marks what it imports as read, so a new install does not open with every thread unread.

const LAST_SYNC = 'last_sync_at';
const LAST_ATTEMPT = 'last_sync_attempt_at';
const LAST_ERROR = 'last_sync_error';
const IMPORTED = 'imported';

export interface Syncer {
  // Reads now. Concurrent calls share one read.
  run(options?: { maxPages?: number }): Promise<SyncResult>;
  // Starts a read when the last attempt is older than SYNC_INTERVAL_SECONDS. Waits for it only when the store has never been read.
  ensureFresh(): Promise<void>;
  lastSyncAt(): Promise<string | null>;
  lastError(): Promise<string | null>;
}

export function createSyncer(deps: { store: Store; sent: Sent; config: Pick<Config, 'syncIntervalSeconds' | 'syncMaxPages'>; now: () => number }): Syncer {
  const { store, sent, config, now } = deps;
  let inflight: Promise<SyncResult> | null = null;

  async function read(maxPages: number): Promise<SyncResult> {
    const startedAt = new Date(now()).toISOString();
    await store.setMeta(LAST_ATTEMPT, startedAt);
    const firstImport = (await store.getMeta(IMPORTED)) === null;
    let fetched = 0;
    let added = 0;
    let updated = 0;
    let pages = 0;
    try {
      for (let number = 1; number <= maxPages; number++) {
        const page = await sent.listMessages(number, SYNC_PAGE_SIZE);
        pages = number;
        fetched += page.messages.length;
        const results = await store.recordMessages(page.messages.map((message) => recordFromSent(message, firstImport ? { newThreadReadAt: startedAt } : {})));
        added += results.filter((result) => result.created).length;
        updated += results.filter((result) => !result.created && result.changed).length;
        // Messages are newest first, so a page with nothing new means everything older is stored already.
        if (!page.hasMore || (!firstImport && results.every((result) => !result.changed))) break;
      }
    } catch (err) {
      await store.setMeta(LAST_ERROR, errorMessage(err));
      throw err;
    }
    const at = new Date(now()).toISOString();
    await store.setMeta(IMPORTED, at);
    await store.setMeta(LAST_SYNC, at);
    await store.setMeta(LAST_ERROR, '');
    return { fetched, added, updated, pages, at };
  }

  const run: Syncer['run'] = (options = {}) => {
    inflight ??= read(Math.min(options.maxPages ?? config.syncMaxPages, config.syncMaxPages)).finally(() => {
      inflight = null;
    });
    return inflight;
  };

  return {
    run,
    async ensureFresh() {
      const attempt = await store.getMeta(LAST_ATTEMPT);
      const stale = attempt === null || Date.parse(attempt) + config.syncIntervalSeconds * 1000 <= now();
      if (!stale && !inflight) return;
      const started = run();
      // A read that fails while nobody waits for it is recorded by `read` and must not surface as an unhandled rejection.
      started.catch(() => undefined);
      if ((await store.getMeta(LAST_SYNC)) === null) await started;
    },
    lastSyncAt: () => store.getMeta(LAST_SYNC),
    async lastError() {
      return (await store.getMeta(LAST_ERROR)) || null;
    },
  };
}
