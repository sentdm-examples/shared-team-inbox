import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ThreadSummary } from '../lib/client/types';
import { ADMIN_USERNAME, DEMO_PASSPHRASE, type DemoSummary, runDemoSetup } from './demo-traffic';
import { MOCK_API_KEY, startMock } from './mock-sent';

export { DEMO_PASSPHRASE, type DemoSummary, runDemoSetup };

// npm run demo: the whole app on this machine with no .env and no Sent account.
// It starts the offline mock of Sent (in this process) and the app, adds three staff accounts through the app's own API, imports
// the fictional conversations, lets each person take threads and leave notes, posts one live message through the signed webhook,
// prints what happened and removes everything when it is stopped. The app gets an explicit environment, so a .env file or a
// real key in the calling shell never reaches it.

export const DEFAULT_APP_PORT = 3000;
export const DEFAULT_MOCK_PORT = 4010;
const HOST = '127.0.0.1';
const PORT_SEARCH_LIMIT = 50;
const HEALTH_TIMEOUT_MS = 180_000;
const HEALTH_INTERVAL_MS = 500;
const STOP_GRACE_MS = 5000;
const TAIL_LINES = 25;

// The only variables of the calling environment that reach the app. Everything else is dropped.
const PASS_THROUGH = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TERM', 'SystemRoot', 'ComSpec', 'PATHEXT'];

export class DemoError extends Error {}

export interface DemoOptions {
  production: boolean;
  verbose: boolean;
  help: boolean;
  unknown: string[];
}

export function parseDemoArgs(argv: string[]): DemoOptions {
  const known = ['--production', '--verbose', '--help', '-h'];
  return {
    production: argv.includes('--production'),
    verbose: argv.includes('--verbose'),
    help: argv.includes('--help') || argv.includes('-h'),
    unknown: argv.filter((arg) => !known.includes(arg)),
  };
}

export const USAGE = `Usage:
  npm run demo [-- --production] [-- --verbose]

Runs the app with no .env file and no Sent account. It starts the offline mock of Sent (the same one as
npm run mock:sent) and the app with a temporary database, adds three fictional staff accounts through the app,
imports 15 fictional conversations of Maple Street Dental, lets the staff take threads and leave notes, and
posts one live WhatsApp message through the mock. Press Ctrl+C to stop both and delete the temporary files.

  --production   Run "next start" on an existing build (npm run build) instead of "next dev".
                 "npm run demo:production" builds first.
  --verbose      Show the output of the app while it runs.
  --help         Show this text.

The ports are 3000 for the app and 4010 for the mock. When one is taken, the next free port is used.
Set DEMO_APP_PORT or DEMO_MOCK_PORT to choose a port. A chosen port is never searched past: when it is taken, the demo stops.
No message is sent and nothing reaches Sent. A key set in your shell or in .env is never used.`;

// The first port from `start` up that is free and not in `taken`. `isFree` is injected so the search is testable.
export async function pickFreePort(start: number, isFree: (port: number) => Promise<boolean>, taken: readonly number[] = []): Promise<number> {
  for (let port = start; port < start + PORT_SEARCH_LIMIT && port <= 65535; port++) {
    if (taken.includes(port)) continue;
    if (await isFree(port)) return port;
  }
  throw new DemoError(`No free port found from ${start} to ${Math.min(start + PORT_SEARCH_LIMIT - 1, 65535)}. Free a port and run again.`);
}

// A port chosen with DEMO_APP_PORT or DEMO_MOCK_PORT, or null when the variable is unset or empty. Anything but a whole number from 1 to 65535 stops the demo.
export function chosenPort(env: NodeJS.ProcessEnv, name: 'DEMO_APP_PORT' | 'DEMO_MOCK_PORT'): number | null {
  const raw = env[name]?.trim();
  if (!raw) return null;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) throw new DemoError(`${name} must be a whole number from 1 to 65535, got "${raw}".`);
  return port;
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, HOST, () => server.close(() => resolve(true)));
  });
}

export interface DemoSecrets {
  sessionSecret: string;
  webhookSecret: string;
}

// The signing secret is made here at run time and shared by the mock and the app. It is not a value anyone else knows.
export function generateSecrets(random: (bytes: number) => string = (bytes) => randomBytes(bytes).toString('base64')): DemoSecrets {
  return { sessionSecret: random(48), webhookSecret: `whsec_${random(24)}` };
}

export interface DemoEnvInput extends DemoSecrets {
  appPort: number;
  mockPort: number;
  databasePath: string;
  // The calling environment. Only a short allow list of it is copied.
  base: NodeJS.ProcessEnv;
}

