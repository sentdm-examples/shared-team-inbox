import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { ThreadDetail, ThreadList } from '../lib/client/types';
import {
  bannerText,
  buildAppEnv,
  chosenPort,
  type DemoDeps,
  type DemoEnvInput,
  type DemoSummary,
  DemoError,
  generateSecrets,
  type Proc,
  type ProcSpec,
  parseDemoArgs,
  pickFreePort,
  runDemo,
  runDemoSetup,
  waitUntilHealthy,
} from '../scripts/demo';
import { DEMO_CONTACTS } from '../scripts/demo-data';
import { DEMO_PASSPHRASE, LIVE_PHONE, LIVE_TEXT } from '../scripts/demo-traffic';
import { MOCK_API_KEY, type MockSent, startMock } from '../scripts/mock-sent';
import { createRuntime, type Runtime } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { signPayload } from '../src/signature';

const input = (over: Partial<DemoEnvInput> = {}): DemoEnvInput => ({
  appPort: 3001,
  mockPort: 4011,
  databasePath: '/tmp/inbox-demo-x/demo.db',
  sessionSecret: 'a'.repeat(48),
  webhookSecret: 'test-webhook-secret',
  base: {},
  ...over,
});

describe('pickFreePort', () => {
  test('returns the start port when it is free', async () => {
    assert.equal(await pickFreePort(3000, async () => true), 3000);
  });

  test('falls forward to the next free port and skips taken ones', async () => {
    const busy = new Set([3000, 3001]);
    assert.equal(await pickFreePort(3000, async (port) => !busy.has(port)), 3002);
    assert.equal(await pickFreePort(3000, async () => true, [3000]), 3001);
  });

  test('gives up with a clear error when nothing is free', async () => {
    await assert.rejects(pickFreePort(3000, async () => false), (err: unknown) => err instanceof DemoError && /No free port/.test(err.message));
  });
});

describe('chosenPort', () => {
  test('reads a whole number from 1 to 65535, and null when the variable is unset or empty', () => {
    assert.equal(chosenPort({}, 'DEMO_APP_PORT'), null);
    assert.equal(chosenPort({ DEMO_APP_PORT: '  ' }, 'DEMO_APP_PORT'), null);
    assert.equal(chosenPort({ DEMO_MOCK_PORT: '4411' }, 'DEMO_MOCK_PORT'), 4411);
  });

  test('stops the demo on anything else', () => {
    for (const bad of ['0', '65536', '30.5', 'abc', '-1']) {
      assert.throws(() => chosenPort({ DEMO_APP_PORT: bad }, 'DEMO_APP_PORT'), (err: unknown) => err instanceof DemoError && /DEMO_APP_PORT must be a whole number/.test(err.message), bad);
    }
  });
});

