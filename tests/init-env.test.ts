import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { buildEnvText, InitError, nextSteps, run } from '../scripts/init-env';
import { loadConfig } from '../src/config';

// A template with the shape of .env.example, kept here so the test does not depend on that file's wording.
const TEMPLATE = `# Sent
SENT_DM_API_KEY=
SENT_SANDBOX=true
SENT_DM_WEBHOOK_SECRET=
# Team
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change-me-to-a-long-passphrase
SESSION_SECRET=change-me-generate-with-openssl
PUBLIC_BASE_URL=
INBOX_NAME=Maple Street Dental
`;
const random = (bytes: number) => `Rand${'0123456789'.repeat(10)}`.slice(0, bytes + 4);
const line = (text: string, key: string) => new RegExp(`^${key}=(.*)$`, 'm').exec(text)?.[1];

describe('buildEnvText', () => {
  test('generates the secrets, leaves the key and webhook secret empty and turns sandbox on', () => {
    const result = buildEnvText(TEMPLATE, { live: false, random });
    assert.equal(line(result.text, 'SENT_DM_API_KEY'), '');
    assert.equal(line(result.text, 'SENT_SANDBOX'), 'true');
    assert.equal(line(result.text, 'SENT_DM_WEBHOOK_SECRET'), '');
    assert.equal(line(result.text, 'SESSION_SECRET')?.length, 52);
    assert.equal(line(result.text, 'ADMIN_PASSWORD')?.length, 24);
    assert.doesNotMatch(result.text, /change-me/);
    assert.deepEqual(result.generated, ['ADMIN_PASSWORD', 'SESSION_SECRET']);
    assert.deepEqual(result.empty, ['SENT_DM_API_KEY', 'PUBLIC_BASE_URL', 'SENT_DM_WEBHOOK_SECRET']);
  });

  test('keeps the comments and the other settings of the template', () => {
    const { text } = buildEnvText(TEMPLATE, { live: false, random });
    assert.match(text, /^# Sent$/m);
    assert.equal(line(text, 'INBOX_NAME'), 'Maple Street Dental');
  });

  test('writes the given values and --live turns sandbox off', () => {
    const result = buildEnvText(TEMPLATE, { apiKey: 'sk_test_value', publicUrl: 'https://inbox.example.com/', databaseUrl: 'postgres://user:pw@db.example.com/app?sslmode=require', live: true, random });
    assert.equal(line(result.text, 'SENT_DM_API_KEY'), 'sk_test_value');
    assert.equal(line(result.text, 'SENT_SANDBOX'), 'false');
    assert.equal(line(result.text, 'PUBLIC_BASE_URL'), 'https://inbox.example.com');
    assert.equal(line(result.text, 'DATABASE_URL'), 'postgres://user:pw@db.example.com/app?sslmode=require');
    assert.deepEqual(result.empty, ['SENT_DM_WEBHOOK_SECRET']);
  });

  test('the generated file is a valid configuration', () => {
    const { text } = buildEnvText(TEMPLATE, { apiKey: 'sk_test_value', live: false });
    const env: Record<string, string> = {};
    for (const [, key, value] of text.matchAll(/^([A-Z_]+)=(.*)$/gm)) env[key as string] = (value as string).replace(/^'|'$/g, '');
    const config = loadConfig(env);
    assert.equal(config.sandbox, true);
    assert.equal(config.adminPassword.length, 24);
    assert.equal(config.sessionSecret.length >= 32, true);
  });

  test('rejects an address that is not https and a database url that is not Postgres', () => {
    assert.throws(() => buildEnvText(TEMPLATE, { publicUrl: 'http://inbox.example.com', live: false }), InitError);
    assert.throws(() => buildEnvText(TEMPLATE, { publicUrl: 'not a url', live: false }), InitError);
    assert.throws(() => buildEnvText(TEMPLATE, { databaseUrl: 'mysql://x', live: false }), InitError);
    assert.equal(line(buildEnvText(TEMPLATE, { publicUrl: 'http://localhost:3000', live: false, random }).text, 'PUBLIC_BASE_URL'), 'http://localhost:3000');
  });

  test('two runs generate different secrets', () => {
    const one = buildEnvText(TEMPLATE, { live: false });
    const two = buildEnvText(TEMPLATE, { live: false });
    assert.notEqual(line(one.text, 'SESSION_SECRET'), line(two.text, 'SESSION_SECRET'));
    assert.notEqual(line(one.text, 'ADMIN_PASSWORD'), line(two.text, 'ADMIN_PASSWORD'));
  });
});

describe('nextSteps', () => {
  test('asks for the key only when it is empty and mentions sandbox only when it is on', () => {
    assert.ok(nextSteps({ empty: ['SENT_DM_API_KEY'] }, false).some((step) => /Set SENT_DM_API_KEY/.test(step)));
    assert.ok(!nextSteps({ empty: [] }, true).some((step) => /Set SENT_DM_API_KEY|Sandbox/.test(step)));
    assert.ok(nextSteps({ empty: [] }, false).some((step) => /Sandbox mode is on/.test(step)));
  });
});

describe('run', () => {
  const rootWithTemplate = () => {
    const root = mkdtempSync(join(tmpdir(), 'init-'));
    writeFileSync(join(root, '.env.example'), TEMPLATE);
    return root;
  };
  const capture = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, deps: { log: (l: string) => out.push(l), error: (l: string) => err.push(l) } };
  };

  test('writes .env with owner-only permissions, never prints a secret and reads the key from the shell', () => {
    const root = rootWithTemplate();
    const { out, deps } = capture();
    assert.equal(run([], { SENT_DM_API_KEY: 'sk_test_shell_key' }, { ...deps, root, random }), 0);
    const text = readFileSync(join(root, '.env'), 'utf8');
    assert.equal(line(text, 'SENT_DM_API_KEY'), 'sk_test_shell_key');
    assert.equal(statSync(join(root, '.env')).mode & 0o777, 0o600);
    const printed = out.join('\n');
    assert.ok(!printed.includes('sk_test_shell_key'));
    assert.ok(!printed.includes(line(text, 'ADMIN_PASSWORD') as string));
    assert.ok(!printed.includes(line(text, 'SESSION_SECRET') as string));
  });

  test('refuses to overwrite .env without --force', () => {
    const root = rootWithTemplate();
    writeFileSync(join(root, '.env'), 'KEEP=1\n');
    const { err, deps } = capture();
    assert.equal(run([], {}, { ...deps, root }), 1);
    assert.match(err.join('\n'), /already exists/);
    assert.equal(readFileSync(join(root, '.env'), 'utf8'), 'KEEP=1\n');
    assert.equal(run(['--force'], {}, { ...capture().deps, root, random }), 0);
    assert.notEqual(readFileSync(join(root, '.env'), 'utf8'), 'KEEP=1\n');
  });

  test('reports a missing template, an unknown flag and a bad address with exit code 1', () => {
    const empty = mkdtempSync(join(tmpdir(), 'init-'));
    mkdirSync(join(empty, 'x'));
    assert.equal(run([], {}, { ...capture().deps, root: empty }), 1);
    const root = rootWithTemplate();
    assert.equal(run(['--nope'], {}, { ...capture().deps, root }), 1);
    const bad = capture();
    assert.equal(run(['--public-url', 'http://inbox.example.com'], {}, { ...bad.deps, root }), 1);
    assert.match(bad.err.join('\n'), /https/);
  });

  test('--help prints the usage and writes nothing', () => {
    const root = rootWithTemplate();
    const { out, deps } = capture();
    assert.equal(run(['--help'], {}, { ...deps, root }), 0);
    assert.match(out.join('\n'), /Usage/);
    assert.throws(() => readFileSync(join(root, '.env')));
  });
});
