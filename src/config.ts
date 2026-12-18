const PLACEHOLDER_PREFIX = 'change-me';

export interface Config {
  port: number;
  sentApiKeySet: boolean;
  // Every signing secret that may sign a webhook. More than one while a secret is being rotated.
  webhookSecrets: string[];
  sandbox: boolean;
  // When set, every read and send is made as this sender profile (the x-profile-id header) and only its events are applied.
  profileId: string;
  adminUsername: string;
  adminPassword: string;
  sessionSecret: string;
  inboxName: string;
  databasePath: string;
  databaseUrl: string;
  databasePoolMax: number;
  trustProxy: boolean | number | string;
  publicBaseUrl: string;
  // A read of GET /v3/conversations is started at most this often when the thread list is read.
  syncIntervalSeconds: number;
  // Pages of 100 messages one read of GET /v3/conversations may fetch.
  syncMaxPages: number;
  maxReplyChars: number;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'));
  }
}

export const VERCEL_DATABASE_MESSAGE =
  'Cannot start: Vercel does not keep files between requests, so set DATABASE_URL to a Postgres database, for example one from the Vercel Storage tab.';

export const SYNC_PAGE_SIZE = 100;
const MAX_NAME = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Problems that do not stop the app but are worth showing at startup.
export function configWarnings(config: Pick<Config, 'webhookSecrets' | 'adminPassword' | 'publicBaseUrl'>): string[] {
  const warnings: string[] = [];
  if (config.webhookSecrets.length === 0) warnings.push('SENT_DM_WEBHOOK_SECRET is not set, so webhooks are rejected with 503 until it is. The inbox still fills from GET /v3/conversations.');
  if (!config.publicBaseUrl) warnings.push('PUBLIC_BASE_URL is not set, so the page for setup cannot show the webhook address that Sent should post to.');
  if (config.adminPassword.length < 12) warnings.push('ADMIN_PASSWORD is shorter than 12 characters. A longer passphrase is safer.');
  return warnings;
}

const PUBLIC_BASE_URL_HINT =
  'PUBLIC_BASE_URL must be an https:// address such as https://inbox.example.com, without credentials, query or fragment. http:// is accepted only for localhost';

function parsePublicBaseUrl(raw: string | undefined, problems: string[]): string {
  if (raw === undefined) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    problems.push(PUBLIC_BASE_URL_HINT);
    return '';
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const schemeOk = url.protocol === 'https:' || (url.protocol === 'http:' && local);
  if (!schemeOk || url.username || url.password || url.search || url.hash) {
    problems.push(PUBLIC_BASE_URL_HINT);
    return '';
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export const webhookUrlFor = (publicBaseUrl: string): string => `${publicBaseUrl}/webhooks/sent`;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const value = (name: string) => env[name]?.trim() || undefined;

  const required = (name: string, hint: string) => {
    const found = value(name) ?? '';
    if (!found) problems.push(`${name} is not set. ${hint}`);
    return found;
  };

  const integer = (name: string, fallback: number, min: number, max: number) => {
    const raw = value(name);
    if (raw === undefined) return fallback;
    const parsed = Number(raw);
    if (!/^\d+$/.test(raw) || parsed < min || parsed > max) {
      problems.push(`${name} must be a whole number between ${min} and ${max}, got "${raw}"`);
      return fallback;
    }
    return parsed;
  };

  const sentApiKey = required('SENT_DM_API_KEY', 'Create an organization key at https://app.sent.dm/dashboard/api-keys');
  const adminPassword = required('ADMIN_PASSWORD', 'It is the password of the first admin account, at least 10 characters');
  if (adminPassword && adminPassword.length < 10) problems.push('ADMIN_PASSWORD must be at least 10 characters');
  if (adminPassword.toLowerCase().startsWith(PLACEHOLDER_PREFIX)) problems.push('ADMIN_PASSWORD is still the example value from .env.example. Choose your own password');

  const adminUsername = (value('ADMIN_USERNAME') ?? 'admin').toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(adminUsername)) problems.push('ADMIN_USERNAME must be 2 to 32 characters: lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit');

  const sessionSecret = required('SESSION_SECRET', 'Generate one with: openssl rand -base64 48');
  if (sessionSecret && sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters, for example the output of: openssl rand -base64 48');
  if (sessionSecret.toLowerCase().startsWith(PLACEHOLDER_PREFIX)) problems.push('SESSION_SECRET is still the example value from .env.example. Generate one with: openssl rand -base64 48');

  const profileId = value('SENT_PROFILE_ID') ?? '';
  if (profileId && !UUID.test(profileId)) problems.push('SENT_PROFILE_ID must be the id (a UUID) of a sender profile of your organization');

  const inboxName = value('INBOX_NAME') ?? 'Maple Street Dental';
  if (inboxName.length > MAX_NAME) problems.push(`INBOX_NAME must be ${MAX_NAME} characters or fewer`);

  const port = integer('PORT', 3000, 1, 65535);
  const syncIntervalSeconds = integer('SYNC_INTERVAL_SECONDS', 60, 5, 86_400);
  const syncMaxPages = integer('SYNC_MAX_PAGES', 5, 1, 100);
  const maxReplyChars = integer('MAX_REPLY_CHARS', 1000, 1, 4000);

  const databaseUrl = value('DATABASE_URL') ?? value('POSTGRES_URL') ?? '';
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push('DATABASE_URL must be a Postgres connection string that starts with postgres:// or postgresql://');
  if (env.VERCEL && !databaseUrl) problems.push(VERCEL_DATABASE_MESSAGE);

  // Vercel gives the production domain of the project and Render the onrender.com address of the service. A setting of
  // PUBLIC_BASE_URL wins over both, which is how a custom domain is used.
  const vercelAddress = value('VERCEL_PROJECT_PRODUCTION_URL');
  const hostAddress = vercelAddress ? `https://${vercelAddress}` : value('RENDER_EXTERNAL_URL');
  const publicBaseUrl = parsePublicBaseUrl(value('PUBLIC_BASE_URL') ?? hostAddress, problems);
  const databasePoolMax = integer('DATABASE_POOL_MAX', env.VERCEL ? 3 : 5, 1, 50);

  const proxy = value('TRUST_PROXY') ?? '';
  const trustProxy: boolean | number | string = proxy === '' || proxy === 'false' ? false : proxy === 'true' ? true : /^\d+$/.test(proxy) ? Number(proxy) : proxy;

  const webhookSecrets = (value('SENT_DM_WEBHOOK_SECRET') ?? '')
    .split(',')
    .map((secret) => secret.trim())
    .filter((secret) => secret !== '');

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    port,
    sentApiKeySet: sentApiKey !== '',
    webhookSecrets,
    sandbox: value('SENT_SANDBOX') === 'true',
    profileId: profileId.toLowerCase(),
    adminUsername,
    adminPassword,
    sessionSecret,
    inboxName,
    databasePath: value('DATABASE_PATH') ?? './data/inbox.db',
    databaseUrl,
    databasePoolMax,
    trustProxy,
    publicBaseUrl,
    syncIntervalSeconds,
    syncMaxPages,
    maxReplyChars,
  };
}