function passThrough(base: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of PASS_THROUGH) {
    const value = base[name];
    if (value !== undefined) out[name] = value;
  }
  return out;
}

export const appUrl = (port: number) => `http://${HOST}:${port}`;

// Every setting of the app is set here, some of them empty. Next.js fills a variable from .env only when it is
// not set at all, so an empty value here keeps a local .env out of the demo.
export function buildAppEnv(input: DemoEnvInput): Record<string, string> {
  return {
    ...passThrough(input.base),
    NEXT_TELEMETRY_DISABLED: '1',
    SENT_DM_API_KEY: MOCK_API_KEY,
    SENT_BASE_URL: `http://${HOST}:${input.mockPort}`,
    SENT_SANDBOX: 'false',
    SENT_PROFILE_ID: '',
    SENT_DM_WEBHOOK_SECRET: input.webhookSecret,
    ADMIN_USERNAME,
    ADMIN_PASSWORD: DEMO_PASSPHRASE,
    SESSION_SECRET: input.sessionSecret,
    INBOX_NAME: 'Maple Street Dental',
    PUBLIC_BASE_URL: appUrl(input.appPort),
    PORT: String(input.appPort),
    SYNC_INTERVAL_SECONDS: '5',
    SYNC_MAX_PAGES: '5',
    MAX_REPLY_CHARS: '1000',
    TRUST_PROXY: '',
    DATABASE_PATH: input.databasePath,
    DATABASE_URL: '',
    POSTGRES_URL: '',
    DATABASE_POOL_MAX: '',
    VERCEL_PROJECT_PRODUCTION_URL: '',
    RENDER_EXTERNAL_URL: '',
  };
}

const title = (thread: ThreadSummary) => `${thread.title}`.padEnd(16);

function threadLine(thread: ThreadSummary): string {
  const state = [
    thread.status === 'done' ? 'done' : 'open',
    thread.assignedTo ? `taken by ${thread.assignedTo.displayName}` : 'unassigned',
    thread.unread > 0 ? 'unread' : 'read',
    thread.optedOut ? 'opted out' : '',
    thread.blocked ? `blocked (${thread.blocked.code ?? thread.blocked.status})` : '',
    thread.whatsapp ? `WhatsApp window ${thread.whatsapp.open ? 'open' : 'closed'}` : '',
  ].filter(Boolean);
  return `    ${title(thread)} ${thread.channels.join('+').padEnd(13)} ${state.join(', ')}`;
}

export function bannerText(input: { appPort: number; mockPort: number; production: boolean; summary?: DemoSummary }): string {
  const url = appUrl(input.appPort);
  const summary = input.summary;
  const people = (summary?.people ?? []).map((p) => `    ${p.displayName.padEnd(8)} ${p.role.padEnd(6)} user name ${p.username}, password ${DEMO_PASSPHRASE}`).join('\n');
  const threads = (summary?.threads ?? []).map(threadLine).join('\n');
  const hook = summary?.webhook;
  return [
    '',
    'The demo is running.',
    '',
    `  Inbox        ${url}/sign-in`,
    `  Setup page   ${url}/setup  (admin only)`,
    `  Mock Sent    ${appUrl(input.mockPort)}  (offline stand in, no message is sent)`,
    ...(people ? ['', '  Sign in as', people] : []),
    ...(threads ? ['', `  Threads (${summary?.threads.length}), and where each one stands`, threads] : []),
    ...(hook
      ? [
          '',
          '  Webhook',
          `    The mock posted ${hook.posted} signed event${hook.posted === 1 ? '' : 's'} to the app: ${hook.answeredOk} answered 2xx, ${hook.failed} failed.`,
          `    The live WhatsApp message from Daniel Okafor arrived as source "${hook.liveMessageSource}". The rest of the conversations came from reading GET /v3/conversations.`,
        ]
      : []),
    '',
    'To send more messages through the mock, for example a text from a new number:',
    `  SENT_BASE_URL=${appUrl(input.mockPort)} npm run simulate -- inbound +12125550123 'Hello, are you open Saturday?'`,
    '',
    'The passwords and the numbers are sample values for this demo only, not secrets.',
    input.production ? 'The app runs from the production build.' : 'The app runs in development mode, so a page compiles the first time it is opened.',
    'Press Ctrl+C to stop the demo and delete its temporary files.',
    '',
  ].join('\n');
}

