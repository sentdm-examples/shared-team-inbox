import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { signPayload } from '../src/signature';
import { demoSeed } from './demo-data';

// A local stand in for the Sent API, for development only. It is not Sent: nothing is delivered to a phone, the answers are
// sample data and the state lives in memory until the process stops. It serves what this app calls, with the v3 envelopes
// and message shapes read from a live account, and it posts signed webhooks to MOCK_WEBHOOK_URL.
//
//   GET  /v3/me                       the organization the key belongs to
//   GET  /v3/conversations            a flat list of messages, newest first (page, page_size)
//   GET  /v3/conversations/:id        the messages of one contact, the id is a uuid v5 of "customer_id:contact_id"
//   GET  /v3/contacts, /v3/contacts/:id
//   GET  /v3/templates
//   GET  /v3/webhooks
//   POST /v3/messages                 202, then QUEUED, SENT and DELIVERED events, or a FILTERED, FAILED or BLOCKED outcome
//
// Control routes for tests and for trying the app (not part of Sent):
//   POST /__mock/inbound              a message from a contact, with its signed webhook (deliver false, duplicate true, at, channel)
//   POST /__mock/status               set the status of a message and post its event, in any order
//   POST /__mock/contact              {phone, optOut} sets the opt out of a contact, as a change in the Sent dashboard would, and posts nothing
//   POST /__mock/faults               {webhookStatus, times} fails the next webhook deliveries. {api, status, times, delayMs, retryAfterSeconds, phone}
//                                     answers an error from, or delays, the next requests to /v3/<api>. {clear: true} removes every fault.
//   POST /__mock/outcomes             {phone, status, reasonCode, reason, times} makes the next sends to that number end BLOCKED, FAILED or FILTERED
//   POST /__mock/webhook-config       what GET /v3/webhooks reports: present, active, eventTypes, failures
//   POST /__mock/clock                move the clock of the mock
//   GET  /__mock/state, /__mock/requests, /__mock/health
//
// The conversation rules of Sent are enforced on free-form sends (see decide below). Where it differs from Sent on purpose:
// webhooks are posted once and never retried, a send to an unknown number creates the contact, and prices are not modelled.

export const MOCK_API_KEY = 'mock-api-key-for-the-offline-demo';
export const MOCK_ACCOUNT_ID = '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10';
export const MOCK_ORG_NAME = 'Maple Street Dental';
export const MOCK_SMS_NUMBER = '+12125550100';
export const MOCK_WHATSAPP_NUMBER = '+12125550101';
const CONVERSATION_NAMESPACE = '9f4e6a2c-0b1d-4c3e-8a5f-2d7e6c1b0a99';
const FREE_TEXT_TEMPLATE = 'FREE_TEXT_SYS_TEMPLATE';
const FREE_TEXT_TEMPLATE_ID = '5c0e9a7d-31b4-4f62-8d1a-7e2b9c4f6a03';
const DEFAULT_PORT = 4010;
const DEFAULT_WEBHOOK_URL = 'http://127.0.0.1:3000/webhooks/sent';
const HOST = '127.0.0.1';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OPT_OUT_KEYWORDS = new Set(['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END']);
const OPT_IN_KEYWORDS = new Set(['START', 'UNSTOP', 'SUBSCRIBE']);
const STATUSES = new Set(['QUEUED', 'ROUTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SCHEDULED', 'CANCELLED', 'FILTERED', 'BLOCKED']);
const CHANNELS = new Set(['sms', 'mms', 'whatsapp', 'rcs', 'auto']);
const E164 = /^\+[1-9]\d{6,14}$/;

export interface SeedContact {
  phone: string;
  optOut?: boolean;
  availableChannels?: string;
}

export interface SeedMessage {
  phone: string;
  direction: 'INBOUND' | 'OUTBOUND';
  channel: 'sms' | 'mms' | 'whatsapp' | 'rcs' | 'auto';
  text: string;
  status: string;
  // Epoch milliseconds.
  at: number;
  templateName?: string;
  reasonCode?: string;
  reason?: string;
}

export interface SeedTemplate {
  name: string;
  category: string;
  language?: string;
  status: string;
  channels: string[];
  // Variables are written as {{name}}; the mock numbers them in the order of `variables`.
  body: string;
  variables: { name: string; sample: string }[];
}

export interface MockSeed {
  contacts: SeedContact[];
  messages: SeedMessage[];
  templates: SeedTemplate[];
}

export interface MockOptions {
  // 0 picks any free port.
  port: number;
  webhookUrl?: string;
  webhookSecret: string;
  // Another x-api-key gets 401.
  apiKey?: string;
  accountId?: string;
  now?: () => number;
  seed?: MockSeed | 'demo' | 'empty';
  // From QUEUED to the SENT and DELIVERED events of an accepted send.
  deliveryDelayMs?: number;
}

export interface MockMessage {
  id: string;
  customer_id: string;
  contact_id: string;
  phone: string;
  phone_international: string;
  region_code: string;
  parent_message_id: null;
  template_id: string | null;
  template_name: string | null;
  template_category: string | null;
  channel: string;
  message_body: { header: null; content: string; footer: null; buttons: null; subject: null; media: null; headerMedia: null };
  status: string;
  direction: 'INBOUND' | 'OUTBOUND';
  created_at: string;
  price: number | null;
  active_contact_price: number;
  events: null;
  reason_code?: string;
  reason?: string;
}