describe('the app environment', () => {
  const dirty = { PATH: '/usr/bin', HOME: '/home/x', SENT_DM_API_KEY: 'sk_live_real', ADMIN_PASSWORD: 'real-pass', DATABASE_URL: 'postgres://real', VERCEL: '1', SENT_BASE_URL: 'https://api.sent.dm', SENT_PROFILE_ID: 'real' };

  test('points at the mock and ignores the calling environment', () => {
    const env = buildAppEnv(input({ base: dirty }));
    assert.equal(env.SENT_BASE_URL, 'http://127.0.0.1:4011');
    assert.equal(env.SENT_DM_API_KEY, MOCK_API_KEY);
    assert.equal(env.SENT_SANDBOX, 'false');
    assert.equal(env.ADMIN_USERNAME, 'admin');
    assert.equal(env.ADMIN_PASSWORD, DEMO_PASSPHRASE);
    assert.equal(env.DATABASE_URL, '');
    assert.equal(env.SENT_PROFILE_ID, '');
    assert.equal(env.VERCEL, undefined);
    assert.equal(env.PATH, '/usr/bin');
    assert.ok(!JSON.stringify(env).includes('sk_live_real'));
  });

  test('every setting of .env.example is set, so a local .env cannot fill a gap', () => {
    const file = new URL('../.env.example', import.meta.url);
    if (!existsSync(file)) return;
    const keys = readFileSync(file, 'utf8')
      .split('\n')
      .map((text) => /^#?\s*([A-Z][A-Z0-9_]*)=/.exec(text)?.[1])
      .filter((key): key is string => Boolean(key));
    const env = buildAppEnv(input());
    for (const key of keys) assert.ok(key in env, `${key} is missing`);
  });

  test('is a valid configuration with the settings of the demo', () => {
    const config = loadConfig(buildAppEnv(input({ sessionSecret: generateSecrets().sessionSecret })));
    assert.equal(config.port, 3001);
    assert.equal(config.sandbox, false);
    assert.equal(config.databasePath, '/tmp/inbox-demo-x/demo.db');
    assert.equal(config.publicBaseUrl, 'http://127.0.0.1:3001');
    assert.equal(config.inboxName, 'Maple Street Dental');
    assert.equal(config.syncIntervalSeconds, 5);
    assert.deepEqual(config.webhookSecrets, ['test-webhook-secret']);
  });

  test('generated secrets are long and differ between runs', () => {
    const one = generateSecrets();
    const two = generateSecrets();
    assert.ok(one.sessionSecret.length >= 32);
    assert.notEqual(one.sessionSecret, two.sessionSecret);
    assert.notEqual(one.webhookSecret, two.webhookSecret);
    assert.match(one.webhookSecret, /^whsec_/);
  });
});

const summary: DemoSummary = {
  people: [
    { username: 'admin', displayName: 'Admin', role: 'admin' },
    { username: 'ana', displayName: 'Ana', role: 'agent' },
  ],
  threads: [
    { title: 'Maria Lopez', channels: ['sms'], status: 'open', assignedTo: null, unread: 1, optedOut: false, blocked: null, whatsapp: null },
    { title: 'Priya Raman', channels: ['whatsapp'], status: 'open', assignedTo: { id: 'u', displayName: 'Ana' }, unread: 0, optedOut: false, blocked: null, whatsapp: { open: false, lastInboundAt: '', closesAt: '' } },
  ] as unknown as DemoSummary['threads'],
  webhook: { posted: 2, answeredOk: 2, failed: 0, liveMessageSource: 'webhook' },
};

describe('parseDemoArgs and the banner', () => {
  test('reads the flags and reports unknown ones', () => {
    assert.deepEqual(parseDemoArgs(['--production', '--verbose']), { production: true, verbose: true, help: false, unknown: [] });
    assert.deepEqual(parseDemoArgs(['--nope']).unknown, ['--nope']);
    assert.equal(parseDemoArgs(['-h']).help, true);
  });

  test('the banner lists the address, every sign in, the threads and the webhook count', () => {
    const text = bannerText({ appPort: 3001, mockPort: 4011, production: false, summary });
    assert.match(text, /http:\/\/127\.0\.0\.1:3001\/sign-in/);
    assert.match(text, /Ana +agent +user name ana, password inbox-demo-passphrase/);
    assert.match(text, /Maria Lopez +sms +open, unassigned, unread/);
    assert.match(text, /Priya Raman +whatsapp +open, taken by Ana, read, WhatsApp window closed/);
    assert.match(text, /The mock posted 2 signed events to the app: 2 answered 2xx, 0 failed/);
    assert.match(text, /sample values/);
    assert.match(text, /Ctrl\+C/);
  });

  test('without a summary the banner still names the address and the mock', () => {
    const text = bannerText({ appPort: 3001, mockPort: 4011, production: true });
    assert.match(text, /production build/);
    assert.match(text, /4011/);
    assert.ok(!text.includes('Threads ('));
  });
});

describe('waitUntilHealthy', () => {
  const never = new Promise<never>(() => {});
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => {
        t += ms;
      },
    };
  };

  test('answers healthy after a few failures', async () => {
    let calls = 0;
    const fetchFake = (async () => {
      calls++;
      if (calls < 3) throw new Error('refused');
      return { ok: true } as Response;
    }) as unknown as typeof fetch;
    assert.equal(await waitUntilHealthy('http://x/healthz', { fetch: fetchFake, ...clock() }, never), 'healthy');
    assert.equal(calls, 3);
  });

  test('times out, and stops when the process failed', async () => {
    const down = (async () => {
      throw new Error('refused');
    }) as unknown as typeof fetch;
    assert.equal(await waitUntilHealthy('http://x', { fetch: down, ...clock() }, never, {}, 2000), 'timeout');
    assert.equal(await waitUntilHealthy('http://x', { fetch: down, ...clock() }, Promise.resolve()), 'failed');
  });
});

