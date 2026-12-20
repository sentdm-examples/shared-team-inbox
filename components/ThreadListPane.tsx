'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { api } from '@/lib/client/api';
import { relativeTime } from '@/lib/client/format';
import { CHANNEL_FILTERS, FILTERS, LIST_EMPTY } from '@/lib/client/guide';
import { notifyInboxChanged, useAction, useDebounced, useInboxChanged, useLoad, useNow, useVisibleInterval } from '@/lib/client/hooks';
import type { SyncResult, ThreadFilter, ThreadList, ThreadSummary } from '@/lib/client/types';
import { Empty, ErrorNote, Loading } from './Feedback';
import { ThreadRow } from './ThreadRow';

const LIST_POLL_MS = 8000;
const PAGE = 40;

interface More {
  path: string;
  items: ThreadSummary[];
  cursor: string | null;
  // The cursor of the first page that the first extra page was read from. A poll that brings a first page with another cursor means a thread
  // arrived or moved, and the extra pages no longer continue where the first page ends.
  from: string | null;
}

export function ThreadListPane({ selectedId }: { selectedId: string | null }) {
  const [filter, setFilter] = useState<ThreadFilter>('open');
  const [channel, setChannel] = useState('');
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), 250);
  const searchId = useId();
  const channelId = useId();
  const now = useNow();

  const params = new URLSearchParams({ filter, limit: String(PAGE) });
  if (q) params.set('q', q);
  if (channel) params.set('channel', channel);
  const base = `/api/threads?${params.toString()}`;
  const list = useLoad<ThreadList>(base);
  const { reload } = list;
  const [more, setMore] = useState<More | null>(null);
  const sync = useAction();
  const paging = useAction();

  useVisibleInterval(() => void reload(), LIST_POLL_MS);
  useInboxChanged(() => void reload());

  const refreshFromSent = async () => {
    const result = await sync.run(() => api<SyncResult>('/api/sync', { method: 'POST', body: {} }));
    if (result.ok) {
      setMore(null);
      await reload();
      notifyInboxChanged();
    }
  };

  // A new filter, search or channel starts from the first page again.
  const restart = (change: () => void) => {
    setMore(null);
    change();
  };

  const extra = more?.path === base ? more : null;
  const firstIds = new Set((list.data?.threads ?? []).map((thread) => thread.id));
  const threads = [...(list.data?.threads ?? []), ...(extra?.items.filter((thread) => !firstIds.has(thread.id)) ?? [])];
  const cursor = extra ? extra.cursor : (list.data?.nextCursor ?? null);
  const anchor = list.data?.nextCursor ?? null;

  const loadMore = async () => {
    if (!cursor) return;
    const result = await paging.run(() => api<ThreadList>(`${base}&cursor=${encodeURIComponent(cursor)}`));
    if (result.ok) setMore({ path: base, items: [...(extra?.items ?? []), ...result.value.threads], cursor: result.value.nextCursor, from: extra ? extra.from : anchor });
  };

  // The rows shown the last time the first page and the extra pages fitted together.
  const settled = useRef<ThreadSummary[]>([]);
  if (!extra || extra.from === anchor) settled.current = threads;

  // A thread that arrives, or one that moves to the top, pushes the last thread of the first page into the extra pages' territory. Reading the
  // extra pages again from the new end of the first page, until as many rows are shown as before plus the new ones, leaves no thread missing.
  useEffect(() => {
    if (!extra || !list.data || extra.from === anchor) return;
    if (anchor === null) {
      setMore(null);
      return;
    }
    let cancelled = false;
    const first = list.data.threads;
    const before = new Set(settled.current.map((thread) => thread.id));
    const target = settled.current.length + first.filter((thread) => !before.has(thread.id)).length;
    const seen = new Set(first.map((thread) => thread.id));
    const items: ThreadSummary[] = [];
    void (async () => {
      let next: string | null = anchor;
      while (next && seen.size < target) {
        const page: ThreadList = await api<ThreadList>(`${base}&cursor=${encodeURIComponent(next)}`);
        for (const thread of page.threads) {
          if (!seen.has(thread.id)) {
            seen.add(thread.id);
            items.push(thread);
          }
        }
        next = page.nextCursor;
      }
      if (!cancelled) setMore({ path: base, items, cursor: next, from: anchor });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [anchor, base, extra, list.data]);

  const lastSync = list.data?.lastSyncAt ?? null;
  const searching = q !== '' || channel !== '';

  return (
    <section className="list-pane" aria-label="Threads">
      <div className="list-head">
        <fieldset className="filters">
          <legend className="sr-only">Filter threads</legend>
          {FILTERS.map(({ name, label }) => (
            <button key={name} type="button" className="filter" data-testid={`filter-${name}`} aria-pressed={filter === name} onClick={() => restart(() => setFilter(name))}>
              {label}
              {list.data && <span className="count">{list.data.counts[name]}</span>}
            </button>
          ))}
        </fieldset>
        <div className="list-search">
          <label className="sr-only" htmlFor={searchId}>
            Search threads
          </label>
          <input id={searchId} type="search" data-testid="search" placeholder="Search" value={query} autoComplete="off" onChange={(event) => restart(() => setQuery(event.target.value))} />
          <label className="sr-only" htmlFor={channelId}>
            Channel
          </label>
          <select id={channelId} data-testid="channel-filter" value={channel} onChange={(event) => restart(() => setChannel(event.target.value))}>
            {CHANNEL_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="list-sync">
          <button type="button" className="btn btn-ghost btn-sm" data-testid="sync" disabled={sync.pending} onClick={() => void refreshFromSent()}>
            {sync.pending ? 'Reading from Sent' : 'Refresh from Sent'}
          </button>
          <span className="muted" aria-live="polite">
            {lastSync ? `Last read ${relativeTime(lastSync, now) === 'now' ? 'just now' : `${relativeTime(lastSync, now)} ago`}` : list.data ? 'Not read from Sent yet' : ''}
          </span>
        </div>
        {sync.error !== null && <ErrorNote error={sync.error} />}
      </div>

      <div className="list-scroll">
        {list.loading && <Loading label="Loading threads" />}
        {!list.loading && list.data === null && (
          <div className="stack pad-sm">
            <ErrorNote error={list.error ?? new Error('The threads could not be loaded.')} />
            <div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reload()}>
                Try again
              </button>
            </div>
          </div>
        )}
        {list.data && threads.length === 0 && (
          <div className="pad-sm">
            {searching ? (
              <Empty title="No threads match">{q ? `Nothing matches "${q}"${channel ? ' on this channel' : ''} in this view.` : 'No thread uses this channel in this view.'} Try another tab or clear the search.</Empty>
            ) : (
              <Empty title={LIST_EMPTY[filter].title}>{LIST_EMPTY[filter].next}</Empty>
            )}
          </div>
        )}
        {list.data && list.error !== null && (
          <div className="pad-sm">
            <ErrorNote error={list.error} />
          </div>
        )}
        {threads.length > 0 && (
          <ul className="thread-list">
            {threads.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} selected={thread.id === selectedId} now={now} />
            ))}
          </ul>
        )}
        {cursor && (
          <div className="pad-sm more">
            <button type="button" className="btn btn-ghost btn-sm" disabled={paging.pending} onClick={() => void loadMore()}>
              {paging.pending ? 'Loading' : 'Load more'}
            </button>
            {paging.error !== null && <ErrorNote error={paging.error} />}
          </div>
        )}
      </div>
    </section>
  );
}
