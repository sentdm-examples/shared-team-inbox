'use client';

import { api } from '@/lib/client/api';
import { absoluteTime, formatDuration, statusLabel, weekdayTime } from '@/lib/client/format';
import { useAction } from '@/lib/client/hooks';
import type { ThreadDetail } from '@/lib/client/types';
import { ErrorNote } from './Feedback';
import { windowOpen } from './ThreadBadges';

const BLOCKED_TITLE = {
  BLOCKED: 'Sent blocked the last message',
  FAILED: 'The last message failed',
  FILTERED: 'Sent filtered the last message',
} as const;

interface Props {
  detail: ThreadDetail;
  onUpdate: (detail: ThreadDetail) => void;
  now: number;
}

export function StatusBanners({ detail, onUpdate, now }: Props) {
  const dismiss = useAction();
  const wa = detail.whatsapp;
  const blocked = detail.blocked;

  const handled = async () => {
    const result = await dismiss.run(() => api<ThreadDetail>(`/api/threads/${detail.id}/dismiss-blocked`, { method: 'POST', body: {} }));
    if (result.ok) onUpdate(result.value);
  };

  return (
    <div className="banners">
      <p className="assign-line">{detail.assignedTo ? `Assigned to ${detail.assignedTo.displayName}` : 'Unassigned'}</p>
      {wa &&
        (windowOpen(wa, now) ? (
          <div className="banner good" data-testid="window-banner">
            <p>
              <strong>WhatsApp window open, closes in {formatDuration(new Date(wa.closesAt).getTime() - now)}</strong>
            </p>
            <p className="muted" title={absoluteTime(wa.closesAt)}>
              Closes {weekdayTime(wa.closesAt)}. Free text can be sent on WhatsApp until then.
            </p>
          </div>
        ) : (
          <div className="banner warn" data-testid="window-banner">
            <p>
              <strong>WhatsApp window closed since {weekdayTime(wa.closesAt)}, only a template can be sent on WhatsApp</strong>
            </p>
          </div>
        ))}
      {blocked && (
        <div className="banner bad" data-testid="blocked-banner" role="alert">
          <p>
            <strong>{BLOCKED_TITLE[blocked.status]}</strong> <span className="muted">({statusLabel(blocked.status)}, {absoluteTime(blocked.at)})</span>
            {blocked.code && <code className="code-chip">{blocked.code}</code>}
          </p>
          {blocked.reason && <p>{blocked.reason}</p>}
          {blocked.help && <p className="help">{blocked.help}</p>}
          <div>
            <button type="button" className="btn btn-ghost btn-sm" disabled={dismiss.pending} onClick={() => void handled()}>
              Mark handled
            </button>
          </div>
          <ErrorNote error={dismiss.error} />
        </div>
      )}
      {detail.optedOut && (
        <div className="banner bad" data-testid="optout-banner">
          <p>
            <strong>This contact opted out. Sent will not deliver messages on any channel.</strong>
          </p>
        </div>
      )}
    </div>
  );
}
