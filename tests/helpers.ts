import SentDm from '@sentdm/sentdm';
import { createAccount } from '../src/account';
import { createApi, type RouteInfo } from '../src/api';
import type { Config } from '../src/config';
import { createInbox, type Inbox } from '../src/inbox';
import type { MessagePage, SendResult, SendTemplate, SendText, Sent, SentContact, SentMessage, SentTemplate, SentWebhook } from '../src/sent';
import { signPayload } from '../src/signature';
import type { Store } from '../src/store';
import { createSyncer, type Syncer } from '../src/sync';
import { createUsers, type Users } from '../src/users';
import { createWebhook } from '../src/webhook';
import { createSetup } from '../src/setup';
import { openTestStore } from './store-open';

export const ADMIN_USERNAME = 'admin';
export const ADMIN_PASSWORD = 'admin-test-passphrase';
export const SESSION_SECRET = 'test-session-secret-0123456789-abcdefghijklmnop';
// A secret that is made at run time, so that no source line holds a literal that looks like a real signing secret.
export const fakeSecret = (name: string) => `whsec_${Buffer.from(name).toString('base64')}`;
export const WEBHOOK_SECRET = fakeSecret('webhook-secret-for-tests-0123456789');
export const ACCOUNT_ID = '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10';
export const OTHER_ACCOUNT_ID = '5a7d9c1e-2b3f-4a5d-8e6f-7a8b9c0d1e2f';
export const PUBLIC_URL = 'https://inbox.example.com';
export const START = Date.parse('2026-12-18T12:00:00.000Z');
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const BERT = '+12125550123';
export const CARLA = '+12125550124';
export const DANA = '+12125550125';

export const isoAgo = (ms: number, from = START) => new Date(from - ms).toISOString();

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 3000,
    sentApiKeySet: true,
    webhookSecrets: [WEBHOOK_SECRET],
    sandbox: false,
    profileId: '',
    adminUsername: ADMIN_USERNAME,
    adminPassword: ADMIN_PASSWORD,
    sessionSecret: SESSION_SECRET,
    inboxName: 'Maple Street Dental',
    databasePath: ':memory:',
    databaseUrl: '',
    databasePoolMax: 5,
    trustProxy: false,
    publicBaseUrl: PUBLIC_URL,
    syncIntervalSeconds: 60,
    syncMaxPages: 5,
    maxReplyChars: 1000,
    ...overrides,
  };
}

export interface RecordedSend {
  op: 'text' | 'template';
  to: string;
  channel: string;
  idempotencyKey: string;
  text?: string;
  templateId?: string;
  parameters?: Record<string, string>;
}

let counter = 0;
export const nextId = (prefix: string) => `${prefix}-${++counter}`;

export function sentMessage(overrides: Partial<SentMessage> & Pick<SentMessage, 'phone'>): SentMessage {
  const id = overrides.id ?? nextId('m');
  return {
    id,
    customerId: ACCOUNT_ID,
    contactId: contactIdFor(overrides.phone),
    phoneInternational: null,
    region: 'US',
    direction: 'inbound',
    channel: 'sms',
    status: overrides.direction === 'outbound' ? 'DELIVERED' : 'RECEIVED',
    body: 'Hello',
    header: null,
    footer: null,
    buttons: [],
    hasMedia: false,
    templateId: null,
    templateName: null,
    reasonCode: null,
    reason: null,
    createdAt: new Date(START).toISOString(),
    ...overrides,
  };
}

// A contact id the tests can predict. A real one is a UUID, and so is this.
export const contactIdFor = (phone: string) => `00000000-0000-4000-8000-${phone.replace(/\D/g, '').padStart(12, '0')}`;

export const TEMPLATES: SentTemplate[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'reopen_conversation',
    category: 'UTILITY',
    channels: ['sms', 'whatsapp', 'rcs'],
    variables: ['customer_name', 'business_name'],
    previews: { sms: 'Hi {customer_name}, this is {business_name}. Reply here and a person will answer.', whatsapp: 'Hi {customer_name}, this is {business_name}. Reply here.' },
  },
  { id: '22222222-2222-4222-8222-222222222222', name: 'sms_only_notice', category: 'UTILITY', channels: ['sms'], variables: [], previews: { sms: 'Your appointment is confirmed.' } },
];

const apiError = (status: number, code: string, message: string) => {
  const body = { success: false, status, error: { code, message } };
  if (status === 400) return new SentDm.BadRequestError(status, body, message, new Headers());
  if (status === 401) return new SentDm.AuthenticationError(status, body, message, new Headers());
  return new SentDm.InternalServerError(status, body, message, new Headers());
};
export { apiError };

