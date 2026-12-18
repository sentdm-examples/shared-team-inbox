import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

const E164 = /^\+[1-9]\d{6,14}$/;

export const isE164 = (value: unknown): value is string => typeof value === 'string' && E164.test(value);

// The number in E.164 form, or null when the text is not a phone number. Sent writes numbers this way in its events and its lists.
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const compact = value.trim().replace(/[\s().-]/g, '');
  return E164.test(compact) ? compact : null;
}

// The ISO 3166-1 alpha-2 country of a number. Shared prefixes such as +1 are told apart by area code.
export function regionOf(phone: string): string | null {
  return parsePhoneNumberFromString(phone)?.country ?? null;
}

// The number as people write it, for example +1 212 555 0100. Falls back to the E.164 text.
export function displayPhone(phone: string): string {
  return parsePhoneNumberFromString(phone)?.formatInternational() ?? phone;
}
