'use client';

import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { api } from '@/lib/client/api';
import { useAction } from '@/lib/client/hooks';
import type { ThreadDetail } from '@/lib/client/types';
import { ErrorNote } from './Feedback';
import { Pill } from './Pill';

export function ThreadHeader({ detail, onUpdate }: { detail: ThreadDetail; onUpdate: (detail: ThreadDetail) => void }) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState('');
  const action = useAction();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = label.trim();
    const result = await action.run(() => api<ThreadDetail>(`/api/threads/${detail.id}`, { method: 'PATCH', body: { label: trimmed === '' ? null : trimmed } }));
    if (result.ok) {
      onUpdate(result.value);
      setEditing(false);
    }
  };

  const edit = () => {
    action.clear();
    setLabel(detail.label ?? '');
    setEditing(true);
  };

  return (
    <header className="thread-head">
      {editing ? (
        <form className="label-form" onSubmit={save}>
          <label className="sr-only" htmlFor={inputId}>
            Label for this contact
          </label>
          <input id={inputId} ref={input} value={label} maxLength={80} placeholder="Name or label, empty to remove" onChange={(event) => setLabel(event.target.value)} />
          <button type="submit" className="btn btn-primary btn-sm" disabled={action.pending}>
            Save
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="title-row">
          <h1 className="thread-title" dir="auto">
            {detail.title}
          </h1>
          <button type="button" className="btn btn-ghost btn-sm" onClick={edit}>
            {detail.label ? 'Edit label' : 'Add label'}
          </button>
        </div>
      )}
      <p className="thread-sub">
        <span className="mono">{detail.phoneDisplay}</span>
        {detail.region && <span>{detail.region}</span>}
        <Pill text={detail.status === 'done' ? 'Done' : 'Open'} tone={detail.status === 'done' ? '' : 'info'} />
      </p>
      <ErrorNote error={action.error} />
    </header>
  );
}
