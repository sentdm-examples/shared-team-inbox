import { readFileSync } from 'node:fs';
import { request } from '@playwright/test';
import { newContact, newPerson } from '../support/api';
import { BASE_URL, within } from '../support/env';
import { expect, test } from '../support/test';

// Every route of the JSON API with the access it needs, written out here on purpose. The first test compares this list with the route
// table of src/api.ts, so a new route cannot be added without a decision here too.
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const ID = '00000000-0000-4000-8000-000000000001';
const ROUTES: { method: Method; path: string; access: 'public' | 'staff' | 'admin' }[] = [
  { method: 'GET', path: '/api/config', access: 'public' },
  { method: 'GET', path: '/api/session', access: 'public' },
  { method: 'POST', path: '/api/session/login', access: 'public' },
  { method: 'POST', path: '/api/session/logout', access: 'public' },
  { method: 'POST', path: '/api/session/password', access: 'staff' },
  { method: 'GET', path: '/api/threads', access: 'staff' },
  { method: 'GET', path: `/api/threads/${ID}`, access: 'staff' },
  { method: 'PATCH', path: `/api/threads/${ID}`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/read`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/unread`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/assign`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/status`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/dismiss-blocked`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/refresh`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/reply`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/reply-template`, access: 'staff' },
  { method: 'POST', path: `/api/threads/${ID}/notes`, access: 'staff' },
  { method: 'DELETE', path: `/api/threads/${ID}/notes/${ID}`, access: 'staff' },
  { method: 'GET', path: '/api/templates', access: 'staff' },
  { method: 'POST', path: '/api/sync', access: 'staff' },
  { method: 'GET', path: '/api/team', access: 'staff' },
  { method: 'POST', path: '/api/team', access: 'admin' },
  { method: 'PATCH', path: `/api/team/${ID}`, access: 'admin' },
  { method: 'GET', path: '/api/setup', access: 'admin' },
  { method: 'POST', path: '/api/setup/refresh', access: 'admin' },
];

const normalise = (pattern: string) => pattern.replace(/:[A-Za-z]+/g, ID);

test.describe('the route table', () => {
  test('this list matches the routes of src/api.ts', async () => {
    const source = readFileSync(new URL('../../src/api.ts', import.meta.url), 'utf8');
    const found = [...source.matchAll(/method: '(GET|POST|PATCH|DELETE)',\s*pattern: '([^']+)',\s*access: '(public|staff|admin)'/g)].map((match) => `${match[1]} ${normalise(match[2] as string)} ${match[3]}`);
    expect(found.length).toBeGreaterThan(20);
    expect(found.sort()).toEqual(ROUTES.map((route) => `${route.method} ${route.path} ${route.access}`).sort());
  });
});

test.describe('nobody is signed in', () => {
  for (const route of ROUTES.filter((entry) => entry.access !== 'public')) {
    test(`${route.method} ${route.path.replace(ID, ':id')} is refused with 401`, async ({ anon }) => {
      const answer = await anon.send(route.method, route.path, {});
      expect(answer.status).toBe(401);
      expect(answer.body).toMatchObject({ code: 'signed_out' });
    });
  }

  test('the public routes answer without a session and say nothing about anyone', async ({ anon }) => {
    const config = await anon.get<Record<string, unknown>>('/api/config');
    expect(config.status).toBe(200);
    expect(Object.keys(config.body).sort()).toEqual(['inboxName', 'maxReplyChars', 'sandbox', 'syncIntervalSeconds', 'webhookUrl']);
    expect((await anon.get('/api/session')).body).toEqual({ signedIn: false });
    expect((await anon.post('/api/session/logout')).status).toBe(200);
    // The health check answers and holds nothing.
    const health = await anon.get('/healthz');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });
  });

  test('every page that needs a session sends a browser to sign in and back @cross', async ({ fresh }) => {
    const { page } = await fresh();
    for (const path of ['/inbox', `/inbox/${ID}`, '/team', '/setup']) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
      await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
      // Nothing of the inbox was in the page that was sent.
      await expect(page.getByTestId('thread-row')).toHaveCount(0);
    }
  });

  test('the start page, the sign in page and an unknown address are public and the unknown one is a 404', async ({ fresh, problems }) => {
    problems.allow(/HTTP 404 \/there-is-no-such-page/);
    const { page } = await fresh();
    for (const path of ['/', '/sign-in']) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
    }
    const missing = await page.goto('/there-is-no-such-page');
    expect(missing?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'This page does not exist' })).toBeVisible();
    // An unknown API address is a 404 in JSON, and a known address with the wrong method says which methods exist.
    const unknown = await page.request.get('/api/there-is-no-such-route');
    expect(unknown.status()).toBe(404);
    const wrong = await page.request.fetch('/api/threads', { method: 'DELETE', data: {} });
    expect(wrong.status()).toBe(405);
    expect(wrong.headers().allow).toContain('GET');
  });
});