describe('runDemo with fakes', () => {
  function fakeDeps(over: Partial<DemoDeps> = {}) {
    const log: string[] = [];
    const errors: string[] = [];
    const specs: ProcSpec[] = [];
    const events: string[] = [];
    let release: (code: number | null) => void = () => {};
    let signal: () => void = () => {};
    const deps: DemoDeps = {
      rootDir: '/repo',
      baseEnv: { PATH: '/bin', SENT_DM_API_KEY: 'sk_live_real' },
      startProc(spec): Proc {
        specs.push(spec);
        const exited = new Promise<number | null>((resolve) => {
          release = resolve;
        });
        return { exited, stop: async () => {
            events.push('app stopped');
            release(0);
          },
        };
      },
      startMock: async () => ({ url: 'http://127.0.0.1:4010', close: async () => void events.push('mock closed') }),
      makeTempDir: async () => '/tmp/fake-demo',
      removeDir: async (dir) => void events.push(`removed ${dir}`),
      isPortFree: async () => true,
      setup: async () => summary,
      hasProductionBuild: () => true,
      fetch: (async () => ({ ok: true })) as unknown as typeof fetch,
      sleep: async () => {},
      now: Date.now,
      onSignal(handler) {
        signal = handler;
        return () => {};
      },
      log: (line) => log.push(line),
      error: (line) => errors.push(line),
      ...over,
    };
    return { deps, log, errors, specs, events, interrupt: () => signal() };
  }

  test('starts the mock and the app, prints the banner and cleans up on a signal', async () => {
    const fake = fakeDeps();
    const running = runDemo([], fake.deps);
    await new Promise((resolve) => setTimeout(resolve, 20));
    fake.interrupt();
    assert.equal(await running, 0);
    assert.equal(fake.specs.length, 1);
    assert.equal(fake.specs[0]?.env.SENT_DM_API_KEY, MOCK_API_KEY);
    assert.ok(fake.log.join('\n').includes('The demo is running.'));
    assert.deepEqual(fake.events, ['app stopped', 'mock closed', 'removed /tmp/fake-demo']);
  });

  test('DEMO_APP_PORT and DEMO_MOCK_PORT choose the ports and are never searched past', async () => {
    const fake = fakeDeps({ baseEnv: { PATH: '/bin', DEMO_APP_PORT: '3411', DEMO_MOCK_PORT: '4411' } });
    const running = runDemo([], fake.deps);
    await new Promise((resolve) => setTimeout(resolve, 20));
    fake.interrupt();
    assert.equal(await running, 0);
    assert.ok(fake.specs[0]?.args.includes('3411'));
    assert.equal(fake.specs[0]?.env.PORT, '3411');
    assert.equal(fake.specs[0]?.env.SENT_BASE_URL, 'http://127.0.0.1:4411');

    const taken = fakeDeps({ baseEnv: { PATH: '/bin', DEMO_APP_PORT: '3411' }, isPortFree: async (port) => port !== 3411 });
    assert.equal(await runDemo([], taken.deps), 1);
    assert.match(taken.errors.join('\n'), /DEMO_APP_PORT is 3411, and that port is taken/);
    assert.equal(taken.specs.length, 0);

    const same = fakeDeps({ baseEnv: { PATH: '/bin', DEMO_APP_PORT: '3411', DEMO_MOCK_PORT: '3411' } });
    assert.equal(await runDemo([], same.deps), 1);
    assert.match(same.errors.join('\n'), /DEMO_MOCK_PORT is 3411/);
  });

  test('--production without a build stops before anything starts', async () => {
    const fake = fakeDeps({ hasProductionBuild: () => false });
    assert.equal(await runDemo(['--production'], fake.deps), 1);
    assert.match(fake.errors.join('\n'), /no production build/);
    assert.equal(fake.specs.length, 0);
  });

  test('an unknown option and --help do not start anything', async () => {
    const fake = fakeDeps();
    assert.equal(await runDemo(['--nope'], fake.deps), 1);
    assert.equal(await runDemo(['--help'], fake.deps), 0);
    assert.equal(fake.specs.length, 0);
  });

  test('a setup failure is reported and everything is cleaned up', async () => {
    const fake = fakeDeps({
      setup: async () => {
        throw new Error('boom');
      },
    });
    assert.equal(await runDemo([], fake.deps), 1);
    assert.match(fake.errors.join('\n'), /could not be created: boom/);
    assert.ok(fake.events.includes('mock closed'));
  });
});

