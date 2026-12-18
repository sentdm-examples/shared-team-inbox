'use client';

import { useId } from 'react';
import { api, ApiError } from '@/lib/client/api';
import { useAction, useLoad } from '@/lib/client/hooks';
import type { TeamList, ThreadDetail, ThreadSummary } from '@/lib/client/types';
import { ErrorNote } from './Feedback';
import { useMe } from './Shell';

interface Props {
  detail: ThreadDetail;
  onUpdate: (detail: ThreadDetail) => void;
  onMarkedUnread: (unread: number) => void;
  onReload: () => void;
}

export function ThreadActions({ detail, onUpdate, onMarkedUnread, onReload }: Props) {
  const me = useMe();
  const team = useLoad<TeamList>('/api/team');
  const action = useAction();
  const selectId = useId();
  const isAdmin = me?.role === 'admin';
  const mine = me !== null && detail.assignedTo?.id === me.id;
  const base = `/api/threads/${detail.id}`;

  const post = async (path: string, body: unknown = {}) => {
    const result = await action.run(() => api<ThreadDetail>(`${base}${path}`, { method: 'POST', body }));
    if (result.ok) onUpdate(result.value);
    return result.ok;
  };

  const assign = async (assignTo: string | null) => {
    const sent = await post('/assign', { assignTo, expectedAssignee: detail.assignedTo?.id ?? null });
    if (!sent) onReload();
  };

  const markUnread = async () => {
    const result = await action.run(() => api<ThreadSummary>(`${base}/unread`, { method: 'POST', body: {} }));
    if (result.ok) onMarkedUnread(result.value.unread);
  };

  const refresh = () => post('/refresh');

  const assignable = (team.data?.users ?? []).filter((user) => user.active);
  const conflict = action.error instanceof ApiError && action.error.code === 'assignee_changed';

  return (
    <div className="actions-bar">
      <div className="actions">
        {me && !mine && (isAdmin || !detail.assignedTo) && (
          <button type="button" className="btn btn-primary btn-sm" data-testid="take" disabled={action.pending} onClick={() => void assign(me.id)}>
            Take
          </button>
        )}
        {detail.assignedTo && (mine || isAdmin) && (
          <button type="button" className="btn btn-ghost btn-sm" data-testid="release" disabled={action.pending} onClick={() => void assign(null)}>
            Release
          </button>
        )}
        {(isAdmin || mine) && (
          <span className="assign-select">
            <label htmlFor={selectId}>Assign to</label>
            <select
              id={selectId}
              data-testid="assign-select"
              value={detail.assignedTo?.id ?? ''}
              disabled={action.pending || team.data === null}
              onChange={(event) => void assign(event.target.value === '' ? null : event.target.value)}
            >
              <option value="">Unassigned</option>
              {assignable.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.displayName}
                </option>
              ))}
            </select>
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" data-testid="status-toggle" disabled={action.pending} onClick={() => void post('/status', { status: detail.status === 'done' ? 'open' : 'done' })}>
          {detail.status === 'done' ? 'Reopen' : 'Mark done'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="mark-unread" disabled={action.pending} onClick={() => void markUnread()}>
          Mark unread
        </button>
        <button type="button" className="btn btn-ghost btn-sm" data-testid="refresh-thread" disabled={action.pending} onClick={() => void refresh()}>
          Refresh this thread
        </button>
      </div>
      {action.error !== null && (
        <div className="actions-error">
          <ErrorNote error={action.error} />
          {conflict && <p className="muted">Someone else changed the assignment. The latest state is shown now.</p>}
        </div>
      )}
    </div>
  );
}