export interface MockContact {
  id: string;
  customer_id: string;
  phone_number: string;
  format_e164: string;
  format_international: string;
  format_national: string;
  format_rfc: string;
  country_code: string;
  region_code: string;
  available_channels: string;
  default_channel: string;
  opt_out: boolean;
  is_inherited: false;
  created_at: string;
  updated_at: string;
}

export interface MockTemplate {
  id: string;
  customer_id: string;
  name: string;
  slug: string;
  category: string;
  language: string;
  status: string;
  channels: string[];
  variables: string[];
  created_at: string;
  updated_at: string;
  is_published: boolean;
  definition: {
    body: Record<string, { type: 'text'; template: string; variables: { id: number; name: string; type: 'variable'; props: { variableType: 'text'; sample: string } }[] }>;
    definitionVersion: '1.0';
  };
}

export interface MockDelivery {
  eventId: string;
  event: string;
  // What the app answered, the fault status for a delivery that was not made, 0 when the app could not be reached.
  status: number;
  body: Record<string, unknown>;
  attempt: number;
  faulted: boolean;
}

export interface MockRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  profileId: string | null;
  idempotencyKey: string | null;
  body: unknown;
  // True when a fault answered this request instead of the mock's own handler.
  faulted?: boolean;
}

export interface MockState {
  messages: MockMessage[];
  contacts: MockContact[];
  templates: MockTemplate[];
  deliveries: MockDelivery[];
  requests: MockRequest[];
}

export interface MockSent {
  server: Server;
  url: string;
  port: number;
  accountId: string;
  close(): Promise<void>;
  state: MockState;
}

