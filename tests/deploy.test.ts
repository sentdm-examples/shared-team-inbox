import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

// The deploy files cannot be run in a test, so these pin what the hosts read: the Render blueprint, the Dockerfile that Render builds,
// vercel.json, .env.example and the two buttons of the README. The blueprint was also validated against Render's published JSON schema
// once, by hand, with 0 errors.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

interface EnvVar {
  key: string;
  value?: string;
  sync?: boolean;
  generateValue?: boolean;
  fromDatabase?: { name: string; property: string };
}
interface Blueprint {
  databases: { name: string; plan: string; ipAllowList?: unknown[] }[];
  services: { type: string; name: string; runtime: string; plan: string; healthCheckPath: string; disk?: unknown; envVars: EnvVar[] }[];
}

const blueprint = parse(read('render.yaml')) as Blueprint;
const service = blueprint.services[0]!;
const env = (key: string) => service.envVars.find((entry) => entry.key === key);

// Plan ids that Render's Blueprint docs and schema list for a web service and for a database on 2026-12-18, without the free plans.
const WEB_PLANS = ['0.5c-512mb', '1c-2g', '2c-4g', '2c-8g', '2c-16g', '4c-8g', '4c-16g', '4c-32g', '8c-16g', '8c-32g', '8c-64g'];
const DATABASE_PLANS = ['0.1c-256mb', '0.5c-1g', '1c-2g', '1c-4g', '2c-4g', '2c-8g', '2c-16g', '4c-16g', '4c-32g', '8c-32g', '8c-64g'];

test('the blueprint is one Docker web service with the health check the app serves', () => {
  assert.equal(blueprint.services.length, 1);
  assert.equal(service.type, 'web');
  assert.equal(service.runtime, 'docker');
  assert.equal(service.healthCheckPath, '/healthz');
  assert.ok(existsSync(new URL('../app/healthz/route.ts', import.meta.url)));
  assert.equal(service.disk, undefined, 'Postgres holds the data, so no disk');
});

test('the plans are paid plans that exist, because a free database expires after 30 days and a free web service sleeps', () => {
  assert.ok(WEB_PLANS.includes(service.plan), service.plan);
  assert.equal(blueprint.databases.length, 1);
  assert.ok(DATABASE_PLANS.includes(blueprint.databases[0]!.plan), blueprint.databases[0]!.plan);
  assert.notEqual(service.plan, 'free');
  assert.notEqual(blueprint.databases[0]!.plan, 'free');
});

test('the database is reached over the private network and its address is DATABASE_URL', () => {
  const database = blueprint.databases[0]!;
  assert.deepEqual(database.ipAllowList, []);
  assert.deepEqual(env('DATABASE_URL')?.fromDatabase, { name: database.name, property: 'connectionString' });
});

test('the secrets are asked for or generated and never written into the file', () => {
  for (const key of ['SENT_DM_API_KEY', 'SENT_DM_WEBHOOK_SECRET', 'ADMIN_PASSWORD']) {
    assert.equal(env(key)?.sync, false, key);
    assert.equal(env(key)?.value, undefined, key);
  }
  assert.equal(env('SESSION_SECRET')?.generateValue, true);
  assert.equal(env('SESSION_SECRET')?.value, undefined);
});

test('a first deploy is sandbox, behind one proxy, on the port the image listens on', () => {
  assert.equal(env('SENT_SANDBOX')?.value, 'true');
  assert.equal(env('TRUST_PROXY')?.value, '1');
  assert.ok(env('INBOX_NAME')?.value);
  const imagePort = /ENV[^\n]*\bPORT=(\d+)/.exec(read('Dockerfile'))?.[1] ?? /^\s+PORT=(\d+)/m.exec(read('Dockerfile'))?.[1];
  assert.ok(imagePort);
  assert.equal(env('PORT')?.value, imagePort);
  assert.match(read('Dockerfile'), new RegExp(`EXPOSE ${imagePort}`));
});

test('PUBLIC_BASE_URL is left to the app, which reads RENDER_EXTERNAL_URL', () => {
  assert.equal(env('PUBLIC_BASE_URL'), undefined);
  assert.match(read('src/config.ts'), /RENDER_EXTERNAL_URL/);
});

test('every variable of the blueprint is one the app reads', () => {
  const source = read('src/config.ts');
  for (const { key } of service.envVars) assert.ok(source.includes(`'${key}'`), key);
});