// An in memory Sent. It records every send, pages a message list the way GET /v3/conversations does, and can be told to fail one call.
export class FakeSent implements Sent {
  messages: SentMessage[] = [];
  templates: SentTemplate[] = TEMPLATES;
  webhooks: SentWebhook[] = [];
  contacts = new Map<string, SentContact>();
  sends: RecordedSend[] = [];
  calls: string[] = [];
  accountId = ACCOUNT_ID;
  profiles = 0;
  private failures = new Map<string, unknown>();
  private serial = 0;

  constructor(private readonly sandbox = false) {}

  failNext(op: string, error: unknown = apiError(500, 'INTERNAL', 'boom')) {
    this.failures.set(op, error);
  }

  private enter(op: string) {
    this.calls.push(op);
    const failure = this.failures.get(op);
    if (failure) {
      this.failures.delete(op);
      throw failure;
    }
  }

  private pageOf(list: SentMessage[], page: number, pageSize: number): MessagePage {
    const sorted = [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    const start = (page - 1) * pageSize;
    return { messages: sorted.slice(start, start + pageSize), hasMore: start + pageSize < sorted.length, skipped: 0 };
  }

  async me() {
    this.enter('me');
    return { id: this.accountId, name: 'Maple Street Dental', profiles: this.profiles };
  }

  async listMessages(page: number, pageSize: number) {
    this.enter('listMessages');
    return this.pageOf(this.messages, page, pageSize);
  }

  async listConversation(_conversationId: string, page: number, pageSize: number) {
    this.enter('listConversation');
    return this.pageOf(this.messages, page, pageSize);
  }

  async getContact(contactId: string): Promise<SentContact> {
    this.enter('getContact');
    return this.contacts.get(contactId) ?? { id: contactId, optOut: false, region: 'US', phoneInternational: null };
  }

  async listTemplates() {
    this.enter('listTemplates');
    return this.templates;
  }

  async listWebhooks() {
    this.enter('listWebhooks');
    return this.webhooks;
  }

  async sendText(input: SendText): Promise<SendResult> {
    this.enter('sendText');
    this.sends.push({ op: 'text', to: input.to, channel: input.channel, idempotencyKey: input.idempotencyKey, text: input.text });
    return { messageId: `sent-msg-${++this.serial}`, simulated: this.sandbox };
  }

  async sendTemplate(input: SendTemplate): Promise<SendResult> {
    this.enter('sendTemplate');
    this.sends.push({ op: 'template', to: input.to, channel: input.channel, idempotencyKey: input.idempotencyKey, templateId: input.templateId, parameters: input.parameters });
    return { messageId: `sent-msg-${++this.serial}`, simulated: this.sandbox };
  }
}

export interface Answer {
  status: number;
  // The JSON body, left loose on purpose: tests check it field by field.
  // biome-ignore lint/suspicious/noExplicitAny: test JSON
  body: any;
  headers: Headers;
  cookie: string | null;
}

export interface TestApp {
  store: Store;
  config: Config;
  sent: FakeSent;
  clock: { ms: number };
  routes: RouteInfo[];
  inbox: Inbox;
  users: Users;
  syncer: Syncer;
  request(method: string, path: string, options?: { body?: unknown; cookie?: string | null; headers?: Record<string, string>; raw?: string }): Promise<Answer>;
  get(path: string, cookie?: string | null): Promise<Answer>;
  post(path: string, body: unknown, cookie?: string | null): Promise<Answer>;
  // Signs in and returns the cookie to send. Creates the person first when they do not exist yet.
  signIn(username?: string, password?: string): Promise<string>;
  addPerson(username: string, role?: 'admin' | 'agent', password?: string): Promise<{ id: string; cookie: string }>;
  postEvent(body: unknown, options?: { id?: string; secret?: string; timestamp?: number; headers?: Record<string, string>; rawBody?: string; signedBody?: string }): Promise<Answer>;
  close(): Promise<void>;
}

export async function createTestApp(overrides: Partial<Config> = {}): Promise<TestApp> {
  const { store, close } = await openTestStore();
  const clock = { ms: START };
  const now = () => clock.ms;
  const config = testConfig(overrides);
  const sent = new FakeSent(config.sandbox);
  const users = createUsers({ store, now });
  await users.seedAdmin(config);
  const account = createAccount({ config, sent });
  const syncer = createSyncer({ store, sent, config, now });
  const inbox = createInbox({ store, sent, syncer, config, now });
  const setup = createSetup({ sent, account, store, syncer, config, now });
  const { api, routes } = createApi({ store, inbox, users, setup, config, now });
  const webhook = createWebhook({ store, account, config, now });
  let events = 0;

  const app: TestApp = {
    store,
    config,
    sent,
    clock,
    routes,
    inbox,
    users,
    syncer,
    async request(method, path, options = {}) {
      const headers = new Headers(options.headers);
      if (options.cookie) headers.set('cookie', options.cookie);
      let body: string | undefined;
      if (method !== 'GET') {
        if (!headers.has('content-type')) headers.set('content-type', 'application/json');
        body = options.raw ?? JSON.stringify(options.body ?? {});
      }
      const response = await api(new Request(`http://inbox.test${path}`, { method, headers, body }));
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
    },
    get: (path, cookie) => app.request('GET', path, { cookie }),
    post: (path, body, cookie) => app.request('POST', path, { body, cookie }),
    async signIn(username = ADMIN_USERNAME, password = ADMIN_PASSWORD) {
      const answer = await app.post('/api/session/login', { username, password });
      if (!answer.cookie) throw new Error(`sign in failed: ${answer.status} ${JSON.stringify(answer.body)}`);
      return answer.cookie;
    },
    async addPerson(username, role = 'agent', password = `${username}-test-passphrase`) {
      const admin = await app.signIn();
      const made = await app.post('/api/team', { username, displayName: username[0]?.toUpperCase() + username.slice(1), role, password }, admin);
      if (made.status !== 201) throw new Error(`could not add ${username}: ${JSON.stringify(made.body)}`);
      return { id: made.body.id, cookie: await app.signIn(username, password) };
    },
    async postEvent(body, options = {}) {
      const raw = options.rawBody ?? JSON.stringify(body);
      const id = options.id ?? `evt-${++events}`;
      const timestamp = String(Math.floor((options.timestamp ?? clock.ms) / 1000));
      const headers = { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(options.signedBody ?? raw, id, timestamp, options.secret ?? WEBHOOK_SECRET), ...options.headers };
      const response = await webhook(new Request('http://inbox.test/webhooks/sent', { method: 'POST', headers, body: raw }));
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers, cookie: null };
    },
    close,
  };
  return app;
}

