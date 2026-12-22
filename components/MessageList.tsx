'use client';

import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';
import { absoluteTime, clockTime, dayKey, dayLabel } from '@/lib/client/format';
import type { MessageView } from '@/lib/client/types';
import { Empty, ErrorNote } from './Feedback';
import { ChannelChip, StatusPill } from './Pill';

const NO_TEXT = 'No text in this message (it may be a photo, a file or a reaction).';
const PROBLEM = new Set(['FAILED', 'BLOCKED', 'FILTERED']);

function Message({ message }: { message: MessageView }) {
  const outbound = message.direction === 'outbound';
  const problem = PROBLEM.has(message.status);
  const hasReason = message.reasonCode !== null || message.reason !== null;
  return (
    <article className={`msg ${outbound ? 'out' : 'in'}${problem ? ' problem' : ''}`} aria-label={outbound ? 'Message from your team' : 'Message from the contact'} data-testid="message" data-direction={message.direction} data-status={message.status}>
      <div className="bubble">
        {message.templateName && <p className="msg-template">Template: {message.templateName}</p>}
        {message.header && (
          <p className="msg-header" dir="auto">
            {message.header}
          </p>
        )}
        {message.body === '' ? <p className="msg-body none" dir="auto">{outbound ? 'No text was recorded for this message.' : NO_TEXT}</p> : <p className="msg-body" dir="auto">{message.body}</p>}
        {message.footer && (
          <p className="msg-footer" dir="auto">
            {message.footer}
          </p>
        )}
        {message.buttons.length > 0 && (
          <ul className="msg-buttons" aria-label="Buttons">
            {message.buttons.map((button) => (
              <li key={button}>{button}</li>
            ))}
          </ul>
        )}
        {message.hasMedia && <p className="msg-media">Media attached</p>}
      </div>
      <div className="msg-meta">
        <ChannelChip channel={message.channel} />
        <time dateTime={message.createdAt} title={absoluteTime(message.createdAt)}>
          {clockTime(message.createdAt)}
        </time>
        {outbound && <StatusPill status={message.status} />}
        {outbound && message.sentBy && <span>by {message.sentBy.displayName}</span>}
      </div>
      {hasReason && (
        <p className="msg-why">
          {message.reasonCode && <code className="code-chip">{message.reasonCode}</code>}
          {message.reason && <span>{message.reason}</span>}
        </p>
      )}
    </article>
  );
}

interface Props {
  messages: MessageView[];
  hasOlder: boolean;
  loadingOlder: boolean;
  olderError: unknown;
  onLoadOlder: () => void;
  now: number;
}

export function MessageList({ messages, hasOlder, loadingOlder, olderError, onLoadOlder, now }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const metrics = useRef({ height: 0, top: 0 });
  const firstId = useRef<string | null>(null);

  // Opening a thread and a new message while you are at the bottom scroll down. Older messages added above keep what you were reading in place.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const head = messages[0]?.id ?? null;
    const prepended = firstId.current !== null && head !== firstId.current;
    if (prepended) element.scrollTop = element.scrollHeight - metrics.current.height + metrics.current.top;
    else if (stick.current) element.scrollTop = element.scrollHeight;
    firstId.current = head;
    metrics.current = { height: element.scrollHeight, top: element.scrollTop };
  }, [messages]);

  // A banner or the composer growing shrinks this box. Someone reading the newest message keeps it in view.
  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stick.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    metrics.current = { height: element.scrollHeight, top: element.scrollTop };
  };

  let lastDay = '';
  return (
    <div
      className="messages"
      ref={scroller}
      onScroll={onScroll}
      role="log"
      aria-label="Messages"
      aria-live="polite"
      aria-relevant="additions"
      // A region that scrolls has to be reachable with the keyboard, or a person who cannot use a pointer cannot read the older messages.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: axe rule scrollable-region-focusable, WCAG 2.1.1
      tabIndex={0}
    >
      {hasOlder && (
        <div className="older">
          <button type="button" className="btn btn-ghost btn-sm" disabled={loadingOlder} onClick={onLoadOlder}>
            {loadingOlder ? 'Loading' : 'Load older'}
          </button>
          {olderError !== null && <ErrorNote error={olderError} />}
        </div>
      )}
      {messages.length === 0 && <Empty title="No messages yet">Messages in this thread appear here. Use Refresh this thread to read from Sent.</Empty>}
      {messages.map((message) => {
        const key = dayKey(message.createdAt);
        const heading = key === lastDay ? null : dayLabel(message.createdAt, now);
        lastDay = key;
        return (
          <Fragment key={message.id}>
            {heading && (
              <p className="day-sep">
                <span>{heading}</span>
              </p>
            )}
            <Message message={message} />
          </Fragment>
        );
      })}
    </div>
  );
}
