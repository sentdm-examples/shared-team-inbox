import type SentDm from '@sentdm/sentdm';
import type { Message as SdkMessage } from '@sentdm/sentdm/resources/messages';
import type { Template as SdkTemplate } from '@sentdm/sentdm/resources/templates';
import type { Config } from './config';
import { normalizePhone } from './phone';
import { normalizeTime } from './time';

// The only file that imports the Sent SDK. Everything else talks to the `Sent` interface below, so tests can hand the app a fake and the
// offline mock can stand in for the API by changing SENT_BASE_URL.
//
// With a sender profile configured (SENT_PROFILE_ID) every request carries its id as x-profile-id. With SENT_SANDBOX=true a send is
// validated by Sent and nothing is sent. Reads are always real reads.

export type SendChannel = 'sms' | 'whatsapp' | 'rcs' | 'auto';

export interface SentMessage {
  id: string;
  customerId: string | null;
  contactId: string | null;
  phone: string;
  phoneInternational: string | null;
  region: string | null;
  direction: 'inbound' | 'outbound';
  // sms, mms, whatsapp, rcs, or auto for the pseudo channel Sent reports before a channel was picked.
  channel: string;
  status: string;
  body: string;
  header: string | null;
  footer: string | null;
  buttons: string[];
  hasMedia: boolean;
  templateId: string | null;
  templateName: string | null;
  reasonCode: string | null;
  reason: string | null;
  createdAt: string;
}

export interface MessagePage {
  messages: SentMessage[];
  hasMore: boolean;
  // Messages the page held that this app could not use, for example a number that is not E.164.
  skipped: number;
}

export interface SentContact {
  id: string;
  optOut: boolean;
  region: string | null;
  phoneInternational: string | null;
}

export interface SentTemplate {
  id: string;
  name: string;
  category: string | null;
  channels: string[];
  variables: string[];
  // The text per channel, with {name} where a variable goes.
  previews: Record<string, string>;
}

export interface SentWebhook {
  id: string;
  url: string;
  active: boolean;
  eventTypes: string[];
  inheritable: boolean;
  failures: number;
}

export interface SendResult {
  messageId: string;
  // True in sandbox mode: Sent validated the request and nothing was sent.
  simulated: boolean;
}

export interface SendText {
  to: string;
  text: string;
  channel: SendChannel;
  idempotencyKey: string;
}

export interface SendTemplate {
  to: string;
  templateId: string;
  parameters: Record<string, string>;
  channel: SendChannel;
  idempotencyKey: string;
}

export interface Sent {
  // The account behind the key, and how many sender profiles it has. A sender profile owns its own numbers and records their messages inside the profile.
  me(): Promise<{ id: string; name: string | null; profiles: number }>;
  // One page of GET /v3/conversations: every message of the account, newest first.
  listMessages(page: number, pageSize: number): Promise<MessagePage>;
  // One page of GET /v3/conversations/{id}: the messages of one contact.
  listConversation(conversationId: string, page: number, pageSize: number): Promise<MessagePage>;
  getContact(contactId: string): Promise<SentContact>;
  listTemplates(): Promise<SentTemplate[]>;
  listWebhooks(): Promise<SentWebhook[]>;
  sendText(input: SendText): Promise<SendResult>;
  sendTemplate(input: SendTemplate): Promise<SendResult>;
}

// Text that came from a contact is stored and shown as text. Only characters that are never visible or that reorder what is shown are
// removed: control characters except tab and line breaks, zero width characters and the bidirectional overrides. Line breaks become \n.
export function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let out = '';
  for (const char of value.replace(/\r\n?/g, '\n')) {
    const code = char.codePointAt(0) ?? 0;
    const hidden = (code < 0x20 && code !== 9 && code !== 10) || code === 0x7f || (code >= 0x200b && code <= 0x200f) || (code >= 0x2028 && code <= 0x202e) || code === 0x2060 || code === 0xfeff;
    if (!hidden) out += char;
  }
  return out;
}

const channelOf = (value: unknown): string => {
  const channel = typeof value === 'string' ? value.toLowerCase() : '';
  return channel === 'sms' || channel === 'mms' || channel === 'whatsapp' || channel === 'rcs' ? channel : 'auto';
};

