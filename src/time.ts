// Every timestamp the store holds is one fixed form, 2026-12-18T10:00:00.000Z, so that comparing the text compares the time.
export function normalizeTime(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

export const HOUR_MS = 60 * 60_000;
export const DAY_MS = 24 * HOUR_MS;
