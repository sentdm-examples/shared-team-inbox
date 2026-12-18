// Small helpers the forms and lists use. Everything here is pure or takes its browser pieces as arguments, so the tests can run it.
import type { ThreadFilter } from './types';

export interface CopyResult {
  ok: boolean;
  message: string;
}

export const COPY_OK = 'Copied to the clipboard.';
export const COPY_BLOCKED = 'Copy failed. The browser blocked the clipboard. Select the text and copy it by hand.';
export const COPY_UNAVAILABLE = 'Copying is not available in this browser or on this address. Select the text and copy it by hand.';

// `write` is the clipboard writer, or undefined when the browser has none, as on a page that is not served over https.
export async function copyText(write: ((text: string) => Promise<void>) | undefined, value: string): Promise<CopyResult> {
  if (!write) return { ok: false, message: COPY_UNAVAILABLE };
  try {
    await write(value);
    return { ok: true, message: COPY_OK };
  } catch {
    return { ok: false, message: COPY_BLOCKED };
  }
}

// Runs one task at a time. A call made while one is running does not start another and reports ran: false.
export function exclusive(): <T>(task: () => Promise<T>) => Promise<{ ran: true; value: T } | { ran: false }> {
  let busy = false;
  return async <T>(task: () => Promise<T>) => {
    if (busy) return { ran: false } as const;
    busy = true;
    try {
      return { ran: true, value: await task() } as const;
    } finally {
      busy = false;
    }
  };
}

// Moves keyboard focus to the first field the last validation marked invalid. Runs after the render that shows the errors.
export function focusFirstInvalid(form: HTMLFormElement | null): void {
  if (!form) return;
  setTimeout(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
}

// The page to open after sign in. Only a path of this app is accepted, so a crafted link cannot send a person to another site.
export function safeNext(next: string | undefined): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/inbox';
  return next;
}

// The idempotency key of one send. randomUUID needs a secure context, so a page on plain http falls back to random bytes.
export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const MIN_PASSWORD = 10;

export function passwordProblem(value: string): string | undefined {
  if (value === '') return 'Enter a password.';
  if (value.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (value.length > 200) return 'Use at most 200 characters.';
  return undefined;
}

export const FILTERS: Array<{ name: ThreadFilter; label: string }> = [
  { name: 'open', label: 'Open' },
  { name: 'mine', label: 'Mine' },
  { name: 'unassigned', label: 'Unassigned' },
  { name: 'unread', label: 'Unread' },
  { name: 'blocked', label: 'Blocked' },
  { name: 'done', label: 'Done' },
  { name: 'all', label: 'All' },
];

export const CHANNEL_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All channels' },
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'rcs', label: 'RCS' },
  { value: 'mms', label: 'MMS' },
];

// What an empty list says for each filter: what is missing, then the next step.
export const LIST_EMPTY: Record<ThreadFilter, { title: string; next: string }> = {
  open: { title: 'No open threads', next: 'New messages from contacts appear here. Use Refresh from Sent to read the latest.' },
  mine: { title: 'Nothing is assigned to you', next: 'Open the Unassigned tab and take a thread.' },
  unassigned: { title: 'Every open thread has an owner', next: 'New threads without an owner appear here.' },
  unread: { title: 'Nothing unread', next: 'You are caught up.' },
  blocked: { title: 'No blocked sends', next: 'A message that Sent could not deliver shows up here with the reason.' },
  done: { title: 'No finished threads', next: 'Use Mark done on a thread when the conversation is finished.' },
  all: { title: 'No threads yet', next: 'Use Refresh from Sent to read the conversations of your account.' },
};

export interface TemplatePart {
  text: string;
  // The variable name when this part is a placeholder, else null.
  variable: string | null;
  filled: boolean;
}

// Splits a preview with {name} placeholders into text and placeholder parts. A placeholder with a value shows the value.
export function templateParts(preview: string, values: Record<string, string>): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let from = 0;
  for (const match of preview.matchAll(/\{([^{}]+)\}/g)) {
    const index = match.index ?? 0;
    if (index > from) parts.push({ text: preview.slice(from, index), variable: null, filled: false });
    const name = match[1] ?? '';
    const value = (values[name] ?? '').trim();
    parts.push({ text: value === '' ? match[0] : value, variable: name, filled: value !== '' });
    from = index + match[0].length;
  }
  if (from < preview.length) parts.push({ text: preview.slice(from), variable: null, filled: false });
  return parts;
}

export const fillTemplate = (preview: string, values: Record<string, string>): string => templateParts(preview, values).map((part) => part.text).join('');
