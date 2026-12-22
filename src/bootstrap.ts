import SentDm from '@sentdm/sentdm';
import { type Account, createAccount } from './account';
import { type Api, createApi, type RouteInfo } from './api';
import { type Config, ConfigError, configWarnings, loadConfig, VERCEL_DATABASE_MESSAGE } from './config';
import { errorMessage } from './errors';
import { createInbox, type Inbox } from './inbox';
import { createSent, type Sent } from './sent';
import { createSessionCodec, type SessionCodec } from './sessions';
import { createSetup } from './setup';
import { openStore, type Store } from './store';
import { createSyncer, type Syncer } from './sync';
import { createUsers, type Users } from './users';
import { createWebhook } from './webhook';

// A reply waits for Sent, and the host gives the route 30 seconds (maxDuration in app/api/[...path]/route.ts). One try may take 10 seconds
// and the client makes at most two, so a send that Sent never answers ends in about 21 seconds, with an error, and the person can send again:
// the request id is the idempotency key, so Sent answers with the message it already took. With the client's own defaults, 15 seconds and two
// retries, it took up to 47 seconds and the host stopped the route first.
export const SENT_TIMEOUT_MS = 10_000;
export const SENT_MAX_RETRIES = 1;

export class StartupError extends Error {}

export interface Runtime {
  config: Config;
  store: Store;
  sent: Sent;
  account: Account;
  syncer: Syncer;
  inbox: Inbox;
  users: Users;
  sessions: SessionCodec;
  api: Api;
  routes: RouteInfo[];
  webhook: (req: Request) => Promise<Response>;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  try {
    return loadConfig(env);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    const problems = err.problems.map((p) => `  - ${p}`).join('\n');
    throw new StartupError(`Cannot start, fix the configuration:\n${problems}\n\nSee .env.example for every setting.`);
  }
}

export function startupNotices(config: Config): string[] {
  const notices = configWarnings(config).map((warning) => `Warning: ${warning}`);
  if (config.sandbox) notices.push('Sandbox mode is on: replies are checked by Sent and nothing is delivered. Set SENT_SANDBOX=false to send real messages.');
  return notices;
}

export async function createRuntime(env: NodeJS.ProcessEnv = process.env): Promise<Runtime> {
  const config = readConfig(env);
  if (env.VERCEL && !config.databaseUrl) throw new StartupError(VERCEL_DATABASE_MESSAGE);

  let store: Store;
  try {
    store = await openStore(config);
  } catch (err) {
    const target = config.databaseUrl ? 'DATABASE_URL' : config.databasePath;
    throw new StartupError(`Cannot open the database at ${target}: ${errorMessage(err)}. Check the setting and that the database is reachable and writable.`);
  }

  for (const notice of startupNotices(config)) console.warn(notice);

  const sent = createSent(config, new SentDm({ apiKey: env.SENT_DM_API_KEY, timeout: SENT_TIMEOUT_MS, maxRetries: SENT_MAX_RETRIES }));
  const now = Date.now;
  const users = createUsers({ store, now });
  if (await users.seedAdmin(config)) console.warn(`Created the first admin account "${config.adminUsername}" from ADMIN_PASSWORD. Change the password after the first sign in.`);

  const account = createAccount({ config, sent });
  const syncer = createSyncer({ store, sent, config, now });
  const inbox = createInbox({ store, sent, syncer, config, now });
  const setup = createSetup({ sent, account, store, syncer, config, now });
  const { api, routes } = createApi({ store, inbox, users, setup, config, now });
  return {
    config,
    store,
    sent,
    account,
    syncer,
    inbox,
    users,
    sessions: createSessionCodec(config.sessionSecret),
    api,
    routes,
    webhook: createWebhook({ store, account, config, now }),
  };
}
