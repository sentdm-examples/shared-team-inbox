import SentDm from '@sentdm/sentdm';
import type { ApiErrorBody } from '../lib/client/types';

export interface Explained {
  status: number;
  message: string;
  code?: string;
  requestId?: string;
  fix?: string;
}

interface ErrorBody {
  error?: { code?: string; message?: string; details?: Record<string, string[]> };
  meta?: { request_id?: string };
}

// What to do about the reason codes this app meets on a message that Sent did not send. The codes are in Sent's error catalog and in the
// `reason_code` field of a message and of the message.blocked, message.failed and message.filtered webhooks.
const REASON_HELP: Record<string, string> = {
  WHATSAPP_TEMPLATE_REQUIRED: "WhatsApp only allows free text within 24 hours of the contact's last WhatsApp message. Send an approved template, or wait until the contact writes again.",
  CONVERSATION_TEMPLATE_REQUIRED: 'The contact has not replied and no approved template went out in the last 7 days. Send an approved template to open the conversation.',
  BUSINESS_004: 'The contact opted out or is on a suppression list. Sent will not deliver to them until they send START.',
  BUSINESS_003: 'The Sent account balance is too low to send. Add funds in the Sent dashboard.',
  BUSINESS_020: 'The account has reached its onboarding message limit. Complete the next onboarding step in the Sent dashboard.',
  BUSINESS_029: 'A sender number named in the send is not an active sender on the account.',
  BUSINESS_032: 'Sending is paused because the account has no payment method. Add one in the Sent dashboard.',
  DELIVERY_001: 'An internal routing or processing error stopped the message before it reached a carrier, or the network could not accept its content. Try again, or send a template.',
  DELIVERY_003: 'No route is set up for this destination on this channel. Check the sender numbers in the Sent dashboard.',
};

export const reasonHelp = (code: string | null | undefined): string | null => (code && REASON_HELP[code]) || null;

const CODE_FIXES: Record<string, string> = {
  AUTH_005: 'The organization is not onboarded. Finish KYC and add a payment method in the Sent dashboard, then try again.',
  VALIDATION_001: 'Sent rejected the request. The message above says which field.',
};

export function explainSentError(err: unknown): Explained | undefined {
  if (!(err instanceof SentDm.APIError)) return undefined;
  const body = (err.error ?? {}) as ErrorBody;
  const code = body.error?.code;
  const requestId = body.meta?.request_id;
  const details = Object.entries(body.error?.details ?? {}).flatMap(([field, list]) => (Array.isArray(list) ? list.map((item) => `${field}: ${item}`) : []));
  const reason = [body.error?.message, ...details].filter((part): part is string => typeof part === 'string' && part.trim() !== '').join('. ');
  const base = { code, requestId, fix: (code && CODE_FIXES[code]) || reasonHelp(code) || undefined };

  if (err instanceof SentDm.APIConnectionError) return { status: 503, message: 'Could not reach Sent. Check the network connection and try again.' };
  if (err instanceof SentDm.AuthenticationError) return { ...base, status: 502, message: 'Sent rejected the API key. Check SENT_DM_API_KEY.' };
  if (err instanceof SentDm.PermissionDeniedError) return { ...base, status: 502, message: `Sent refused the request${reason ? `: ${reason}` : ''}` };
  if (err instanceof SentDm.NotFoundError) return { ...base, status: 502, message: 'Sent could not find that contact, template or conversation.' };
  if (err instanceof SentDm.RateLimitError) return { ...base, status: 429, message: 'Sent is rate limiting requests. Try again in a moment.' };
  if (err instanceof SentDm.BadRequestError || err instanceof SentDm.UnprocessableEntityError) return { ...base, status: 400, message: `Sent rejected the request${reason ? `: ${reason}` : ''}` };
  return { ...base, status: 502, message: `Sent returned an error${reason ? `: ${reason}` : ` (${err.status})`}` };
}

// An error that carries the HTTP answer. Handlers throw it, `createApi` turns it into an ApiErrorBody.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: { code?: string; fix?: string; extra?: Record<string, unknown> } = {},
  ) {
    super(message);
  }

  body(): ApiErrorBody & Record<string, unknown> {
    const { code, fix, extra } = this.details;
    return { error: this.message, ...(code && { code }), ...(fix && { fix }), ...extra };
  }
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