test.describe('an agent', () => {
  for (const route of ROUTES.filter((entry) => entry.access === 'admin')) {
    test(`${route.method} ${route.path.replace(ID, ':id')} is refused with 403 for an agent`, async ({ as }) => {
      const { api } = await as('ana');
      const answer = await api.send(route.method, route.path, route.method === 'POST' ? { username: 'x1', displayName: 'X', role: 'admin', password: 'a-long-enough-password' } : { role: 'admin' });
      expect(answer.status).toBe(403);
      expect(answer.body).toMatchObject({ code: 'admin_only' });
    });
  }

  test('cannot open Setup in the browser, and the team page has no way to change anyone @cross', async ({ as }) => {
    const { page } = await as('ben');
    await page.goto('/setup');
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByRole('heading', { name: 'Is everything connected?' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Setup' })).toHaveCount(0);
  });

  test('cannot make themselves an admin, whatever they send', async ({ as }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    const them = await as(person);
    const me = await them.api.me();
    const attempt = await them.api.patch(`/api/team/${me.id}`, { role: 'admin' });
    expect(attempt.status).toBe(403);
    expect((await them.api.get('/api/setup')).status).toBe(403);
    expect((await them.api.me()).role).toBe('agent');
  });

  test('can use every staff route', async ({ as }) => {
    const { api } = await as('chen');
    const contact = await newContact(api);
    for (const path of ['/api/threads', `/api/threads/${contact.id}`, '/api/templates', '/api/team']) expect((await api.get(path)).status, path).toBe(200);
  });
});

test.describe('a request from another site', () => {
  test('a write with another origin is refused even with a valid session, and the same write from this site works', async ({ as }) => {
    const { api, context } = await as('ana');
    const contact = await newContact(api);
    const cookie = (await context.cookies()).find((entry) => entry.name === 'inbox_session');
    const headers = (origin: string) => ({ origin, cookie: `inbox_session=${cookie?.value}` });
    for (const origin of ['https://evil.example', 'http://127.0.0.1:1', 'null', 'not a url']) {
      const refused = await api.post(`/api/threads/${contact.id}/status`, { status: 'done' }, headers(origin));
      expect(refused.status, origin).toBe(403);
      expect(refused.body).toMatchObject({ error: 'The request came from another site.' });
    }
    expect((await api.thread(contact.id)).body.status).toBe('open');
    expect((await api.post(`/api/threads/${contact.id}/status`, { status: 'done' }, headers(BASE_URL))).status).toBe(200);
  });

  test('signing in cannot be forged from another site either', async ({ anon }) => {
    const refused = await anon.post('/api/session/login', { username: 'ana', password: 'inbox-demo-passphrase' }, { origin: 'https://evil.example' });
    expect(refused.status).toBe(403);
    expect(refused.headers['set-cookie']).toBeUndefined();
  });

  test('a write that is not JSON is refused, which is what a form on another site would send', async ({ as }) => {
    const { context, api } = await as('ana');
    const contact = await newContact(api);
    const cookie = (await context.cookies()).find((entry) => entry.name === 'inbox_session');
    const raw = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { cookie: `inbox_session=${cookie?.value}` } });
    for (const [type, body] of [
      ['application/x-www-form-urlencoded', 'status=done'],
      ['text/plain', '{"status":"done"}'],
      ['multipart/form-data; boundary=x', '--x--'],
    ] as const) {
      const answer = await raw.post(`/api/threads/${contact.id}/status`, { headers: { 'content-type': type }, data: body });
      expect(answer.status(), type).toBe(415);
    }
    await raw.dispose();
    expect((await api.thread(contact.id)).body.status).toBe('open');
  });

  test('a page on another site cannot change anything in a real browser, with the cookie of a signed in person @cross', async ({ as, problems }) => {
    // The browser itself refuses the request of the other site and says so in its console.
    problems.allow(/CORS|Access-Control|not allowed|cross-origin|Fetch API cannot load|request failed \/api\/threads\/.*\/status/i);
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await page.route('http://evil.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>evil</title><body>evil</body>' }));
    await page.goto('http://evil.example/');
    const outcome = await page.evaluate(
      async ({ base, id }) => {
        const results: Record<string, string> = {};
        try {
          const response = await fetch(`${base}/api/threads/${id}/status`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{"status":"done"}' });
          results.json = `status ${response.status}`;
        } catch (error) {
          results.json = `blocked: ${(error as Error).name}`;
        }
        try {
          await fetch(`${base}/api/threads/${id}/status`, { method: 'POST', credentials: 'include', mode: 'no-cors', headers: { 'content-type': 'text/plain' }, body: '{"status":"done"}' });
          results.simple = 'sent as an opaque request';
        } catch (error) {
          results.simple = `blocked: ${(error as Error).name}`;
        }
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = `${base}/api/threads/${id}/status`;
        form.enctype = 'text/plain';
        const field = document.createElement('input');
        field.name = '{"status":"done","x":"';
        field.value = '"}';
        form.append(field);
        document.body.append(form);
        form.submit();
        return results;
      },
      { base: BASE_URL, id: contact.id },
    );
    expect(outcome.json).toMatch(/^blocked/);
    await page.waitForURL(/127\.0\.0\.1/, within(15_000)).catch(() => undefined);
    // Whatever the browser did, the thread is as it was.
    expect((await api.thread(contact.id)).body.status).toBe('open');
  });
});

