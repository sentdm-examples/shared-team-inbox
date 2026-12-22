import { cleanText, type SentMessage } from './sent';
import { normalizePhone } from './phone';
import type { RecordMessage, StoreOps } from './store';
import { normalizeTime } from './time';

// Turns what Sent says into writes: a message from a read of GET /v3/conversations, and a signed webhook event. Both end in the same
// `recordMessages`, so a message that arrives both ways is one row.

export function recordFromSent(message: SentMessage, options: { newThreadReadAt?: string | null } = {}): RecordMessage {
  return {
    id: message.id,
    phone: message.phone,
    direction: message.direction,
    channel: message.channel,
    status: message.status,
    statusAt: message.createdAt,
    body: message.body,
    header: message.header,
    footer: message.footer,
    buttons: message.buttons,
    hasMedia: message.hasMedia,
    templateId: message.templateId,
    templateName: message.templateName,
    reasonCode: message.reasonCode,
    reason: message.reason,
    createdAt: message.createdAt,
    source: 'sync',
    ...(message.contactId && { contact: { contactId: message.contactId, customerId: message.customerId, region: message.region, phoneInternational: message.phoneInternational } }),
    ...('newThreadReadAt' in options && { newThreadReadAt: options.newThreadReadAt }),
  };
}

const OUTBOUND_EVENTS = [
  'message.queued',
  'message.routed',
  'message.sent',
  'message.delivered',
  'message.read',
  'message.failed',
  'message.scheduled',
  'message.cancelled',
  'message.filtered',
  'message.blocked',
];

export type MessageEvent =
  | { kind: 'received' | 'status'; accountId: string | null; event: string; record: RecordMessage; optOut: boolean }
  | { kind: 'consent'; accountId: string | null; event: string; phone: string; optedOut: boolean; at: string; contactId: string | null };

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const channelOf = (value: unknown): string => {
  const channel = typeof value === 'string' ? value.toLowerCase() : '';
  return channel === 'sms' || channel === 'mms' || channel === 'whatsapp' || channel === 'rcs' ? channel : 'auto';
};

// The message and contact events this app uses, read from a webhook body. Null for any other event and for one that cannot be placed in a
// thread. `at` is when the app received the event, used when the event carries no time of its own.
export function parseMessageEvent(body: unknown, at: Date): MessageEvent | null {
  const envelope = record(body);
  const event = text(envelope.event);
  const payload = record(envelope.payload);
  const accountId = text(payload.account_id);
  const stamp = normalizeTime(envelope.timestamp) ?? at.toISOString();

  if (envelope.field === 'contact' && (event === 'contact.opt_out' || event === 'contact.opt_in')) {
    const phone = normalizePhone(payload.from);
    if (!phone) return null;
    return { kind: 'consent', accountId, event, phone, optedOut: typeof payload.opt_out === 'boolean' ? payload.opt_out : event === 'contact.opt_out', at: stamp, contactId: text(payload.contact_id) };
  }

  if (envelope.field !== 'message' || !event) return null;
  const messageId = text(payload.message_id);
  if (!messageId) return null;

  if (event === 'message.received') {
    const phone = normalizePhone(payload.inbound_number);
    const receivedAt = normalizeTime(payload.received_at) ?? normalizeTime(payload.updated_at) ?? stamp;
    if (!phone) return null;
    return {
      kind: 'received',
      accountId,
      event,
      optOut: false,
      record: {
        id: messageId,
        phone,
        direction: 'inbound',
        channel: channelOf(payload.channel),
        status: 'RECEIVED',
        statusAt: receivedAt,
        body: cleanText(payload.text),
        hasMedia: Array.isArray(payload.media) && payload.media.length > 0,
        createdAt: receivedAt,
        source: 'webhook',
      },
    };
  }

  if (!OUTBOUND_EVENTS.includes(event)) return null;
  // On an outbound event `outbound_number` is the recipient, which is the contact.
  const phone = normalizePhone(payload.outbound_number);
  if (!phone) return null;
  const updatedAt = normalizeTime(payload.updated_at) ?? stamp;
  const status = (text(payload.message_status) ?? event.slice('message.'.length)).toUpperCase();
  const reasonCode = text(payload.reason_code);
  return {
    kind: 'status',
    accountId,
    event,
    // Sent reports an opted-out recipient as BUSINESS_004 on a filtered message.
    optOut: event === 'message.filtered' && reasonCode === 'BUSINESS_004',
    record: {
      id: messageId,
      phone,
      direction: 'outbound',
      channel: channelOf(payload.channel),
      status,
      statusAt: updatedAt,
      body: cleanText(payload.body),
      templateId: text(payload.template_id),
      templateName: text(payload.template_name),
      reasonCode,
      reason: text(payload.reason),
      createdAt: updatedAt,
      source: 'webhook',
    },
  };
}

// Applies a parsed event inside the caller's transaction.
export async function applyMessageEvent(ops: StoreOps, event: MessageEvent): Promise<'applied' | 'ignored'> {
  if (event.kind === 'consent') {
    await ops.applyOptOut({ phone: event.phone, optedOut: event.optedOut, at: event.at });
    return 'applied';
  }
  await ops.recordMessages([event.record]);
  if (event.optOut) await ops.applyOptOut({ phone: event.record.phone, optedOut: true, at: event.record.statusAt });
  return 'applied';
}
