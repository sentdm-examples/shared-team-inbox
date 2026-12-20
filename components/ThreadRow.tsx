import Link from 'next/link';
import { absoluteTime, channelLabel, initials, relativeTime } from '@/lib/client/format';
import type { ThreadSummary } from '@/lib/client/types';
import { ChannelChip } from './Pill';
import { BlockedBadge, OptedOutBadge, WhatsAppBadge } from './ThreadBadges';

export function ThreadRow({ thread, selected, now }: { thread: ThreadSummary; selected: boolean; now: number }) {
  const unread = thread.unread > 0;
  const preview = thread.lastMessagePreview.replace(/\s+/g, ' ').trim();
  const channels = thread.channels.map((channel) => channelLabel(channel)).join(', ');
  return (
    <li>
      <Link
        href={`/inbox/${thread.id}`}
        className={`thread-row${selected ? ' selected' : ''}${unread ? ' unread' : ''}`}
        data-testid="thread-row"
        aria-current={selected ? 'page' : undefined}
        aria-label={`${thread.title}${unread ? `, ${thread.unread} unread` : ''}${thread.lastMessageAt ? `, ${relativeTime(thread.lastMessageAt, now)}` : ''}`}
      >
        <span className="row-top" aria-hidden="true">
          {unread && <span className="dot" />}
          <span className="row-title" dir="auto">
            {thread.title}
          </span>
          {thread.lastMessageAt && (
            <time className="row-time" dateTime={thread.lastMessageAt} title={absoluteTime(thread.lastMessageAt)}>
              {relativeTime(thread.lastMessageAt, now)}
            </time>
          )}
        </span>
        <span className="row-preview" aria-hidden="true" dir="auto">
          {preview === '' ? 'No text' : `${thread.lastDirection === 'outbound' ? 'You: ' : ''}${preview}`}
        </span>
        <span className="row-meta" aria-hidden="true" title={channels}>
          {thread.channels.map((channel) => (
            <ChannelChip key={channel} channel={channel} />
          ))}
          {thread.whatsapp && <WhatsAppBadge wa={thread.whatsapp} now={now} />}
          {thread.optedOut && <OptedOutBadge />}
          {thread.blocked && <BlockedBadge />}
          {thread.status === 'done' && <span className="badge">Done</span>}
          <span className="row-spacer" />
          {unread && <span className="count-badge">{thread.unread}</span>}
          {thread.assignedTo && (
            <span className="avatar" title={`Assigned to ${thread.assignedTo.displayName}`}>
              {initials(thread.assignedTo.displayName)}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
