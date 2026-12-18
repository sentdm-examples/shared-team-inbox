'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/client/api';
import { notifyInboxChanged, useAction, useLoad, useNow, useVisibleInterval } from '@/lib/client/hooks';
import type { MessageView, ThreadDetail } from '@/lib/client/types';
import { Composer } from './Composer';
import { Empty, ErrorNote, Loading } from './Feedback';
import { MessageList } from './MessageList';
import { Notes } from './Notes';
import { StatusBanners } from './StatusBanners';
import { ThreadActions } from './ThreadActions';
import { ThreadHeader } from './ThreadHeader';

const THREAD_POLL_MS = 5000;

interface Older {
  items: MessageView[];
  hasOlder: boolean;
}

// The key makes a new thread start with its own scroll, draft and older messages.
export function ThreadPane({ id }: { id: string }) {
  return <ThreadView key={id} id={id} />;
}

function ThreadView({ id }: { id: string }) {
  const { data, error, loading, reload, setData } = useLoad<ThreadDetail>(`/api/threads/${id}`);
  const [older, setOlder] = useState<Older | null>(null);
  const loadingOlder = useAction();
  const now = useNow(15_000);
  const seenUnread = useRef(0);
  const reading = useRef(false);
  const unread = data?.unread ?? 0;

  useVisibleInterval(() => void reload(), THREAD_POLL_MS);

  // Opening a thread, or a new message arriving while it is open and visible, marks it read. Mark unread sets seenUnread, so it is not undone at once.
  useEffect(() => {
    if (unread <= seenUnread.current || reading.current || document.visibilityState !== 'visible') return;
    reading.current = true;
    api(`/api/threads/${id}/read`, { method: 'POST' })
      .then(() => {
        seenUnread.current = 0;
        notifyInboxChanged();
        return reload();
      })
      .catch(() => undefined)
      .finally(() => {
        reading.current = false;
      });
  }, [unread, id, reload]);

  const update = (detail: ThreadDetail) => {
    setData(detail);
    notifyInboxChanged();
  };

  if (loading) {
    return (
      <div className="pane-empty">
        <Loading label="Loading thread" />
      </div>
    );
  }
  if (!data) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <div className="pane-empty stack">
        {missing ? (
          <Empty title="This thread does not exist" href="/inbox" linkText="Back to the inbox">
            It may have been removed, or the link is wrong.
          </Empty>
        ) : (
          <>
            <ErrorNote error={error} />
            <div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reload()}>
                Try again
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  const byId = new Map<string, MessageView>();
  for (const message of older?.items ?? []) byId.set(message.id, message);
  for (const message of data.messages) byId.set(message.id, message);
  const messages = [...byId.values()];
  const hasOlder = older ? older.hasOlder : data.hasOlder;

  const loadOlder = async () => {
    const oldest = messages[0];
    if (!oldest) return;
    const result = await loadingOlder.run(() => api<ThreadDetail>(`/api/threads/${id}?before=${encodeURIComponent(oldest.id)}`));
    if (result.ok) setOlder((prev) => ({ items: [...result.value.messages, ...(prev?.items ?? [])], hasOlder: result.value.hasOlder }));
  };

  return (
    <div className="thread">
      <div className="thread-top">
        <Link className="back" href="/inbox">
          <span aria-hidden="true">&larr; </span>Back to the list
        </Link>
        <ThreadHeader detail={data} onUpdate={update} />
        <ThreadActions
          detail={data}
          onUpdate={update}
          onReload={() => void reload()}
          onMarkedUnread={(count) => {
            seenUnread.current = count;
            void reload();
            notifyInboxChanged();
          }}
        />
        <Notes detail={data} onUpdate={update} now={now} />
      </div>
      {error !== null && (
        <div className="thread-error">
          <ErrorNote error={error} />
        </div>
      )}
      <MessageList messages={messages} hasOlder={hasOlder} loadingOlder={loadingOlder.pending} olderError={loadingOlder.error} onLoadOlder={() => void loadOlder()} now={now} />
      <div className="composer-zone">
        <StatusBanners detail={data} onUpdate={update} now={now} />
        <Composer key={data.id} detail={data} onSent={update} />
      </div>
    </div>
  );
}
