import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appUrl, buildAppEnv, generateSecrets, isPortFree, pickFreePort, startProc, waitUntilHealthy } from '../../scripts/demo';
import { MOCK_API_KEY, startMock } from '../../scripts/mock-sent';

// Starts one more copy of the app, with the settings the demo never has: no webhook secret, a key Sent does not know, no Sent at all, or a
// session secret the test knows. It prints `READY {json}` when the app answers and stops everything on SIGTERM. Used by the variants spec.
// usage: tsx e2e/support/variant.ts '{"apiKey":"wrong","mock":true,"webhookSecret":false,"publicUrl":false,"sessionSecret":"..."}'

interface Options {
  apiKey?: string;
  mock?: boolean;
  webhookSecret?: boolean;
  publicUrl?: boolean;
  sessionSecret?: string;
}

const options = JSON.parse(process.argv[2] ?? '{}') as Options;
const root = join(import.meta.dirname, '..', '..');
const appPort = await pickFreePort(5000 + Math.floor(Math.random() * 2000), isPortFree);
const mockPort = await pickFreePort(appPort + 1, isPortFree, [appPort]);
const dir = await mkdtemp(join(tmpdir(), 'inbox-variant-'));
const secrets = generateSecrets();

const mock = options.mock === false ? null : await startMock({ port: mockPort, webhookUrl: options.publicUrl === false ? undefined : `${appUrl(appPort)}/webhooks/sent`, webhookSecret: secrets.webhookSecret, seed: 'demo' });
const env = {
  ...buildAppEnv({ ...secrets, appPort, mockPort, databasePath: join(dir, 'variant.db'), base: process.env }),
  SENT_DM_API_KEY: options.apiKey ?? MOCK_API_KEY,
  ...(options.webhookSecret === false && { SENT_DM_WEBHOOK_SECRET: '' }),
  ...(options.publicUrl === false && { PUBLIC_BASE_URL: '' }),
  ...(options.sessionSecret && { SESSION_SECRET: options.sessionSecret }),
};
const app = startProc({ label: 'variant', command: process.execPath, args: [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(appPort), '-H', '127.0.0.1'], cwd: root, env, onLine: () => {} });

const stop = async () => {
  await app.stop();
  if (mock) await mock.close();
  await rm(dir, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());

const state = await waitUntilHealthy(`${appUrl(appPort)}/healthz`, { fetch, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now: Date.now }, app.exited, {}, 120_000);
if (state !== 'healthy') {
  console.error(`The variant app did not start: ${state}`);
  await stop();
}
console.log(`READY ${JSON.stringify({ app: appUrl(appPort), mock: mock?.url ?? null, token: randomBytes(2).toString('hex') })}`);