// The whole app behind real HTTP, with the mock of Sent posting signed webhooks to it. Built here so the test needs no other helper.
async function toRequest(req: IncomingMessage, base: string): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
  return new Request(`${base}${req.url}`, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks) });
}

interface Stack {
  mock: MockSent;
  runtime: Runtime;
  appUrl: string;
  close(): Promise<void>;
}

async function startStack(): Promise<Stack> {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-demo-test-'));
  const webhookSecret = `whsec_${randomBytes(24).toString('base64')}`;
  const handlers: { api?: (req: Request) => Promise<Response>; webhook?: (req: Request) => Promise<Response> } = {};
  const app: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
      const request = await toRequest(req, base);
      const path = new URL(request.url).pathname;
      const handler = path === '/webhooks/sent' ? handlers.webhook : path.startsWith('/api/') ? handlers.api : undefined;
      if (!handler) {
        res.writeHead(404).end();
        return;
      }
      const response = await handler(request);
      const headers: Record<string, string | string[]> = {};
      response.headers.forEach((value, name) => {
        if (name !== 'set-cookie') headers[name] = value;
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) headers['set-cookie'] = cookies;
      res.writeHead(response.status, headers);
      res.end(await response.text());
    })();
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const appUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

  const mock = await startMock({ port: 0, webhookUrl: `${appUrl}/webhooks/sent`, webhookSecret, seed: 'demo' });
  // The Sent SDK reads its base address from the process environment, not from the object given to createRuntime.
  const saved = process.env.SENT_BASE_URL;
  process.env.SENT_BASE_URL = mock.url;
  const runtime = await createRuntime(
    buildAppEnv({ appPort: Number(new URL(appUrl).port), mockPort: mock.port, databasePath: join(dir, 'demo.db'), sessionSecret: generateSecrets().sessionSecret, webhookSecret, base: {} }),
  );
  if (saved === undefined) delete process.env.SENT_BASE_URL;
  else process.env.SENT_BASE_URL = saved;
  handlers.api = runtime.api;
  handlers.webhook = runtime.webhook;
  return {
    mock,
    runtime,
    appUrl,
    async close() {
      await mock.close();
      app.closeAllConnections();
      await new Promise<void>((resolve) => app.close(() => resolve()));
      await runtime.store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe('runDemoSetup against the app and the mock', () => {
  let stack: Stack | undefined;
  let result: DemoSummary;
  after(async () => {
    await stack?.close();
  });

  const signedIn = async (username: string) => {
    const response = await fetch(`${stack?.appUrl}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: DEMO_PASSPHRASE }) });
    return (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  };
  const getJson = async <T>(path: string, cookie: string): Promise<T> => (await (await fetch(`${stack?.appUrl}${path}`, { headers: { cookie } })).json()) as T;
  const phoneOf = (scenario: string) => DEMO_CONTACTS.find((c) => c.scenario === scenario)?.phone as string;

  test('imports 15 threads, names them and sets the state the screenshots need', async () => {
    stack = await startStack();
    result = await runDemoSetup(stack.appUrl, stack.mock.url);
    assert.equal(result.threads.length, 15);
    const admin = await signedIn('admin');
    const list = await getJson<ThreadList>('/api/threads?filter=all&limit=100', admin);
    const by = (scenario: string) => list.threads.find((t) => t.phone === phoneOf(scenario));
    for (const contact of DEMO_CONTACTS) assert.equal(by(contact.scenario)?.label, contact.label);

    assert.equal(by('whatsapp-open')?.assignedTo?.displayName, 'Ana');
    assert.equal(by('opted-out')?.assignedTo?.displayName, 'Ana');
    assert.equal(by('rcs')?.assignedTo?.displayName, 'Ben');
    assert.equal(by('new-patient')?.assignedTo?.displayName, 'Chen');
    assert.equal(list.threads.filter((t) => t.assignedTo).length, 4);

    const first = by('reschedule-unread');
    assert.equal(first?.assignedTo, null);
    assert.ok((first?.unread ?? 0) > 0);
    assert.equal(by('closed')?.status, 'done');
    assert.equal(by('rcs')?.unread, 0);
    assert.equal(by('insurance')?.unread, 0);
    assert.equal(by('opted-out')?.optedOut, true);
  });

  test('the notes are written by the right people and the closed window thread has Ana\'s note', async () => {
    const admin = await signedIn('admin');
    const list = await getJson<ThreadList>('/api/threads?filter=all&limit=100', admin);
    const detail = async (scenario: string) => getJson<ThreadDetail>(`/api/threads/${list.threads.find((t) => t.phone === phoneOf(scenario))?.id}`, admin);
    const closed = await detail('whatsapp-closed');
    assert.deepEqual(closed.notes.map((n) => [n.author.displayName, n.body]), [['Ana', 'Offered a reschedule by phone, waiting for a reply']]);
    assert.equal(closed.whatsapp?.open, false);
    const chen = await detail('new-patient');
    assert.equal(chen.notes[0]?.author.displayName, 'Chen');
    assert.equal(chen.notes.length, 1);
  });

  test('the live message came through the signed webhook exactly once', async () => {
    const admin = await signedIn('admin');
    const list = await getJson<ThreadList>('/api/threads?filter=all&limit=100', admin);
    const thread = await getJson<ThreadDetail>(`/api/threads/${list.threads.find((t) => t.phone === LIVE_PHONE)?.id}`, admin);
    const live = thread.messages.filter((m) => m.body === LIVE_TEXT);
    assert.equal(live.length, 1);
    assert.equal(live[0]?.source, 'webhook');
    assert.equal(live[0]?.channel, 'whatsapp');
    assert.equal(result.webhook.liveMessageSource, 'webhook');
    assert.equal(result.webhook.failed, 0);
    assert.ok(result.webhook.posted >= 1);
  });

  test('a duplicate delivery of the same event is not applied twice', async () => {
    const mock = stack?.mock as MockSent;
    const before = mock.state.deliveries.length;
    const posted = (await (await fetch(`${mock.url}/__mock/inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: '+12125550123', channel: 'sms', text: 'Is Saturday open?', duplicate: true }) })).json()) as { messageId: string };
    for (let i = 0; i < 40 && mock.state.deliveries.length < before + 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const sent = mock.state.deliveries.slice(before);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent.map((d) => d.status), [200, 200]);
    assert.equal(sent[0]?.eventId, sent[1]?.eventId);

    const admin = await signedIn('admin');
    const list = await getJson<ThreadList>('/api/threads?filter=all&limit=100&q=0123', admin);
    const thread = list.threads.find((t) => t.phone === '+12125550123');
    assert.ok(thread, 'the new number has a thread');
    const detail = await getJson<ThreadDetail>(`/api/threads/${thread?.id}`, admin);
    assert.equal(detail.messages.filter((m) => m.id === posted.messageId).length, 1);
  });

  test('the app answers a repeated webhook id with duplicate and applies the event once', async () => {
    const runtime = (stack as Stack).runtime;
    const secret = runtime.config.webhookSecrets[0] as string;
    const account = await runtime.account.id();
    const body = JSON.stringify({
      field: 'message',
      event: 'message.received',
      timestamp: new Date().toISOString(),
      payload: { message_id: 'f3c1d7a2-9b04-4e5a-8c61-0a7d2e9b5f10', updated_at: new Date().toISOString(), account_id: account, inbound_number: '+12125550124', outbound_number: '+12125550100', text: 'Hello once', channel: 'sms', received_at: new Date().toISOString() },
    });
    const post = async () => {
      const stamp = String(Math.floor(Date.now() / 1000));
      const headers = { 'content-type': 'application/json', 'webhook-id': 'evt-duplicate-test', 'webhook-timestamp': stamp, 'webhook-signature': signPayload(body, 'evt-duplicate-test', stamp, secret) };
      return (await (await runtime.webhook(new Request('http://127.0.0.1/webhooks/sent', { method: 'POST', headers, body }))).json()) as Record<string, unknown>;
    };
    assert.deepEqual(await post(), { ok: true, applied: true });
    assert.deepEqual(await post(), { ok: true, duplicate: true });
    const admin = await signedIn('admin');
    const list = await getJson<ThreadList>('/api/threads?filter=all&limit=100&q=0124', admin);
    const thread = list.threads.find((t) => t.phone === '+12125550124');
    const detail = await getJson<ThreadDetail>(`/api/threads/${thread?.id}`, admin);
    assert.equal(detail.messages.length, 1);
  });
});
