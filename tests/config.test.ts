import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { SENT_MAX_RETRIES, SENT_TIMEOUT_MS } from '../src/bootstrap';
import { ConfigError, configWarnings, loadConfig, VERCEL_DATABASE_MESSAGE } from '../src/config';

const valid = { SENT_DM_API_KEY: 'k', ADMIN_PASSWORD: 'a-long-enough-passphrase', SESSION_SECRET: 's'.repeat(40) };
const problemsOf = (env: Record<string, string>) => {
  try {
    loadConfig({ ...valid, ...env });
    return [];
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
};

describe('loadConfig', () => {
  test('the defaults', () => {
    const config = loadConfig(valid);
    assert.equal(config.adminUsername, 'admin');
    assert.equal(config.sandbox, false);
    assert.equal(config.syncIntervalSeconds, 60);
    assert.equal(config.syncMaxPages, 5);
    assert.equal(config.maxReplyChars, 1000);
    assert.equal(config.databasePath, './data/inbox.db');
    assert.deepEqual(config.webhookSecrets, []);
    assert.equal(config.inboxName, 'Maple Street Dental');
  });

  test('every missing required setting is named at once', () => {
    const problems = (() => {
      try {
        loadConfig({});
        return [];
      } catch (err) {
        return (err as ConfigError).problems;
      }
    })();
    assert.equal(problems.length, 3);
    assert.ok(problems.some((p) => p.startsWith('SENT_DM_API_KEY')));
    assert.ok(problems.some((p) => p.startsWith('ADMIN_PASSWORD')));
    assert.ok(problems.some((p) => p.startsWith('SESSION_SECRET')));
  });

  test('example values and short secrets are refused', () => {
    assert.match(problemsOf({ ADMIN_PASSWORD: 'change-me-before-first-use' })[0] ?? '', /example value/);
    assert.match(problemsOf({ SESSION_SECRET: 'change-me-run-openssl-rand-base64-48-again-please' })[0] ?? '', /example value/);
    assert.match(problemsOf({ ADMIN_PASSWORD: 'short' })[0] ?? '', /at least 10/);
    assert.match(problemsOf({ SESSION_SECRET: 'short' })[0] ?? '', /at least 32/);
  });

  test('numbers are checked', () => {
    assert.match(problemsOf({ SYNC_INTERVAL_SECONDS: '1' })[0] ?? '', /between 5 and 86400/);
    assert.match(problemsOf({ SYNC_MAX_PAGES: 'many' })[0] ?? '', /whole number/);
    assert.match(problemsOf({ MAX_REPLY_CHARS: '0' })[0] ?? '', /between 1 and 4000/);
    assert.match(problemsOf({ PORT: '70000' })[0] ?? '', /PORT/);
  });

  test('the sandbox is on only for the text true', () => {
    assert.equal(loadConfig({ ...valid, SENT_SANDBOX: 'true' }).sandbox, true);
    assert.equal(loadConfig({ ...valid, SENT_SANDBOX: 'TRUE' }).sandbox, false);
    assert.equal(loadConfig({ ...valid, SENT_SANDBOX: '1' }).sandbox, false);
  });

  test('the admin user name and the sender profile are checked', () => {
    assert.match(problemsOf({ ADMIN_USERNAME: 'Bad Name' })[0] ?? '', /ADMIN_USERNAME/);
    assert.equal(loadConfig({ ...valid, ADMIN_USERNAME: 'Owner' }).adminUsername, 'owner');
    assert.match(problemsOf({ SENT_PROFILE_ID: 'not-a-uuid' })[0] ?? '', /SENT_PROFILE_ID/);
    assert.equal(loadConfig({ ...valid, SENT_PROFILE_ID: 'A1B2C3D4-9DAD-41D1-8AA4-00C04FD430C9' }).profileId, 'a1b2c3d4-9dad-41d1-8aa4-00c04fd430c9');
  });

  test('webhook secrets are a comma separated list', () => {
    assert.deepEqual(loadConfig({ ...valid, SENT_DM_WEBHOOK_SECRET: ' one , two ,, ' }).webhookSecrets, ['one', 'two']);
  });

  test('the public address must be https, or http on localhost, with nothing else in it', () => {
    assert.equal(loadConfig({ ...valid, PUBLIC_BASE_URL: 'https://inbox.example.com/' }).publicBaseUrl, 'https://inbox.example.com');
    assert.equal(loadConfig({ ...valid, PUBLIC_BASE_URL: 'http://localhost:3000' }).publicBaseUrl, 'http://localhost:3000');
    for (const bad of ['http://inbox.example.com', 'https://user:pass@inbox.example.com', 'https://inbox.example.com/?a=1', 'inbox.example.com']) assert.match(problemsOf({ PUBLIC_BASE_URL: bad })[0] ?? '', /PUBLIC_BASE_URL/, bad);
  });

  test('Render and Vercel say where the app is, and PUBLIC_BASE_URL wins', () => {
    assert.equal(loadConfig({ ...valid, RENDER_EXTERNAL_URL: 'https://inbox.onrender.com' }).publicBaseUrl, 'https://inbox.onrender.com');
    assert.equal(loadConfig({ ...valid, VERCEL_PROJECT_PRODUCTION_URL: 'inbox.vercel.app', DATABASE_URL: 'postgres://u:p@h/db', VERCEL: '1' }).publicBaseUrl, 'https://inbox.vercel.app');
    assert.equal(loadConfig({ ...valid, RENDER_EXTERNAL_URL: 'https://inbox.onrender.com', PUBLIC_BASE_URL: 'https://inbox.example.com' }).publicBaseUrl, 'https://inbox.example.com');
  });

  test('Vercel needs Postgres, and the URL must be a Postgres one', () => {
    assert.ok(problemsOf({ VERCEL: '1' }).includes(VERCEL_DATABASE_MESSAGE));
    assert.equal(loadConfig({ ...valid, VERCEL: '1', POSTGRES_URL: 'postgres://u:p@h/db' }).databaseUrl, 'postgres://u:p@h/db');
    assert.equal(loadConfig({ ...valid, VERCEL: '1', POSTGRES_URL: 'postgres://u:p@h/db' }).databasePoolMax, 3);
    assert.match(problemsOf({ DATABASE_URL: 'mysql://x' })[0] ?? '', /Postgres/);
  });

  test('TRUST_PROXY', () => {
    assert.equal(loadConfig(valid).trustProxy, false);
    assert.equal(loadConfig({ ...valid, TRUST_PROXY: '2' }).trustProxy, 2);
    assert.equal(loadConfig({ ...valid, TRUST_PROXY: 'true' }).trustProxy, true);
  });

  test('warnings do not stop the app', () => {
    const warnings = configWarnings({ webhookSecrets: [], adminPassword: 'short-pass', publicBaseUrl: '' });
    assert.equal(warnings.length, 3);
    assert.equal(configWarnings({ webhookSecrets: ['x'], adminPassword: 'x'.repeat(12), publicBaseUrl: 'https://a.example' }).length, 0);
  });
});

describe('how long a request waits for Sent', () => {
  test('every try of a request, and the pauses between them, fit inside the time the host gives the route', () => {
    const route = readFileSync(new URL('../app/api/[...path]/route.ts', import.meta.url), 'utf8');
    const allowedMs = Number(/maxDuration = (\d+)/.exec(route)?.[1]) * 1000;
    assert.ok(allowedMs > 0, 'the route sets maxDuration');
    const pausesMs = SENT_MAX_RETRIES * 1000;
    assert.ok(SENT_TIMEOUT_MS * (SENT_MAX_RETRIES + 1) + pausesMs < allowedMs, `${SENT_TIMEOUT_MS} ms for ${SENT_MAX_RETRIES + 1} tries does not fit in ${allowedMs} ms`);
  });
});
