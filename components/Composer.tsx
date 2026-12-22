'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/client/api';
import { channelLabel } from '@/lib/client/format';
import { newRequestId, templateParts } from '@/lib/client/guide';
import { useAction, useLoad } from '@/lib/client/hooks';
import type { GateMode, MessageView, TemplateList, ThreadDetail } from '@/lib/client/types';
import { ConfirmDialog } from './ConfirmDialog';
import { ErrorNote } from './Feedback';
import { useConfig } from './Shell';
import { TextField } from './TextField';

type ReplyChannel = ThreadDetail['replyChannel'];

interface ReplyResult {
  message: MessageView;
  thread: ThreadDetail;
}

type Outcome = { kind: 'sent'; value: ReplyResult } | { kind: 'takeover' } | { kind: 'template' };

export function Composer({ detail, onSent }: { detail: ThreadDetail; onSent: (detail: ThreadDetail) => void }) {
  const config = useConfig();
  const maxChars = config?.maxReplyChars ?? 1600;
  const [channel, setChannel] = useState<ReplyChannel>(detail.replyChannel);
  const [text, setText] = useState('');
  const [forceTemplate, setForceTemplate] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  // One key for one compose. The server answers a repeated key with the first result, so a double click cannot send twice.
  const requestId = useRef(newRequestId());
  const action = useAction();
  const ids = { channel: useId(), text: useId(), counter: useId(), template: useId() };

  const templates = useLoad<TemplateList>(channel === 'auto' ? '/api/templates' : `/api/templates?channel=${channel}`);

  const gate = detail.gates.find((entry) => entry.channel === channel) ?? null;
  const mode: GateMode = detail.optedOut || !gate ? 'unavailable' : gate.mode;
  const templateMode = mode === 'template_only' || (mode === 'free_form' && forceTemplate);
  const options = detail.gates.length > 0 ? detail.gates.map((entry) => entry.channel) : [detail.replyChannel];

  const template = templates.data?.templates.find((entry) => entry.id === templateId) ?? null;
  const preview = template ? (template.previews[channel] ?? Object.values(template.previews)[0] ?? '') : '';
  const filled = template?.variables.every((name) => (values[name] ?? '').trim() !== '') === true;
  const over = text.length > maxChars;
  const canSend = mode !== 'unavailable' && !action.pending && (templateMode ? filled : text.trim() !== '' && !over);

  const submit = async (takeOver = false) => {
    const path = templateMode ? 'reply-template' : 'reply';
    const body = templateMode
      ? { templateId, parameters: Object.fromEntries((template?.variables ?? []).map((name) => [name, (values[name] ?? '').trim()])), channel, requestId: requestId.current }
      : { text, channel, requestId: requestId.current };
    const attempt = await action.run<Outcome>(async () => {
      try {
        return { kind: 'sent', value: await api<ReplyResult>(`/api/threads/${detail.id}/${path}`, { method: 'POST', body: { ...body, ...(takeOver && { takeOver: true }) } }) };
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && error.code === 'assigned_to_other') return { kind: 'takeover' };
        if (error instanceof ApiError && error.status === 409 && error.code === 'template_required') return { kind: 'template' };
        throw error;
      }
    });
    if (!attempt.ok) return;
    const outcome = attempt.value;
    if (outcome.kind === 'takeover') {
      setAsking(true);
    } else if (outcome.kind === 'template') {
      setForceTemplate(true);
      setNote('This channel needs a template right now. Choose one below.');
    } else {
      requestId.current = newRequestId();
      setText('');
      setValues({});
      setAsking(false);
      setNote(outcome.value.message.status === 'SIMULATED' ? 'Saved as a simulated reply. Nothing was delivered.' : `Sent on ${channelLabel(outcome.value.message.channel)}.`);
      onSent(outcome.value.thread);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSend) void submit();
  };

  const changeChannel = (value: ReplyChannel) => {
    setChannel(value);
    setForceTemplate(false);
    setTemplateId('');
    setValues({});
    setNote('');
  };

  const owner = detail.assignedTo?.displayName ?? 'Someone';

  return (
    <form className="composer" onSubmit={onSubmit} aria-busy={action.pending}>
      {config?.sandbox && <p className="sandbox-note">Sandbox mode: nothing is delivered. Replies are saved here and marked as simulated.</p>}
      <div className="composer-top">
        <div className="field inline">
          <label htmlFor={ids.channel}>Reply on</label>
          <select id={ids.channel} data-testid="channel-select" value={channel} disabled={detail.gates.length === 0 || action.pending} onChange={(event) => changeChannel(event.target.value as ReplyChannel)}>
            {options.map((entry) => (
              <option key={entry} value={entry}>
                {channelLabel(entry)}
              </option>
            ))}
          </select>
        </div>
        {mode === 'free_form' && (
          <button type="button" className="btn btn-ghost btn-sm" data-testid="template-toggle" aria-pressed={forceTemplate} onClick={() => setForceTemplate((value) => !value)}>
            {forceTemplate ? 'Write free text instead' : 'Reply with a template instead'}
          </button>
        )}
      </div>

      {detail.optedOut ? (
        <p className="gate-note bad">Replies are off because this contact opted out.</p>
      ) : (
        <p className={`gate-note${mode === 'unavailable' ? ' bad' : ''}`}>{gate ? gate.detail : 'This channel cannot be used for this contact right now.'}</p>
      )}

      {templateMode ? (
        <div className="template-form">
          <div className="field">
            <label htmlFor={ids.template}>Template</label>
            <select
              id={ids.template}
              data-testid="template-select"
              value={templateId}
              disabled={templates.data === null}
              onChange={(event) => {
                setTemplateId(event.target.value);
                setValues({});
              }}
            >
              <option value="">{templates.data === null ? 'Loading templates' : 'Choose a template'}</option>
              {(templates.data?.templates ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
            {templates.data?.templates.length === 0 && <small>No approved template exists for this channel. Create and submit one in the Sent dashboard.</small>}
          </div>
          <ErrorNote error={templates.error} />
          {template?.variables.map((name) => (
            <TextField key={name} label={name} value={values[name] ?? ''} onChange={(value) => setValues((prev) => ({ ...prev, [name]: value }))} />
          ))}
          {template && (
            <div className="preview" data-testid="template-preview">
              <span className="eyebrow">Preview</span>
              <p className="template-text">
                {templateParts(preview, values).map((part, index) =>
                  part.variable === null ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts repeat and the list never reorders
                    <span key={index}>{part.text}</span>
                  ) : part.filled ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts repeat and the list never reorders
                    <span key={index} className="var-filled">
                      {part.text}
                    </span>
                  ) : (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts repeat and the list never reorders
                    <mark key={index} className="var">
                      {part.text}
                    </mark>
                  ),
                )}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="field">
          <label className="sr-only" htmlFor={ids.text}>
            Reply text
          </label>
          <textarea
            id={ids.text}
            data-testid="reply-text"
            dir="auto"
            value={text}
            rows={3}
            disabled={mode === 'unavailable'}
            placeholder={mode === 'unavailable' ? 'Replies are not available' : 'Write a reply'}
            aria-describedby={ids.counter}
            aria-invalid={over ? true : undefined}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                if (canSend) void submit();
              }
            }}
          />
        </div>
      )}

      <ErrorNote error={action.error} />
      {note !== '' && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
      <div className="composer-foot">
        {templateMode ? (
          <span className="muted">The template text is sent with your values filled in.</span>
        ) : (
          <span id={ids.counter} className={`counter${over ? ' over' : ''}`}>
            {text.length} / {maxChars}
            <span className="sr-only"> characters. Ctrl or Cmd plus Enter sends.</span>
          </span>
        )}
        <button type="submit" className="btn btn-primary" data-testid="reply-send" disabled={!canSend}>
          {action.pending ? 'Sending' : templateMode ? 'Send template' : 'Send'}
        </button>
      </div>

      <ConfirmDialog open={asking} title="Take this thread?" confirmLabel="Take it and send" pending={action.pending} error={action.error} onConfirm={() => void submit(true)} onClose={() => setAsking(false)}>
        <p>{owner} is working on this thread. Take it and send?</p>
      </ConfirmDialog>
    </form>
  );
}
