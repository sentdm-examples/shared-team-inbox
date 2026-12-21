import { randomBytes } from 'node:crypto';
import { type APIRequestContext, expect, type PlaywrightWorkerArgs } from '@playwright/test';
import type { ThreadDetail, ThreadList, ThreadSummary, UserView } from '../../lib/client/types';
import { authFile, BASE_URL, FACTOR, PASSPHRASE } from './env';
import { mock } from './mock';

type Playwright = PlaywrightWorkerArgs['playwright'];

export interface Answer<T = unknown> {
  status: number;
  ok: boolean;
  body: T;
  headers: Record<string, string>;
}

// The app's JSON API as one signed in person, or as nobody. A write carries the JSON content type the API asks for.
export class AppApi {
  constructor(readonly request: APIRequestContext) {}

  static async anonymous(playwright: Playwright): Promise<AppApi> {
    return new AppApi(await playwright.request.newContext({ baseURL: BASE_URL }));
  }

  static async fromFile(playwright: Playwright, name: string): Promise<AppApi> {
    return new AppApi(await playwright.request.newContext({ baseURL: BASE_URL, storageState: authFile(name) }));
  }

  static async signIn(playwright: Playwright, username: string, password = PASSPHRASE): Promise<AppApi> {
    const api = await AppApi.anonymous(playwright);
    const answer = await api.post('/api/session/login', { username, password });
    expect(answer.status, `signing in as ${username}`).toBe(200);
    return api;
  }

  async send<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, data?: unknown, headers: Record<string, string> = {}): Promise<Answer<T>> {
    const response = await this.request.fetch(path, { method, data: method === 'GET' ? undefined : (data ?? {}), headers, maxRedirects: 0, failOnStatusCode: false });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text === '' ? null : JSON.parse(text);
    } catch {
      // Not JSON: keep the text.
    }
    return { status: response.status(), ok: response.ok(), body: body as T, headers: response.headers() };
  }

  get = <T = Record<string, unknown>>(path: string) => this.send<T>('GET', path);
  post = <T = Record<string, unknown>>(path: string, data?: unknown, headers?: Record<string, string>) => this.send<T>('POST', path, data, headers);
  patch = <T = Record<string, unknown>>(path: string, data?: unknown) => this.send<T>('PATCH', path, data);
  delete = <T = Record<string, unknown>>(path: string) => this.send<T>('DELETE', path);

  async me(): Promise<UserView> {
    const answer = await this.get<{ user: UserView }>('/api/session');
    return answer.body.user;
  }

  threads = (query = 'filter=all&limit=100') => this.get<ThreadList>(`/api/threads?${query}`);
  thread = (id: string) => this.get<ThreadDetail>(`/api/threads/${id}`);

  // The thread of a number, waiting for the webhook or a read of Sent to bring it.
  async waitForThread(phone: string): Promise<ThreadSummary> {
    const digits = phone.replace(/\D/g, '');
    let found: ThreadSummary | undefined;
    await expect
      .poll(
        async () => {
          found = (await this.threads(`filter=all&limit=20&q=${digits}`)).body.threads.find((thread) => thread.phone === phone);
          return found !== undefined;
        },
        { message: `the thread of ${phone} to arrive`, timeout: 20_000 * FACTOR },
      )
      .toBe(true);
    return found as ThreadSummary;
  }

  // Waits until the thread holds a message with this text, and returns the thread.
  async waitForMessage(id: string, text: string): Promise<ThreadDetail> {
    let detail: ThreadDetail | undefined;
    await expect
      .poll(
        async () => {
          detail = (await this.thread(id)).body;
          return detail.messages.some((message) => message.body === text);
        },
        { message: `a message "${text.slice(0, 40)}"`, timeout: 20_000 * FACTOR },
      )
      .toBe(true);
    return detail as ThreadDetail;
  }

  async dispose(): Promise<void> {
    await this.request.dispose();
  }
}

export interface NewContact {
  phone: string;
  id: string;
  label: string;
}

let counter = 0;
export const unique = (prefix: string) => `${prefix} ${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}${randomBytes(2).toString('hex')}`;

// A new number with one inbound text, already a thread in the app, and a label so the thread has a name of its own.
export async function newContact(api: AppApi, options: { text?: string; channel?: 'sms' | 'whatsapp' | 'rcs'; label?: string; at?: number } = {}): Promise<NewContact> {
  const phone = await mock.freshPhone();
  await mock.inbound({ from: phone, text: options.text ?? 'Hello, are you open on Saturday?', channel: options.channel ?? 'sms', ...(options.at !== undefined && { at: options.at }) });
  const thread = await api.waitForThread(phone);
  const label = options.label ?? unique('Patient');
  const labelled = await api.patch(`/api/threads/${thread.id}`, { label });
  expect(labelled.status).toBe(200);
  return { phone, id: thread.id, label };
}

// A person of the suite's own, so a test can change or lose it without touching the staff of the demo.
export async function newPerson(admin: AppApi, role: 'agent' | 'admin' = 'agent'): Promise<{ username: string; displayName: string; password: string; id: string; role: string }> {
  const suffix = `${Date.now().toString(36).slice(-4)}${randomBytes(3).toString('hex')}`;
  const person = { username: `e2e-${suffix}`, displayName: `Person ${suffix}`, password: `pass-${suffix}-long`, role };
  const created = await admin.post<UserView>('/api/team', person);
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return { ...person, id: created.body.id };
}