test('.env.example lists every variable that src/config.ts reads, and its secrets are placeholders', () => {
  const source = read('src/config.ts');
  const example = read('.env.example');
  const names = new Set([...source.matchAll(/(?:value|required|integer)\(\s*'([A-Z][A-Z0-9_]+)'/g)].map((match) => match[1] as string));
  for (const name of ['SENT_DM_API_KEY', 'SENT_DM_WEBHOOK_SECRET', 'SENT_SANDBOX', 'RENDER_EXTERNAL_URL', 'POSTGRES_URL', 'VERCEL_PROJECT_PRODUCTION_URL']) {
    assert.ok(source.includes(`'${name}'`) || source.includes(name), `${name} is no longer read: fix this test`);
  }
  assert.ok(names.size >= 15, `found only ${names.size} variables in config.ts`);
  // Variables the hosts set for the app are not settings to copy into .env.
  const setByHosts = new Set(['VERCEL_PROJECT_PRODUCTION_URL', 'RENDER_EXTERNAL_URL', 'POSTGRES_URL']);
  for (const name of names) {
    if (setByHosts.has(name)) continue;
    assert.match(example, new RegExp(`^#? ?${name}=`, 'm'), `${name} is missing from .env.example`);
  }
  assert.match(example, /^ADMIN_PASSWORD=change-me/m);
  assert.match(example, /^SESSION_SECRET=change-me/m);
  assert.match(example, /^SENT_SANDBOX=true$/m);
});

test('the Dockerfile makes /app readable for the node user, because COPY keeps the modes of the checkout', () => {
  const docker = read('Dockerfile');
  assert.match(docker, /chmod -R a\+rX \/app/);
  assert.match(docker, /HEALTHCHECK[^\n]*\/healthz/);
  assert.match(docker, /ENTRYPOINT \["\.\/docker-entrypoint\.sh"\]/);
  assert.match(read('docker-entrypoint.sh'), /exec runuser -u node --/);
  assert.ok(docker.indexOf('chmod -R a+rX /app') > docker.lastIndexOf('COPY '), 'the chmod has to come after the last COPY');
});

test('vercel.json names Next.js as the framework, because render.yaml makes the Vercel CLI pick the services preset, and has no functions key', () => {
  const vercel = JSON.parse(read('vercel.json')) as Record<string, unknown>;
  assert.ok(existsSync(new URL('../render.yaml', import.meta.url)));
  assert.equal(vercel.framework, 'nextjs');
  assert.equal('functions' in vercel, false);
  assert.equal('services' in vercel, false);
  assert.deepEqual(vercel.regions, ['iad1']);
});

// The README is written after the deploy files, so these checks wait for it.
const REPOSITORY = 'https://github.com/sentdm-examples/shared-team-inbox';
const hasReadme = existsSync(new URL('../README.md', import.meta.url));
const skip = hasReadme ? false : 'README.md does not exist yet, so its deploy buttons cannot be checked';
const readme = hasReadme ? read('README.md') : '';
const hrefs = [...readme.matchAll(/<a href="(https:\/\/(?:render\.com|vercel\.com)[^"]+)"/g)].map((match) => match[1] as string);
const vercelButton = () => new URL(hrefs.find((href) => href.startsWith('https://vercel.com/new/clone')) as string);

test('the README has one Render button and one Vercel button, both for this repository', { skip }, () => {
  assert.equal(hrefs.length, 2);
  const render = hrefs.find((href) => href.startsWith('https://render.com/deploy'));
  assert.equal(render, `https://render.com/deploy?repo=${REPOSITORY}`);
  const vercel = vercelButton();
  assert.equal(vercel.searchParams.get('repository-url'), REPOSITORY);
  assert.equal(vercel.searchParams.get('project-name'), 'shared-team-inbox');
  assert.equal(vercel.searchParams.get('repository-name'), 'shared-team-inbox');
});

test('the Vercel button asks for what the app needs first and gets Postgres from the Neon integration', { skip }, () => {
  const url = vercelButton();
  const asked = (url.searchParams.get('env') ?? '').split(',');
  assert.deepEqual(asked, ['SENT_DM_API_KEY', 'ADMIN_PASSWORD', 'SESSION_SECRET', 'SENT_SANDBOX']);
  assert.ok(!asked.includes('SENT_DM_WEBHOOK_SECRET'), 'the webhook secret exists only after the first deploy');
  assert.ok(!asked.includes('DATABASE_URL'), 'the Neon integration provides the database address');
  const source = read('src/config.ts');
  for (const key of asked) assert.ok(source.includes(`'${key}'`), key);
  assert.match(source, /POSTGRES_URL/);
  assert.deepEqual(JSON.parse(url.searchParams.get('stores') ?? '[]'), [{ type: 'integration', integrationSlug: 'neon', productSlug: 'neon' }]);
  assert.ok((url.searchParams.get('envDescription') ?? '').length > 40);
});

test('the env link of the Vercel button points at a heading that exists', { skip }, () => {
  const link = new URL(vercelButton().searchParams.get('envLink') as string);
  assert.equal(link.origin + link.pathname, `${REPOSITORY}/blob/main/docs/going-live.md`);
  assert.match(read('docs/going-live.md'), new RegExp(`^### ${link.hash.slice(1)}$`, 'im'));
});
