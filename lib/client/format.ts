import type { Channel, MessageStatus } from './types';

export type Tone = 'good' | 'warn' | 'bad' | 'info' | '';

export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const count = (value: number): string => value.toLocaleString('en-US');

export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const weekdayOnly = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const monthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const monthDayYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const fullDateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekdayClock = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const dayHeading = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const dayHeadingYear = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

const parse = (iso: string): number => new Date(iso).getTime();

// 'now', '12 min', '3 h', 'Mon' within a week, then the date.
export function relativeTime(iso: string, now: number): string {
  const time = parse(iso);
  if (Number.isNaN(time)) return '';
  const diff = now - time;
  if (diff < MINUTE) return 'now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h`;
  if (diff < 7 * DAY) return weekdayOnly.format(time);
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return (sameYear ? monthDay : monthDayYear).format(time);
}

export function absoluteTime(iso: string): string {
  const time = parse(iso);
  return Number.isNaN(time) ? iso : fullDateTime.format(time);
}

export function clockTime(iso: string): string {
  const time = parse(iso);
  return Number.isNaN(time) ? iso : clock.format(time);
}

// 'Tue 9:14 AM'
export function weekdayTime(iso: string): string {
  const time = parse(iso);
  return Number.isNaN(time) ? iso : weekdayClock.format(time);
}

// '21 h 4 min', '5 min', '2 h'. Under a minute reads 'under 1 min'.
export function formatDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE);
  if (minutes < 1) return 'under 1 min';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}

// A key that is equal for two times on the same local calendar day.
export function dayKey(iso: string): string {
  const time = new Date(iso);
  return `${time.getFullYear()}-${time.getMonth() + 1}-${time.getDate()}`;
}

export function dayLabel(iso: string, now: number): string {
  const time = parse(iso);
  if (Number.isNaN(time)) return iso;
  const key = dayKey(iso);
  if (key === dayKey(new Date(now).toISOString())) return 'Today';
  if (key === dayKey(new Date(now - DAY).toISOString())) return 'Yesterday';
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  return (sameYear ? dayHeading : dayHeadingYear).format(time);
}

// 'Ana Lopez' is 'AL', 'Ana' is 'A'.
export function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const first = words[0];
  if (!first) return '?';
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  return ([...first][0] ?? '').concat(last ? ([...last][0] ?? '') : '').toUpperCase();
}

export const CHANNEL_LABEL: Record<Channel, string> = {
  sms: 'SMS',
  mms: 'MMS',
  whatsapp: 'WhatsApp',
  rcs: 'RCS',
  auto: 'Auto',
};

export const channelLabel = (channel: Channel): string => CHANNEL_LABEL[channel];

export const STATUS: Record<MessageStatus, { label: string; tone: Tone }> = {
  RECEIVED: { label: 'Received', tone: '' },
  QUEUED: { label: 'Queued', tone: 'info' },
  ROUTED: { label: 'Routed', tone: 'info' },
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  SENT: { label: 'Sent', tone: 'info' },
  DELIVERED: { label: 'Delivered', tone: 'good' },
  READ: { label: 'Read', tone: 'good' },
  FAILED: { label: 'Failed', tone: 'bad' },
  BLOCKED: { label: 'Blocked', tone: 'bad' },
  FILTERED: { label: 'Filtered', tone: 'warn' },
  CANCELLED: { label: 'Cancelled', tone: 'warn' },
  SIMULATED: { label: 'Simulated, not sent', tone: 'warn' },
};

export const statusLabel = (status: MessageStatus): string => STATUS[status].label;