// A process the demo started. `stop` ends it and resolves once it has exited.
export interface Proc {
  stop(): Promise<void>;
  // Resolves with the exit code when the process ends by itself or after stop.
  exited: Promise<number | null>;
}

export interface ProcSpec {
  label: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  onLine: (line: string) => void;
}

export type StartProc = (spec: ProcSpec) => Proc;

export function startProc(spec: ProcSpec): Proc {
  const child = nodeSpawn(spec.command, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) {
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) spec.onLine(line);
    });
    stream.on('end', () => {
      if (pending) spec.onLine(pending);
    });
  }
  const exited = new Promise<number | null>((resolve) => {
    child.once('error', (err) => {
      spec.onLine(`could not start: ${err.message}`);
      resolve(null);
    });
    child.once('exit', (code) => resolve(code));
  });
  let done = false;
  void exited.then(() => {
    done = true;
  });
  return {
    exited,
    async stop() {
      if (done) return;
      child.kill('SIGTERM');
      const timer = setTimeout(() => {
        if (!done) child.kill('SIGKILL');
      }, STOP_GRACE_MS);
      await exited;
      clearTimeout(timer);
    },
  };
}

export interface HealthDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

// Polls `url` until it answers with a 2xx status, `failed` settles, or the time is up.
export async function waitUntilHealthy(url: string, deps: HealthDeps, failed: Promise<unknown>, headers: Record<string, string> = {}, timeoutMs = HEALTH_TIMEOUT_MS): Promise<'healthy' | 'failed' | 'timeout'> {
  let dead = false;
  void failed.then(() => {
    dead = true;
  });
  const deadline = deps.now() + timeoutMs;
  while (!dead) {
    try {
      const response = await deps.fetch(url, { headers, signal: AbortSignal.timeout(2000) });
      if (response.ok) return 'healthy';
    } catch {
      // Not up yet.
    }
    if (deps.now() >= deadline) return 'timeout';
    await deps.sleep(HEALTH_INTERVAL_MS);
  }
  return 'failed';
}

export interface RunningMock {
  url: string;
  close(): Promise<void>;
}

export interface DemoDeps {
  rootDir: string;
  baseEnv: NodeJS.ProcessEnv;
  startProc: StartProc;
  startMock: (options: { port: number; webhookUrl: string; webhookSecret: string }) => Promise<RunningMock>;
  makeTempDir: () => Promise<string>;
  removeDir: (dir: string) => Promise<void>;
  isPortFree: (port: number) => Promise<boolean>;
  // Adds the staff, imports the conversations, acts as each person and posts the live message.
  setup: (appUrl: string, mockUrl: string) => Promise<DemoSummary>;
  hasProductionBuild: () => boolean;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  random?: (bytes: number) => string;
  // Registers the handler for SIGINT and SIGTERM. Returns a function that removes it.
  onSignal: (handler: () => void) => () => void;
  log: (line: string) => void;
  error: (line: string) => void;
}

export function realDeps(): DemoDeps {
  const rootDir = join(dirname(new URL(import.meta.url).pathname), '..');
  return {
    rootDir,
    baseEnv: process.env,
    startProc,
    startMock: (options) => startMock({ ...options, seed: 'demo' }),
    makeTempDir: () => mkdtemp(join(tmpdir(), 'inbox-demo-')),
    removeDir: (dir) => rm(dir, { recursive: true, force: true }),
    isPortFree,
    setup: (app, mock) => runDemoSetup(app, mock, { log: console.log }),
    hasProductionBuild: () => existsSync(join(rootDir, '.next', 'BUILD_ID')),
    fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
    onSignal(handler) {
      process.on('SIGINT', handler);
      process.on('SIGTERM', handler);
      return () => {
        process.off('SIGINT', handler);
        process.off('SIGTERM', handler);
      };
    },
    log: console.log,
    error: console.error,
  };
}

// The port the person chose, which must be free, or the first free port from the default up.
async function choosePort(deps: DemoDeps, name: 'DEMO_APP_PORT' | 'DEMO_MOCK_PORT', fallback: number, taken: readonly number[]): Promise<number> {
  const chosen = chosenPort(deps.baseEnv, name);
  if (chosen === null) return pickFreePort(fallback, deps.isPortFree, taken);
  if (taken.includes(chosen) || !(await deps.isPortFree(chosen))) throw new DemoError(`${name} is ${chosen}, and that port is taken. Free it or choose another.`);
  return chosen;
}