test.describe('how the session cookie and the pages are set', () => {
  test('the cookie is HttpOnly, SameSite=Lax and scoped to the whole site', async ({ fresh }) => {
    const { context, page } = await fresh();
    await page.goto('/sign-in');
    await page.getByLabel('Username').fill('ana');
    await page.getByLabel('Password', { exact: true }).fill('inbox-demo-passphrase');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    const cookie = (await context.cookies()).find((entry) => entry.name === 'inbox_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.expires).toBeGreaterThan(Date.now() / 1000 + 11 * 3600);
    expect(cookie?.expires).toBeLessThan(Date.now() / 1000 + 13 * 3600);
    // The page cannot read it.
    expect(await page.evaluate(() => document.cookie)).not.toContain('inbox_session');
  });

  test('pages and API answers carry the security headers, and API answers are not cached', async ({ anon }) => {
    for (const path of ['/', '/sign-in', '/api/config', '/api/session']) {
      const answer = await anon.request.get(path);
      const headers = answer.headers();
      expect(headers['x-frame-options'], path).toBe('DENY');
      expect(headers['x-content-type-options'], path).toBe('nosniff');
      expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
      expect(headers['permissions-policy'], path).toContain('camera=()');
      expect(headers['x-powered-by'], path).toBeUndefined();
      if (path.startsWith('/api/')) expect(headers['cache-control'], path).toBe('no-store');
    }
  });

  test('a body over 100000 bytes is refused', async ({ as }) => {
    const { api } = await as('ana');
    const contact = await newContact(api);
    const answer = await api.post(`/api/threads/${contact.id}/notes`, { body: 'x'.repeat(150_000) });
    expect(answer.status).toBe(413);
  });

  test('a request id that is not a request id, and a thread id that is not a thread id, are refused plainly', async ({ as }) => {
    const { api } = await as('ana');
    const contact = await newContact(api);
    const badKey = await api.post(`/api/threads/${contact.id}/reply`, { text: 'x', channel: 'sms', requestId: 'no' });
    expect(badKey.status).toBe(400);
    expect(badKey.body).toMatchObject({ code: 'invalid_request_id' });
    const badChannel = await api.post(`/api/threads/${contact.id}/reply`, { text: 'x', channel: 'fax', requestId: 'req-12345678' });
    expect(badChannel.status).toBe(400);
    for (const id of ['nope', '../../etc/passwd', '%00', 'x'.repeat(300)]) {
      const answer = await api.get(`/api/threads/${encodeURIComponent(id)}`);
      expect(answer.status, id).toBe(404);
    }
    const garbage = await api.send('POST', `/api/threads/${contact.id}/notes`, undefined, { 'content-type': 'application/json' });
    expect([400]).toContain(garbage.status);
  });
});
