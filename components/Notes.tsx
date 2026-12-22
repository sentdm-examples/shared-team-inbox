'use client';

import { type FormEvent, useId, useState } from 'react';
import { api } from '@/lib/client/api';
import { absoluteTime, relativeTime } from '@/lib/client/format';
import { useAction } from '@/lib/client/hooks';
import type { NoteView, ThreadDetail } from '@/lib/client/types';
import { ConfirmDialog } from './ConfirmDialog';
import { ErrorNote } from './Feedback';
import { useMe } from './Shell';

const MAX_NOTE = 2000;

function Lock() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

export function Notes({ detail, onUpdate, now }: { detail: ThreadDetail; onUpdate: (detail: ThreadDetail) => void; now: number }) {
  const me = useMe();
  const [body, setBody] = useState('');
  const [removing, setRemoving] = useState<NoteView | null>(null);
  const add = useAction();
  const remove = useAction();
  const fieldId = useId();

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const text = body.trim();
    if (text === '') return;
    const result = await add.run(() => api<ThreadDetail>(`/api/threads/${detail.id}/notes`, { method: 'POST', body: { body: text } }));
    if (result.ok) {
      setBody('');
      onUpdate(result.value);
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    const result = await remove.run(() => api<ThreadDetail>(`/api/threads/${detail.id}/notes/${removing.id}`, { method: 'DELETE' }));
    if (result.ok) {
      setRemoving(null);
      onUpdate(result.value);
    }
  };

  return (
    <details className="notes" data-testid="notes">
      <summary>
        <Lock />
        <span>Internal notes ({detail.notes.length})</span>
        <span className="muted">Not visible to the contact</span>
      </summary>
      <div className="notes-body">
        {detail.notes.length === 0 && <p className="muted">No notes yet. Notes are for your team only.</p>}
        <ul className="note-list">
          {detail.notes.map((note) => (
            <li key={note.id} className="note" data-testid="note">
              <p className="note-text" dir="auto">
                {note.body}
              </p>
              <p className="muted note-meta">
                <span>{note.author.displayName}</span>
                <time dateTime={note.createdAt} title={absoluteTime(note.createdAt)}>
                  {relativeTime(note.createdAt, now)}
                </time>
                {me && (me.id === note.author.id || me.role === 'admin') && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      remove.clear();
                      setRemoving(note);
                    }}
                  >
                    Delete
                  </button>
                )}
              </p>
            </li>
          ))}
        </ul>
        <form className="note-form" onSubmit={submit}>
          <label htmlFor={fieldId}>Add a note for your team</label>
          <textarea
            id={fieldId}
            data-testid="note-text"
            dir="auto"
            value={body}
            maxLength={MAX_NOTE}
            rows={2}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit();
            }}
          />
          <ErrorNote error={add.error} />
          <div>
            <button type="submit" className="btn btn-ghost btn-sm" data-testid="note-add" disabled={add.pending || body.trim() === ''}>
              Add note
            </button>
          </div>
        </form>
      </div>
      <ConfirmDialog open={removing !== null} title="Delete this note?" confirmLabel="Delete note" danger pending={remove.pending} error={remove.error} onConfirm={() => void confirmRemove()} onClose={() => setRemoving(null)}>
        <p>The note is removed for everyone. This cannot be undone.</p>
        {removing && (
          <p className="note-text" dir="auto">
            {removing.body}
          </p>
        )}
      </ConfirmDialog>
    </details>
  );
}