// A message from GET /v3/conversations as this app stores it. Null when it cannot be placed in a thread.
export function normalizeMessage(raw: SdkMessage): SentMessage | null {
  const phone = normalizePhone(raw.phone);
  const createdAt = normalizeTime(raw.created_at);
  if (!raw.id || !phone || !createdAt) return null;
  const body = raw.message_body;
  const direction = (raw.direction ?? '').toUpperCase() === 'INBOUND' ? 'inbound' : 'outbound';
  const buttons = (body?.buttons ?? []).map((button) => cleanText(button.text || button.value)).filter((label) => label !== '');
  return {
    id: raw.id,
    customerId: raw.customer_id ?? null,
    contactId: raw.contact_id ?? null,
    phone,
    phoneInternational: raw.phone_international ?? null,
    region: raw.region_code ?? null,
    direction,
    channel: channelOf(raw.channel),
    status: (raw.status ?? (direction === 'inbound' ? 'RECEIVED' : 'QUEUED')).toUpperCase(),
    body: cleanText(body?.content),
    header: cleanText(body?.header) || null,
    footer: cleanText(body?.footer) || null,
    buttons,
    hasMedia: (body?.media?.length ?? 0) > 0 || Boolean(body?.headerMedia),
    templateId: raw.template_id ?? null,
    templateName: raw.template_name ?? null,
    reasonCode: raw.reason_code ?? null,
    reason: raw.reason ?? null,
    createdAt,
  };
}

// The text of a template for one channel, with {name} in place of each {{n:variable}}.
export function templatePreviews(template: SdkTemplate): Record<string, string> {
  const previews: Record<string, string> = {};
  const body = template.definition?.body;
  if (!body) return previews;
  for (const [channel, content] of Object.entries(body)) {
    if (!content || typeof content !== 'object' || !('template' in content) || typeof content.template !== 'string') continue;
    const names = new Map<number, string>();
    for (const variable of content.variables ?? []) if (typeof variable.id === 'number' && variable.name) names.set(variable.id, variable.name);
    previews[channel] = content.template.replace(/\{\{\s*(\d+)\s*(?::[^}]*)?\}\}/g, (_match: string, id: string) => `{${names.get(Number(id)) ?? `variable ${id}`}}`);
  }
  return previews;
}

export function createSent(config: Pick<Config, 'sandbox' | 'profileId'>, client: SentDm): Sent {
  const profile = config.profileId ? { 'x-profile-id': config.profileId } : {};

  const page = (raw: SdkMessage[], hasMore: boolean | undefined): MessagePage => {
    const messages = raw.map(normalizeMessage).filter((message): message is SentMessage => message !== null);
    return { messages, hasMore: hasMore === true, skipped: raw.length - messages.length };
  };

  async function send(to: string, channel: SendChannel, key: string, content: { text: string } | { template: { id: string; parameters: Record<string, string> } }): Promise<SendResult> {
    const response = await client.messages.send({
      to: [to],
      channel: [channel === 'auto' ? 'sent' : channel],
      ...content,
      sandbox: config.sandbox,
      'Idempotency-Key': key,
      ...profile,
    });
    const messageId = response.data?.recipients?.[0]?.message_id;
    return { messageId: messageId ?? `sandbox-${key}`, simulated: config.sandbox };
  }

  return {
    async me() {
      const response = await client.me.retrieve(profile);
      return { id: response.data?.id ?? '', name: response.data?.name ?? null, profiles: response.data?.profiles?.length ?? 0 };
    },
    async listMessages(pageNumber, pageSize) {
      const result = await client.conversations.list({ page: pageNumber, page_size: pageSize, ...profile });
      return page(result.data.messages ?? [], result.data.pagination?.has_more);
    },
    async listConversation(conversationId, pageNumber, pageSize) {
      const result = await client.conversations.listMessages(conversationId, { page: pageNumber, page_size: pageSize, ...profile });
      return page(result.data.messages ?? [], result.data.pagination?.has_more);
    },
    async getContact(contactId) {
      const response = await client.contacts.retrieve(contactId, profile);
      const contact = response.data;
      return { id: contact?.id ?? contactId, optOut: contact?.opt_out === true, region: contact?.region_code ?? null, phoneInternational: contact?.format_international ?? null };
    },
    async listTemplates() {
      const found: SentTemplate[] = [];
      for (let number = 1; number <= 5; number++) {
        const result = await client.templates.list({ page: number, page_size: 100, status: 'APPROVED', ...profile });
        for (const template of result.data.templates ?? []) {
          if (!template.id || !template.name || (template.status ?? '').toUpperCase() !== 'APPROVED') continue;
          found.push({
            id: template.id,
            name: template.name,
            category: template.category ?? null,
            channels: (template.channels ?? []).map((channel) => channel.toLowerCase()),
            variables: template.variables ?? [],
            previews: templatePreviews(template),
          });
        }
        if (result.data.pagination?.has_more !== true) break;
      }
      return found;
    },
    async listWebhooks() {
      const result = await client.webhooks.list(profile);
      return (result.data.webhooks ?? []).map((hook) => ({
        id: hook.id ?? '',
        url: hook.endpoint_url ?? '',
        active: hook.is_active === true,
        eventTypes: hook.event_types ?? [],
        inheritable: hook.is_inheritable === true,
        failures: hook.consecutive_failures ?? 0,
      }));
    },
    sendText: (input) => send(input.to, input.channel, input.idempotencyKey, { text: input.text }),
    sendTemplate: (input) => send(input.to, input.channel, input.idempotencyKey, { template: { id: input.templateId, parameters: input.parameters } }),
  };
}
