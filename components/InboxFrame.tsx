'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';
import { ThreadListPane } from './ThreadListPane';

// Two panes on a wide screen. On a phone the list shows alone at /inbox and the thread alone at /inbox/[id].
export function InboxFrame({ children }: { children: ReactNode }) {
  const selected = useSelectedLayoutSegment();
  return (
    <div className={`inbox ${selected ? 'has-thread' : 'no-thread'}`}>
      <ThreadListPane selectedId={selected} />
      <section className="thread-pane" aria-label="Thread">
        {children}
      </section>
    </div>
  );
}
