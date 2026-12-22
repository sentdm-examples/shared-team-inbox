import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MOCK_API_KEY, type MockOptions, type MockSent, startMock } from '../scripts/mock-sent';
import { createRuntime, type Runtime } from '../src/bootstrap';
import { WEBHOOK_SECRET } from './helpers';

// The whole inbox on real HTTP: the app's handlers behind a local server, the real Sent SDK client talking to the offline mock, and the
// mock posting signed webhooks back to the app. It tests what the unit tests cannot: that both sides agree on the wire.

async function toRequest(req: IncomingMessage, base: string): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
  return new Request(`${base}${req.url}`, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks) });
}

export interface Stack {
  mock: MockSent;
  app: Server;
  appUrl: string;
  runtime: Runtime;
  // Sends a request to the app over HTTP.
  // biome-ignore lint/suspicious/noExplicitAny: test JSON, checked field by field
  fetch(path: string, init?: RequestInit & { cookie?: string }): Promise<{ status: number; body: any; cookie: string | null }>;
  signIn(username?: string, password?: string): Promise<string>;
  // Waits until the condition holds, polling.
  until(condition: () => Promise<boolean> | boolean, what: string, ms?: number): Promise<void>;
  close(): Promise<void>;
}

export const STACK_PASSWORD = 'stack-admin-passphrase';

export async function startStack(options: { seed?: MockOptions['seed']; env?: Record<string, string>; mock?: Partial<MockOptions> } = {}): Promise<Stack> {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-stack-'));
  let runtime: Runtime | undefined;
  const app = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
      const request = await toRequest(req, base);
      const path = new URL(request.url).pathname;
      const handler = path === '/webhooks/sent' ? runtime?.webhook : path.startsWith('/api/') ? runtime?.api : undefined;
      if (!handler) return void res.writeHead(404).end();
      const response = await handler(request);
      const headers: Record<string, string | string[]> = {};
      response.headers.forEach((value, name) => {
        headers[name] = value;
      });
      res.writeHead(response.status, headers);
      res.end(await response.text());
    })();
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

  const mock = await startMock({ port: 0, webhookUrl: `${appUrl}/webhooks/sent`, webhookSecret: WEBHOOK_SECRET, seed: options.seed ?? 'demo', deliveryDelayMs: 30, ...options.mock });
  const previous = process.env.SENT_BASE_URL;
  process.env.SENT_BASE_URL = mock.url;
  runtime = await createRuntime({
    SENT_DM_API_KEY: MOCK_API_KEY,
    SENT_DM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: STACK_PASSWORD,
    SESSION_SECRET: 'stack-session-secret-0123456789-abcdefghijklmn',
    DATABASE_PATH: join(dir, 'inbox.db'),
    PUBLIC_BASE_URL: appUrl,
    SYNC_INTERVAL_SECONDS: '5',
    ...options.env,
  });
  if (previous === undefined) delete process.env.SENT_BASE_URL;
  else process.env.SENT_BASE_URL = previous;

  const stack: Stack = {
    mock,
    app,
    appUrl,
    runtime,
    async fetch(path, init = {}) {
      const { cookie, ...rest } = init;
      const headers = new Headers(rest.headers);
      if (cookie) headers.set('cookie', cookie);
      if (rest.method && rest.method !== 'GET' && !headers.has('content-type')) headers.set('content-type', 'application/json');
      const response = await fetch(`${appUrl}${path}`, { ...rest, headers });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
    },
    async signIn(username = 'admin', password = STACK_PASSWORD) {
      const answer = await stack.fetch('/api/session/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      if (!answer.cookie) throw new Error(`sign in failed: ${answer.status}`);
      return answer.cookie;
    },
    async until(condition, what, ms = 5000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await condition()) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`Timed out waiting for ${what}`);
    },
    async close() {
      await mock.close();
      app.closeAllConnections();
      await new Promise<void>((resolve) => app.close(() => resolve()));
      await runtime?.store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return stack;
}
