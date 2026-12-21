import { randomInt } from 'node:crypto';
import { MOCK_API_KEY, MOCK_URL } from './env';

interface Inbound {
  from: string;
  text: string;
  channel?: 'sms' | 'mms' | 'whatsapp' | 'rcs';
  // An ISO date, or the number of milliseconds ago.
  at?: string | number;
  deliver?: boolean;
  duplicate?: boolean;
  messageId?: string;
}

export interface MockMessage {
  id: string;
  phone: string;
  direction: 'INBOUND' | 'OUTBOUND';
  channel: string;
  status: string;
  created_at: string;
  reason_code?: string;
  reason?: string;
  message_body: { content: string };
}

export interface MockRequestRecord {
  method: string;
  path: string;
  idempotencyKey: string | null;
  body: { to?: string[]; text?: string; template?: { id?: string; parameters?: Record<string, string> } } | null;
  faulted?: boolean;
}

// The control routes of the offline mock (scripts/mock-sent.ts) and the Sent routes the suite reads to see what Sent has.
async function call<T>(method: string, path: string, body?: unknown, key = false): Promise<T> {
  const response = await fetch(`${MOCK_URL}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { 'x-api-key': MOCK_API_KEY } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json()) as T & { error?: unknown };
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${JSON.stringify(json)}`);
  return json;
}

export const mock = {
  async inbound(input: Inbound): Promise<{ messageId: string; eventIds: string[] }> {
    const at = typeof input.at === 'number' ? new Date(Date.now() - input.at).toISOString() : input.at;
    return call('POST', '/__mock/inbound', { ...input, ...(at !== undefined && { at }) });
  },

  status: (messageId: string, status: string, reasonCode?: string, reason?: string) => call<{ eventId: string }>('POST', '/__mock/status', { messageId, status, reasonCode, reason }),

  // The next `times` requests to /v3/<api> answer `status`, wait `delayMs`, or both.
  fault: (fault: { api: 'messages' | 'conversations' | 'contacts' | 'templates' | 'webhooks' | 'me'; status?: number; times?: number; delayMs?: number; retryAfterSeconds?: number; phone?: string }) => call('POST', '/__mock/faults', fault),
  webhookFault: (webhookStatus: number, times: number) => call('POST', '/__mock/faults', { webhookStatus, times }),
  clearFaults: () => call('POST', '/__mock/faults', { clear: true }),

  // The next `times` sends to `phone` end BLOCKED, FAILED or FILTERED, whatever the conversation rules say.
  outcome: (outcome: { phone: string; status: 'BLOCKED' | 'FAILED' | 'FILTERED'; reasonCode?: string; reason?: string; times?: number }) => call('POST', '/__mock/outcomes', outcome),

  // Sent changes the opt out of a contact, for example in its dashboard, and tells nobody.
  setOptOut: (phone: string, optOut: boolean) => call('POST', '/__mock/contact', { phone, optOut }),

  webhookConfig: (config: { present?: boolean; active?: boolean; eventTypes?: string[]; failures?: number }) => call('POST', '/__mock/webhook-config', config),

  state: () => call<{ counts: Record<string, number>; deliveries: { eventId: string; event: string; status: number; faulted: boolean }[] }>('GET', '/__mock/state'),

  async requests(path: string, method = 'POST'): Promise<MockRequestRecord[]> {
    return (await call<{ requests: MockRequestRecord[] }>('GET', `/__mock/requests?path=${encodeURIComponent(path)}&method=${method}`)).requests;
  },

  // Every message Sent holds for one number, oldest first.
  async messagesOf(phone: string): Promise<MockMessage[]> {
    const all: MockMessage[] = [];
    for (let page = 1; page < 50; page++) {
      const result = await call<{ data: { messages: MockMessage[]; pagination: { has_more: boolean } } }>('GET', `/v3/conversations?page=${page}&page_size=100`, undefined, true);
      all.push(...result.data.messages.filter((message) => message.phone === phone));
      if (!result.data.pagination.has_more) break;
    }
    return all.reverse();
  },

  async contactExists(phone: string): Promise<boolean> {
    const result = await call<{ data: { contacts: unknown[] } }>('GET', `/v3/contacts?phone=${encodeURIComponent(phone)}`, undefined, true);
    return result.data.contacts.length > 0;
  },

  // A number nobody used yet, in the fictional range +1 AAA 555 01NN, so a test has a thread of its own.
  async freshPhone(): Promise<string> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const phone = `+1${randomInt(201, 990)}55501${String(randomInt(0, 100)).padStart(2, '0')}`;
      if (!(await mock.contactExists(phone))) return phone;
    }
    throw new Error('No free fictional number found.');
  },
};