interface EventOptions {
  account?: string;
  at?: string;
}

export function receivedEvent(options: EventOptions & { id?: string; from: string; text: string; channel?: string; media?: boolean }) {
  const at = options.at ?? new Date(START).toISOString();
  return {
    field: 'message',
    event: 'message.received',
    timestamp: at,
    payload: {
      message_id: options.id ?? nextId('in'),
      updated_at: at,
      account_id: options.account ?? ACCOUNT_ID,
      inbound_number: options.from,
      outbound_number: '+12125550100',
      text: options.text,
      channel: options.channel ?? 'sms',
      received_at: at,
      ...(options.media && { media: [{ url: 'https://carrier.example/file' }] }),
    },
  };
}

export function statusEvent(options: EventOptions & { id: string; to: string; status: string; channel?: string; body?: string | null; reasonCode?: string; reason?: string; template?: string }) {
  const at = options.at ?? new Date(START).toISOString();
  return {
    field: 'message',
    event: `message.${options.status.toLowerCase()}`,
    timestamp: at,
    payload: {
      updated_at: at,
      account_id: options.account ?? ACCOUNT_ID,
      message_id: options.id,
      template_id: null,
      ...(options.template && { template_name: options.template }),
      outbound_number: options.to,
      message_status: options.status,
      channel: options.channel ?? 'sms',
      body: options.body ?? null,
      ...(options.reasonCode && { reason_code: options.reasonCode, reason: options.reason ?? 'A reason' }),
    },
  };
}

export function consentEvent(options: EventOptions & { from: string; optOut: boolean }) {
  const at = options.at ?? new Date(START).toISOString();
  return {
    field: 'contact',
    event: options.optOut ? 'contact.opt_out' : 'contact.opt_in',
    timestamp: at,
    payload: {
      account_id: options.account ?? ACCOUNT_ID,
      contact_id: contactIdFor(options.from),
      from: options.from,
      to: '+12125550100',
      opt_out: options.optOut,
      source: 'INBOUND_KEYWORD',
      channel: 'sms',
      text: options.optOut ? 'STOP' : 'START',
      message_id: null,
      template_id: null,
    },
  };
}