// Returns the exit code. Resolves after a signal or when the app ends by itself, with everything cleaned up.
export async function runDemo(argv: string[], deps: DemoDeps): Promise<number> {
  const options = parseDemoArgs(argv);
  if (options.help) {
    deps.log(USAGE);
    return 0;
  }
  if (options.unknown.length > 0) {
    deps.error(`Unknown option: ${options.unknown.join(' ')}\n\n${USAGE}`);
    return 1;
  }
  if (options.production && !deps.hasProductionBuild()) {
    deps.error('There is no production build. Run "npm run build" first, or use "npm run demo:production", which builds and then starts the demo.');
    return 1;
  }

  const procs: Proc[] = [];
  let mock: RunningMock | undefined;
  let tempDir: string | undefined;
  let stopping = false;
  let stopSignal: () => void = () => {};
  const signalled = new Promise<void>((resolve) => {
    stopSignal = resolve;
  });
  const removeSignal = deps.onSignal(() => {
    if (!stopping) deps.log('\nStopping the demo.');
    stopSignal();
  });

  const cleanup = async () => {
    stopping = true;
    removeSignal();
    await Promise.all(procs.map((proc) => proc.stop()));
    if (mock) await mock.close();
    if (tempDir) await deps.removeDir(tempDir);
  };

  const tail: string[] = [];
  const onLine = (line: string) => {
    if (!line.trim()) return;
    tail.push(line);
    if (tail.length > TAIL_LINES) tail.shift();
    if (options.verbose && !stopping) deps.log(`[app] ${line}`);
  };
  const printTail = () => {
    if (tail.length > 0) deps.error(`Last output of the app:\n${tail.map((line) => `  ${line}`).join('\n')}`);
  };

  try {
    const appPort = await choosePort(deps, 'DEMO_APP_PORT', DEFAULT_APP_PORT, []);
    const mockPort = await choosePort(deps, 'DEMO_MOCK_PORT', DEFAULT_MOCK_PORT, [appPort]);
    tempDir = await deps.makeTempDir();
    const secrets = generateSecrets(deps.random);
    const input: DemoEnvInput = { ...secrets, appPort, mockPort, databasePath: join(tempDir, 'demo.db'), base: deps.baseEnv };

    deps.log(`Starting the offline mock of Sent on port ${mockPort}.`);
    mock = await deps.startMock({ port: mockPort, webhookUrl: `${appUrl(appPort)}/webhooks/sent`, webhookSecret: secrets.webhookSecret });

    deps.log(`Starting the app on port ${appPort} (${options.production ? 'next start' : 'next dev'}). The first start can take a little while.`);
    const next = join(deps.rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');
    const app = deps.startProc({
      label: 'app',
      command: process.execPath,
      args: [next, options.production ? 'start' : 'dev', '-p', String(appPort), '-H', HOST],
      cwd: deps.rootDir,
      env: buildAppEnv(input),
      onLine,
    });
    procs.push(app);

    // The app ending by itself or a signal stops the wait.
    const ended = Promise.race([app.exited.then((code) => ({ who: 'app', code })), signalled.then(() => ({ who: 'signal', code: 0 }))]);
    const health: HealthDeps = { fetch: deps.fetch, sleep: deps.sleep, now: deps.now };
    const appState = await waitUntilHealthy(`${appUrl(appPort)}/healthz`, health, ended);

    if (appState !== 'healthy') {
      const first = await Promise.race([ended, Promise.resolve(undefined)]);
      if (first?.who === 'signal') {
        await cleanup();
        return 0;
      }
      deps.error(appState === 'timeout' ? 'The demo did not become ready in time.' : 'The app stopped before the demo was ready.');
      printTail();
      if (!options.verbose) deps.error('Run again with "npm run demo -- --verbose" to see the output as it happens.');
      await cleanup();
      return 1;
    }

    deps.log('Adding three staff accounts, importing the conversations and acting as each person.');
    let summary: DemoSummary | undefined;
    try {
      summary = await deps.setup(appUrl(appPort), mock.url);
    } catch (err) {
      deps.error(`The sample data could not be created: ${err instanceof Error ? err.message : String(err)}`);
      printTail();
      await cleanup();
      return 1;
    }

    deps.log(bannerText({ appPort, mockPort, production: options.production, summary }));
    const result = await ended;
    if (result.who !== 'signal') {
      deps.error(`The app stopped unexpectedly (exit code ${result.code}).`);
      printTail();
      await cleanup();
      return 1;
    }
    await cleanup();
    return 0;
  } catch (err) {
    deps.error(err instanceof Error ? err.message : String(err));
    await cleanup();
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await runDemo(process.argv.slice(2), realDeps()));
}