// Version 5 uuid (SHA-1 of the namespace bytes and the name), the derivation the Sent docs give for conversation ids.
function uuidV5(name: string, namespace: string): string {
  const bytes = createHash('sha1')
    .update(Buffer.from(namespace.replace(/-/g, ''), 'hex'))
    .update(name, 'utf8')
    .digest()
    .subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const conversationIdFor = (customerId: string, contactId: string): string => uuidV5(`${customerId}:${contactId}`.toLowerCase(), CONVERSATION_NAMESPACE);

const meta = () => ({ request_id: `req_${randomBytes(5).toString('hex')}`, timestamp: new Date().toISOString(), version: 'v3' });
const envelope = (data: unknown) => ({ success: true, data, error: null, meta: meta() });

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
const ok = (data: unknown, status = 200): Reply => ({ status, body: envelope(data) });
const failure = (status: number, code: string, message: string, details?: Record<string, string[]>): Reply => ({
  status,
  body: { success: false, status, error: { code, message, ...(details && { details }), doc_url: 'https://docs.sent.dm/reference/api/error-catalog' }, meta: meta() },
});
const control = (body: unknown, status = 200): Reply => ({ status, body });

// Faults of the Sent API itself, for tests of what a person sees when Sent is slow, busy or down. The codes are from the error catalog.
const API_FAULT_FAMILIES = ['messages', 'conversations', 'contacts', 'templates', 'webhooks', 'me'];
const FAULT_CODES: Record<number, string> = { 401: 'AUTH_002', 403: 'AUTH_004', 404: 'RESOURCE_001', 429: 'BUSINESS_002', 500: 'INTERNAL_001', 502: 'INTERNAL_001', 503: 'INTERNAL_001', 504: 'INTERNAL_001' };
const FAULT_MESSAGES: Record<number, string> = { 401: 'Invalid or missing API key', 403: 'Insufficient permissions for this operation', 404: 'Not found', 429: 'Rate limit exceeded' };

interface ApiFault {
  family: string;
  method: string;
  // The status to answer with, or null to only delay.
  status: number | null;
  times: number;
  delayMs: number;
  retryAfterSeconds: number | null;
  phone: string | null;
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const rec = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

// Seven digits after the country code or more, "+1 NXX" numbers get the US formats, others keep the E.164 form.
function formatsOf(phone: string) {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  if (us) {
    return {
      international: `+1 ${us[1]}-${us[2]}-${us[3]}`,
      national: `(${us[1]}) ${us[2]}-${us[3]}`,
      rfc: `tel:+1-${us[1]}-${us[2]}-${us[3]}`,
      country: '1',
      region: 'US',
    };
  }
  return { international: phone, national: phone, rfc: `tel:${phone}`, country: phone.slice(1, 3), region: 'ZZ' };
}

const microIso = (ms: number) => `${new Date(ms).toISOString().slice(0, 23)}000+00:00`;
const secondsIso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const keywordOf = (text: string) => text.trim().toUpperCase();
export const isOptOutKeyword = (text: string) => OPT_OUT_KEYWORDS.has(keywordOf(text));

export function createMock(options: Partial<MockOptions> & { webhookSecret: string }): MockSent {
  const apiKey = options.apiKey ?? MOCK_API_KEY;
  const accountId = options.accountId ?? MOCK_ACCOUNT_ID;
  const deliveryDelayMs = options.deliveryDelayMs ?? 150;
  let clockOffset = 0;
  const clock = () => (options.now ? options.now() : Date.now() + clockOffset);
  const at = (message: MockMessage) => Date.parse(message.created_at);

  const state: MockState = { messages: [], contacts: [], templates: [], deliveries: [], requests: [] };
  const idempotent = new Map<string, Reply>();
  const timers = new Set<NodeJS.Timeout>();
  const faults = { status: 503, times: 0 };
  const apiFaults: ApiFault[] = [];
  // Outcomes that override what the conversation rules would decide for the next sends to one number.
  const outcomes: { phone: string; status: string; reasonCode: string | null; reason: string | null; times: number }[] = [];
  // What GET /v3/webhooks reports for the webhook of this mock.
  const hook = { present: true, active: true, eventTypes: ['message', 'contact'], failures: 0 };
  let chain: Promise<void> = Promise.resolve();

  const stamp = (ms: number) => microIso(ms);

  function upsertContact(phone: string, channelHint?: string, createdAt = clock()): MockContact {
    const found = state.contacts.find((c) => c.phone_number === phone);
    if (found) {
      if (channelHint === 'rcs' && !found.available_channels.split(',').includes('rcs')) found.available_channels += ',rcs';
      return found;
    }
    const f = formatsOf(phone);
    const contact: MockContact = {
      id: uuidV5(phone, CONVERSATION_NAMESPACE),
      customer_id: accountId,
      phone_number: phone,
      format_e164: phone,
      format_international: f.international,
      format_national: f.national,
      format_rfc: f.rfc,
      country_code: f.country,
      region_code: f.region,
      available_channels: channelHint === 'rcs' ? 'sms,whatsapp,rcs' : 'sms,whatsapp',
      default_channel: 'sms',
      opt_out: false,
      is_inherited: false,
      created_at: stamp(createdAt),
      updated_at: stamp(createdAt),
    };
    state.contacts.push(contact);
    return contact;
  }

  function addTemplate(seed: SeedTemplate): MockTemplate {
    const created = stamp(clock() - 30 * DAY);
    const numbered = seed.variables.reduce((text, variable, index) => text.split(`{{${variable.name}}}`).join(`{{${index}:variable}}`), seed.body);
    const body: MockTemplate['definition']['body'] = {};
    for (const channel of seed.channels) {
      if (channel === 'sms' || channel === 'whatsapp' || channel === 'rcs') {
        body[channel] = {
          type: 'text',
          template: numbered,
          variables: seed.variables.map((v, id) => ({ id, name: v.name, type: 'variable' as const, props: { variableType: 'text' as const, sample: v.sample } })),
        };
      }
    }
    const template: MockTemplate = {
      id: uuidV5(`template:${seed.name}`, CONVERSATION_NAMESPACE),
      customer_id: accountId,
      name: seed.name,
      slug: seed.name.replace(/_/g, '-'),
      category: seed.category,
      language: seed.language ?? 'en_US',
      status: seed.status,
      channels: seed.channels,
      variables: seed.variables.map((v) => v.name),
      created_at: created,
      updated_at: created,
      is_published: seed.status === 'APPROVED',
      definition: { body, definitionVersion: '1.0' },
    };
    state.templates.push(template);
    return template;
  }

  function newMessage(contact: MockContact, fields: { direction: 'INBOUND' | 'OUTBOUND'; channel: string; text: string; status: string; at: number; template?: MockTemplate | null; freeForm?: boolean; reasonCode?: string; reason?: string; id?: string }): MockMessage {
    const outboundFree = fields.direction === 'OUTBOUND' && !fields.template;
    const message: MockMessage = {
      id: fields.id ?? randomUUID(),
      customer_id: accountId,
      contact_id: contact.id,
      phone: contact.phone_number,
      phone_international: contact.phone_number,
      region_code: contact.region_code,
      parent_message_id: null,
      template_id: fields.template ? fields.template.id : outboundFree ? FREE_TEXT_TEMPLATE_ID : null,
      template_name: fields.template ? fields.template.name : outboundFree ? FREE_TEXT_TEMPLATE : null,
      template_category: fields.template ? fields.template.category : outboundFree ? 'UTILITY' : null,
      channel: fields.channel,
      message_body: { header: null, content: fields.text, footer: null, buttons: null, subject: null, media: null, headerMedia: null },
      status: fields.status,
      direction: fields.direction,
      created_at: stamp(fields.at),
      price: null,
      active_contact_price: 0,
      events: null,
      ...(fields.reasonCode && { reason_code: fields.reasonCode }),
      ...(fields.reason && { reason: fields.reason }),
    };
    state.messages.push(message);
    return message;
  }

  function loadSeed(seed: MockSeed) {
    for (const c of seed.contacts) {
      const contact = upsertContact(c.phone);
      if (c.availableChannels) contact.available_channels = c.availableChannels;
      contact.opt_out = c.optOut ?? false;
    }
    for (const t of seed.templates) addTemplate(t);
    seed.messages.forEach((m, index) => {
      const contact = upsertContact(m.phone, m.channel, m.at);
      const template = m.templateName ? (state.templates.find((t) => t.name === m.templateName) ?? null) : null;
      newMessage(contact, { direction: m.direction, channel: m.channel, text: m.text, status: m.status, at: m.at, template, reasonCode: m.reasonCode, reason: m.reason, id: uuidV5(`seed:${m.phone}:${index}`, CONVERSATION_NAMESPACE) });
    });
  }

  const seed = options.seed === 'demo' ? demoSeed(clock()) : options.seed && options.seed !== 'empty' ? options.seed : null;
  if (seed) loadSeed(seed);

  // Webhooks. Deliveries go out one at a time in the order they were made, and are not retried.
  async function deliver(eventId: string, event: string, body: Record<string, unknown>) {
    if (!options.webhookUrl) return;
    const attempt = state.deliveries.filter((d) => d.eventId === eventId).length + 1;
    if (faults.times > 0) {
      faults.times -= 1;
      state.deliveries.push({ eventId, event, status: faults.status, body, attempt, faulted: true });
      return;
    }
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(clock() / 1000));
    let status = 0;
    try {
      const res = await fetch(options.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'webhook-id': eventId, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(raw, eventId, timestamp, options.webhookSecret) },
        body: raw,
        signal: AbortSignal.timeout(5000),
      });
      status = res.status;
      await res.arrayBuffer();
    } catch {
      status = 0;
    }
    state.deliveries.push({ eventId, event, status, body, attempt, faulted: false });
  }

  function emit(field: 'message' | 'contact', event: string, payload: Record<string, unknown>, eventId: string = randomUUID(), times = 1): string {
    const body = { field, event, timestamp: secondsIso(clock()), payload };
    for (let i = 0; i < times; i += 1) chain = chain.then(() => deliver(eventId, event, body));
    return eventId;
  }

  function emitStatus(message: MockMessage): string {
    const payload = {
      updated_at: secondsIso(clock()),
      account_id: accountId,
      message_id: message.id,
      template_id: message.template_id,
      ...(message.template_name && { template_name: message.template_name }),
      outbound_number: message.phone,
      message_status: message.status,
      channel: message.channel,
      body: message.message_body.content,
      ...(message.reason_code && { reason_code: message.reason_code }),
      ...(message.reason && { reason: message.reason }),
    };
    return emit('message', `message.${message.status.toLowerCase()}`, payload);
  }

  function emitReceived(message: MockMessage, contact: MockContact, times: number, eventId: string): void {
    emit('message', 'message.received', {
      message_id: message.id,
      updated_at: secondsIso(clock()),
      account_id: accountId,
      inbound_number: contact.phone_number,
      outbound_number: MOCK_SMS_NUMBER,
      text: message.message_body.content,
      channel: message.channel,
      received_at: secondsIso(at(message)),
    }, eventId, times);
  }

  // Conversation rules for a free-form message, from the Sent docs.
  function decide(contact: MockContact, pinned: string, now: number): { status: string; channel: string; reasonCode?: string; reason?: string } {
    if (contact.opt_out) {
      return { status: 'FILTERED', channel: pinned, reasonCode: 'BUSINESS_004', reason: 'The recipient has opted out of messages' };
    }
    const mine = state.messages.filter((m) => m.contact_id === contact.id);
    const replies = mine.filter((m) => m.direction === 'INBOUND' && !isOptOutKeyword(m.message_body.content));
    const windowOpen = replies.some((m) => m.channel === 'whatsapp' && now - at(m) <= DAY);
    if (pinned === 'whatsapp') {
      if (windowOpen) return { status: 'QUEUED', channel: 'whatsapp' };
      return { status: 'FAILED', channel: 'whatsapp', reasonCode: 'WHATSAPP_TEMPLATE_REQUIRED', reason: 'Only a template message can be sent outside the 24-hour customer service window' };
    }
    const templateRecently = mine.some(
      (m) => m.direction === 'OUTBOUND' && m.template_name !== null && m.template_name !== FREE_TEXT_TEMPLATE && !['FAILED', 'BLOCKED', 'FILTERED'].includes(m.status) && now - at(m) <= 7 * DAY,
    );
    if (replies.length === 0 && !templateRecently) {
      return {
        status: 'BLOCKED',
        channel: 'auto',
        reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED',
        reason: 'No open conversation with this contact. Send an approved template to start one before sending free-form content.',
      };
    }
    if (pinned !== 'auto') return { status: 'QUEUED', channel: pinned };
    if (windowOpen) return { status: 'QUEUED', channel: 'whatsapp' };
    return { status: 'QUEUED', channel: contact.available_channels.split(',').includes('rcs') ? 'rcs' : 'sms' };
  }

  function advance(message: MockMessage, from: string, to: string) {
    if (message.status !== from) return;
    message.status = to;
    emitStatus(message);
  }

  function place(contact: MockContact, requested: string, source: { text: string } | { template: MockTemplate; params: Record<string, string> }): MockMessage {
    const now = clock();
    const pinned = requested === 'sent' ? 'auto' : requested;
    let outcome: { status: string; channel: string; reasonCode?: string; reason?: string };
    let text: string;
    let template: MockTemplate | null = null;
    if ('template' in source) {
      template = source.template;
      const channel = pinned === 'auto' ? (contact.available_channels.split(',').includes('whatsapp') && template.channels.includes('whatsapp') ? 'whatsapp' : 'sms') : pinned;
      outcome = contact.opt_out ? decide(contact, pinned, now) : { status: 'QUEUED', channel };
      text = renderTemplate(template, outcome.channel === 'auto' ? channel : outcome.channel, source.params);
    } else {
      text = source.text;
      outcome = decide(contact, pinned, now);
    }
    const forcedAt = outcomes.findIndex((entry) => entry.phone === contact.phone_number);
    const forced = outcomes[forcedAt];
    if (forced) {
      forced.times -= 1;
      if (forced.times <= 0) outcomes.splice(forcedAt, 1);
      outcome = { status: forced.status, channel: outcome.channel, ...(forced.reasonCode && { reasonCode: forced.reasonCode }), ...(forced.reason && { reason: forced.reason }) };
    }
    const message = newMessage(contact, { direction: 'OUTBOUND', channel: outcome.channel, text, status: outcome.status, at: now, template, reasonCode: outcome.reasonCode, reason: outcome.reason });
    emitStatus(message);
    if (outcome.status === 'QUEUED') {
      const timer = setTimeout(() => {
        timers.delete(timer);
        advance(message, 'QUEUED', 'SENT');
        advance(message, 'SENT', 'DELIVERED');
      }, deliveryDelayMs);
      timer.unref();
      timers.add(timer);
    }
    return message;
  }

  function renderTemplate(template: MockTemplate, channel: string, params: Record<string, string>): string {
    const entry = template.definition.body[channel] ?? Object.values(template.definition.body)[0];
    if (!entry) return '';
    return entry.template.replace(/\{\{(\d+):variable\}\}/g, (_all, id: string) => {
      const variable = entry.variables.find((v) => v.id === Number(id));
      return (variable && params[variable.name]) ?? '';
    });
  }

  function paginate<T>(items: T[], query: URLSearchParams): { error: Reply } | { page: T[]; pagination: Record<string, unknown> } {
    const pageRaw = query.get('page') ?? '1';
    const sizeRaw = query.get('page_size') ?? '20';
    const page = /^\d+$/.test(pageRaw) ? Number(pageRaw) : 0;
    const size = /^\d+$/.test(sizeRaw) ? Number(sizeRaw) : 0;
    const details: Record<string, string[]> = {};
    if (page < 1) details.page = ['page must be 1 or more'];
    if (size < 1 || size > 100) details.page_size = ['page_size must be between 1 and 100'];
    if (Object.keys(details).length > 0) return { error: failure(400, 'VALIDATION_001', 'Validation failed', details) };
    const totalPages = Math.ceil(items.length / size);
    return {
      page: items.slice((page - 1) * size, page * size),
      pagination: { page, page_size: size, total_count: items.length, total_pages: totalPages, has_more: page < totalPages, cursors: null },
    };
  }

  const newestFirst = (list: MockMessage[]) =>
    list
      .map((message, index) => ({ message, index }))
      .sort((a, b) => at(b.message) - at(a.message) || b.index - a.index)
      .map((entry) => entry.message);

  function messagesReply(list: MockMessage[], query: URLSearchParams): Reply {
    const result = paginate(newestFirst(list), query);
    if ('error' in result) return result.error;
    return ok({ messages: result.page, pagination: result.pagination });
  }

  function send(body: Record<string, unknown>): Reply {
    const hasText = body.text !== undefined && body.text !== null;
    const hasTemplate = body.template !== undefined && body.template !== null;
    if (hasText === hasTemplate) return failure(400, 'VALIDATION_001', 'Validation failed', { template: ["Provide exactly one of 'template' or 'text'"] });
    const recipients = Array.isArray(body.to) ? [...new Set(body.to)] : [];
    if (recipients.length === 0 || recipients.some((to) => typeof to !== 'string' || !E164.test(to))) {
      return failure(400, 'VALIDATION_001', 'Validation failed', { to: ['Provide at least one recipient in E.164 format'] });
    }
    const phones = recipients as string[];
    const rawChannels = body.channel === undefined || body.channel === null ? ['sent'] : Array.isArray(body.channel) ? body.channel : [body.channel];
    if (rawChannels.length === 0 || rawChannels.some((c) => typeof c !== 'string' || (c !== 'sent' && !CHANNELS.has(c)))) {
      return failure(400, 'VALIDATION_001', 'Validation failed', { channel: ['channel must list sent, auto, sms, mms, whatsapp or rcs'] });
    }
    const channels = [...new Set(rawChannels as string[])];

    let source: { text: string } | { template: MockTemplate; params: Record<string, string> };
    if (hasText) {
      const text = typeof body.text === 'string' ? body.text : '';
      if (text.trim() === '') return failure(400, 'VALIDATION_001', 'Validation failed', { text: ['text must be a non empty string'] });
      source = { text };
    } else {
      const input = rec(body.template);
      const id = str(input.id);
      const name = str(input.name);
      if (!id && !name) return failure(400, 'VALIDATION_001', 'Validation failed', { template: ["Provide the template 'id' or 'name'"] });
      const template = state.templates.find((t) => (id ? t.id === id : t.name === name));
      if (!template) return failure(400, 'VALIDATION_001', 'Validation failed', { template: ['Template not found'] });
      if (template.status !== 'APPROVED') return failure(400, 'BUSINESS_005', `Template '${template.name}' is not approved for sending`);
      const supplied = rec(input.parameters);
      const params: Record<string, string> = {};
      const missing: string[] = [];
      for (const variable of template.variables) {
        const value = supplied[variable];
        if (typeof value === 'string' || typeof value === 'number') params[variable] = String(value);
        else missing.push(`Missing value for variable '${variable}'`);
      }
      if (missing.length > 0) return failure(400, 'VALIDATION_001', 'Validation failed', { parameters: missing });
      const unavailable = channels.filter((c) => c !== 'sent' && c !== 'auto' && !template.channels.includes(c));
      if (unavailable.length > 0) return failure(400, 'VALIDATION_001', 'Validation failed', { channel: unavailable.map((c) => `Template '${template.name}' is not available on ${c}`) });
      source = { template, params };
    }

    const sandbox = body.sandbox === true;
    const templateOf = 'template' in source ? source.template : null;
    const out: { message_id: string; to: string; channel: string; body: string }[] = [];
    for (const phone of phones) {
      const contact = sandbox ? null : upsertContact(phone);
      for (const channel of channels) {
        if (sandbox) {
          const text = 'template' in source ? renderTemplate(source.template, channel === 'sent' || channel === 'auto' ? (source.template.channels.includes('sms') ? 'sms' : (source.template.channels[0] ?? 'sms')) : channel, source.params) : source.text;
          out.push({ message_id: randomUUID(), to: phone, channel, body: text });
        } else if (contact) {
          const message = place(contact, channel, source);
          out.push({ message_id: message.id, to: phone, channel, body: message.message_body.content });
        }
      }
    }
    return ok({ recipients: out, status: 'QUEUED', template_id: templateOf ? templateOf.id : FREE_TEXT_TEMPLATE_ID, template_name: templateOf ? templateOf.name : FREE_TEXT_TEMPLATE }, 202);
  }

  function me(): Reply {
    return ok({
      type: 'organization',
      id: accountId,
      name: MOCK_ORG_NAME,
      email: 'frontdesk@maplestreetdental.example',
      channels: {
        sms: { configured: true, phone_number: MOCK_SMS_NUMBER },
        whatsapp: { configured: true, phone_number: MOCK_WHATSAPP_NUMBER },
        rcs: { configured: false, phone_number: null },
      },
      sending_phone_number: MOCK_SMS_NUMBER,
      profiles: [],
    });
  }

  function webhooks(): Reply {
    const list =
      options.webhookUrl && hook.present
        ? [{ id: 'wh_mock', display_name: 'Inbox events', endpoint_url: options.webhookUrl, is_active: hook.active, event_types: hook.eventTypes, is_inheritable: true, webhook_version: 2, consecutive_failures: hook.failures }]
        : [];
    return ok({ webhooks: list, pagination: { has_more: false, page: 1 } });
  }

  // The first fault that matches this request, used up by one. `phone` limits a fault on sends to one recipient.
  function takeFault(method: string, family: string, body: Record<string, unknown>): ApiFault | null {
    const recipients = Array.isArray(body.to) ? body.to : [];
    const index = apiFaults.findIndex((fault) => fault.family === family && fault.method === method && (fault.phone === null || recipients.includes(fault.phone)));
    const fault = apiFaults[index];
    if (!fault) return null;
    fault.times -= 1;
    if (fault.times <= 0) apiFaults.splice(index, 1);
    return fault;
  }

  // A fault delays the answer, replaces it with an error, or both. A delay alone lets the request go on afterwards, so a client that
  // gave up has sent something Sent still accepted.
  async function apiWithFaults(req: IncomingMessage, url: URL, parts: string[], body: Record<string, unknown>): Promise<Reply> {
    const method = req.method ?? 'GET';
    const fault = req.headers['x-api-key'] === apiKey ? takeFault(method, parts[1] ?? '', body) : null;
    if (!fault) return api(req, url, parts, body);
    if (fault.delayMs > 0) await delay(fault.delayMs);
    if (fault.status === null) return api(req, url, parts, body);
    state.requests.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), profileId: str(req.headers['x-profile-id']), idempotencyKey: str(req.headers['idempotency-key']), body: method === 'GET' ? null : body, faulted: true });
    const reply = failure(fault.status, FAULT_CODES[fault.status] ?? 'INTERNAL_001', FAULT_MESSAGES[fault.status] ?? 'Unexpected internal server error');
    return fault.retryAfterSeconds === null ? reply : { ...reply, headers: { 'retry-after': String(fault.retryAfterSeconds) } };
  }

  function api(req: IncomingMessage, url: URL, parts: string[], body: Record<string, unknown>): Reply {
    state.requests.push({
      method: req.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      profileId: str(req.headers['x-profile-id']),
      idempotencyKey: str(req.headers['idempotency-key']),
      body: req.method === 'GET' ? null : body,
    });
    if (req.headers['x-api-key'] !== apiKey) return failure(401, 'AUTH_002', 'Invalid or missing API key');
    const [, family, id] = parts;
    const method = req.method ?? 'GET';
    if (family === 'me' && method === 'GET' && !id) return me();
    if (family === 'webhooks' && method === 'GET' && !id) return webhooks();
    if (family === 'conversations' && method === 'GET') {
      if (!id) return messagesReply(state.messages, url.searchParams);
      const contact = state.contacts.find((c) => conversationIdFor(c.customer_id, c.id) === id.toLowerCase());
      return messagesReply(contact ? state.messages.filter((m) => m.contact_id === contact.id) : [], url.searchParams);
    }
    if (family === 'contacts' && method === 'GET') {
      if (id) {
        const contact = state.contacts.find((c) => c.id === id);
        return contact ? ok(contact) : failure(404, 'RESOURCE_001', 'Contact not found');
      }
      const phone = url.searchParams.get('phone')?.replace(/^ /, '+');
      if (phone !== undefined && !E164.test(phone)) return failure(400, 'VALIDATION_002', 'Invalid phone number format');
      const result = paginate(phone === undefined ? state.contacts : state.contacts.filter((c) => c.phone_number === phone), url.searchParams);
      if ('error' in result) return result.error;
      return ok({ contacts: result.page, pagination: result.pagination });
    }
    if (family === 'templates' && method === 'GET' && !id) {
      const result = paginate(state.templates, url.searchParams);
      if ('error' in result) return result.error;
      return ok({ templates: result.page, pagination: result.pagination });
    }
    if (family === 'messages' && method === 'POST' && !id) {
      const key = str(req.headers['idempotency-key']);
      const replay = key ? idempotent.get(key) : undefined;
      if (replay) return replay;
      const reply = send(body);
      if (key && reply.status === 202) idempotent.set(key, reply);
      return reply;
    }
    return failure(404, 'RESOURCE_001', `No route for ${method} ${url.pathname}`);
  }

  function inbound(body: Record<string, unknown>): Reply {
    const from = str(body.from);
    if (!from || !E164.test(from)) return control({ error: 'from must be an E.164 number' }, 400);
    const channel = str(body.channel) ?? 'sms';
    if (channel === 'auto' || !CHANNELS.has(channel)) return control({ error: 'channel must be sms, mms, whatsapp or rcs' }, 400);
    if (typeof body.text !== 'string') return control({ error: 'text must be a string' }, 400);
    const when = body.at === undefined ? clock() : Date.parse(String(body.at));
    if (Number.isNaN(when)) return control({ error: 'at must be an ISO date' }, 400);
    const contact = upsertContact(from, channel, when);
    const existing = str(body.messageId) ? state.messages.find((m) => m.id === body.messageId) : undefined;
    const message = existing ?? newMessage(contact, { direction: 'INBOUND', channel, text: body.text, status: 'RECEIVED', at: when, id: str(body.messageId) ?? undefined });
    const keyword = keywordOf(body.text);
    const change = OPT_OUT_KEYWORDS.has(keyword) ? true : OPT_IN_KEYWORDS.has(keyword) ? false : null;
    if (change !== null) {
      contact.opt_out = change;
      contact.updated_at = stamp(clock());
    }
    const eventIds: string[] = [];
    if (body.deliver !== false) {
      const times = body.duplicate === true ? 2 : 1;
      const receivedId = randomUUID();
      eventIds.push(receivedId);
      emitReceived(message, contact, times, receivedId);
      if (change !== null) {
        const contactEventId = randomUUID();
        eventIds.push(contactEventId);
        emit('contact', change ? 'contact.opt_out' : 'contact.opt_in', {
          account_id: accountId,
          contact_id: contact.id,
          from: contact.phone_number,
          to: MOCK_SMS_NUMBER,
          opt_out: change,
          source: 'INBOUND_KEYWORD',
          channel,
          text: body.text,
          message_id: message.id,
          template_id: null,
        }, contactEventId, times);
      }
    }
    return control({ messageId: message.id, eventIds });
  }

  function status(body: Record<string, unknown>): Reply {
    const message = state.messages.find((m) => m.id === body.messageId);
    if (!message) return control({ error: 'No message with that messageId' }, 404);
    const next = str(body.status)?.toUpperCase();
    if (!next || !STATUSES.has(next)) return control({ error: `status must be one of ${[...STATUSES].join(', ')}` }, 400);
    message.status = next;
    const code = str(body.reasonCode);
    const reason = str(body.reason);
    if (code) message.reason_code = code;
    if (reason) message.reason = reason;
    return control({ eventId: emitStatus(message) });
  }

  async function mockRoute(req: IncomingMessage, url: URL, body: Record<string, unknown>): Promise<Reply> {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /__mock/health') return control({ ok: true });
    if (route === 'POST /__mock/inbound') return inbound(body);
    if (route === 'POST /__mock/status') return status(body);
    if (route === 'POST /__mock/contact') {
      const phone = str(body.phone);
      if (!phone || !E164.test(phone)) return control({ error: 'phone must be an E.164 number' }, 400);
      if (typeof body.optOut !== 'boolean') return control({ error: 'optOut must be true or false' }, 400);
      const contact = upsertContact(phone);
      contact.opt_out = body.optOut;
      contact.updated_at = stamp(clock());
      return control({ phone, optOut: contact.opt_out });
    }
    if (route === 'POST /__mock/faults') {
      if (body.clear === true) {
        faults.times = 0;
        apiFaults.length = 0;
        outcomes.length = 0;
        return control({ ok: true, cleared: true });
      }
      if (body.api !== undefined) {
        const family = typeof body.api === 'string' ? body.api : '';
        const method = typeof body.method === 'string' ? body.method.toUpperCase() : family === 'messages' ? 'POST' : 'GET';
        const answered = body.status === undefined || body.status === null ? null : Number(body.status);
        const times = Number(body.times ?? 1);
        const delayMs = Number(body.delayMs ?? 0);
        const retryAfter = body.retryAfterSeconds === undefined ? null : Number(body.retryAfterSeconds);
        const phone = body.phone === undefined ? null : str(body.phone);
        let problem: string | null = null;
        if (!API_FAULT_FAMILIES.includes(family)) problem = `api must be one of ${API_FAULT_FAMILIES.join(', ')}`;
        else if (answered !== null && !(answered in FAULT_CODES)) problem = `status must be one of ${Object.keys(FAULT_CODES).join(', ')}`;
        else if (!Number.isInteger(times) || times < 1 || times > 100) problem = 'times must be a whole number from 1 to 100';
        else if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 120_000) problem = 'delayMs must be from 0 to 120000';
        else if (retryAfter !== null && (!Number.isFinite(retryAfter) || retryAfter < 0 || retryAfter > 60)) problem = 'retryAfterSeconds must be from 0 to 60';
        else if (body.phone !== undefined && (!phone || !E164.test(phone))) problem = 'phone must be an E.164 number';
        else if (answered === null && delayMs === 0) problem = 'give a status, a delayMs, or both';
        if (problem) return control({ error: problem }, 400);
        apiFaults.push({ family, method, status: answered, times, delayMs, retryAfterSeconds: retryAfter, phone });
        return control({ ok: true, queued: apiFaults.length });
      }
      const webhookStatus = Number(body.webhookStatus ?? 503);
      const times = Number(body.times ?? 1);
      if (!Number.isInteger(webhookStatus) || webhookStatus < 100 || webhookStatus > 599 || !Number.isInteger(times) || times < 0) return control({ error: 'webhookStatus must be an HTTP status and times a whole number' }, 400);
      faults.status = webhookStatus;
      faults.times = times;
      return control({ ok: true, webhookStatus, times });
    }
    if (route === 'POST /__mock/outcomes') {
      const phone = str(body.phone);
      const finalStatus = str(body.status)?.toUpperCase();
      const times = Number(body.times ?? 1);
      if (!phone || !E164.test(phone)) return control({ error: 'phone must be an E.164 number' }, 400);
      if (finalStatus !== 'BLOCKED' && finalStatus !== 'FAILED' && finalStatus !== 'FILTERED') return control({ error: 'status must be BLOCKED, FAILED or FILTERED' }, 400);
      if (!Number.isInteger(times) || times < 1 || times > 100) return control({ error: 'times must be a whole number from 1 to 100' }, 400);
      outcomes.push({ phone, status: finalStatus, reasonCode: str(body.reasonCode), reason: str(body.reason), times });
      return control({ ok: true, queued: outcomes.length });
    }
    if (route === 'POST /__mock/webhook-config') {
      const types = Array.isArray(body.eventTypes) && body.eventTypes.every((type) => type === 'message' || type === 'contact') ? (body.eventTypes as string[]) : undefined;
      if (body.eventTypes !== undefined && !types) return control({ error: 'eventTypes must list message and contact' }, 400);
      if (typeof body.present === 'boolean') hook.present = body.present;
      if (typeof body.active === 'boolean') hook.active = body.active;
      if (types) hook.eventTypes = types;
      if (typeof body.failures === 'number' && Number.isInteger(body.failures) && body.failures >= 0) hook.failures = body.failures;
      return control({ ...hook });
    }
    if (route === 'GET /__mock/requests') {
      const wanted = url.searchParams.get('path');
      const method = url.searchParams.get('method')?.toUpperCase();
      return control({ requests: state.requests.filter((r) => (!wanted || r.path === wanted) && (!method || r.method === method)).slice(-200) });
    }
    if (route === 'POST /__mock/clock') {
      if (options.now) return control({ error: 'The clock was injected and cannot be moved' }, 400);
      const advanceMs = Number(body.advanceMs);
      if (!Number.isFinite(advanceMs)) return control({ error: 'advanceMs must be a number' }, 400);
      clockOffset += advanceMs;
      return control({ now: new Date(clock()).toISOString() });
    }
    if (route === 'GET /__mock/state') {
      return control({
        counts: {
          messages: state.messages.length,
          contacts: state.contacts.length,
          templates: state.templates.length,
          deliveries: state.deliveries.length,
          failedDeliveries: state.deliveries.filter((d) => d.status < 200 || d.status >= 300).length,
          requests: state.requests.length,
        },
        deliveries: state.deliveries.slice(-50),
      });
    }
    return control({ error: `No route for ${route}` }, 404);
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      let reply: Reply;
      try {
        const url = new URL(req.url ?? '/', 'http://mock');
        const parts = url.pathname.split('/').filter(Boolean);
        const body = req.method === 'GET' ? {} : await readBody(req);
        if (parts[0] === '__mock') reply = await mockRoute(req, url, body);
        else if (parts[0] === 'v3') reply = await apiWithFaults(req, url, parts, body);
        else reply = failure(404, 'RESOURCE_001', `No route for ${req.method} ${url.pathname}`);
      } catch (error) {
        reply = failure(500, 'INTERNAL_001', error instanceof Error ? error.message : 'Unexpected error');
      }
      res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
      res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
    })();
  });

  return {
    server,
    url: '',
    port: 0,
    accountId,
    state,
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      await chain;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

export async function startMock(options: Partial<MockOptions> & { webhookSecret: string }): Promise<MockSent> {
  const mock = createMock(options);
  await new Promise<void>((resolve, reject) => {
    mock.server.once('error', reject);
    mock.server.listen(options.port ?? DEFAULT_PORT, HOST, resolve);
  });
  const port = (mock.server.address() as AddressInfo).port;
  return { ...mock, port, url: `http://${HOST}:${port}` };
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<MockSent | null> {
  const port = Number(env.PORT_MOCK ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.log('PORT_MOCK must be a whole number between 0 and 65535.');
    return null;
  }
  const webhookUrl = env.MOCK_WEBHOOK_URL ?? DEFAULT_WEBHOOK_URL;
  const webhookSecret = env.SENT_DM_WEBHOOK_SECRET ?? '';
  const mock = await startMock({ port, webhookUrl, webhookSecret, seed: 'demo' });
  console.log(`Mock Sent listening on ${mock.url}. No message reaches a phone.`);
  console.log(`Point the app at it with:\n  SENT_BASE_URL=${mock.url}\n  SENT_DM_API_KEY=${MOCK_API_KEY}`);
  console.log(`Webhooks go to ${webhookUrl}`);
  if (!webhookSecret) console.log('SENT_DM_WEBHOOK_SECRET is not set, so the webhooks are signed with an empty secret and the app will refuse them.');
  return mock;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = await main();
  if (!mock) process.exit(1);
  const stop = async () => {
    await mock.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
