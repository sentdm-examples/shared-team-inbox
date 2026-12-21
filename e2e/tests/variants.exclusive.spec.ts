import { request } from '@playwright/test';
import { createSessionCodec, SESSION_COOKIE } from '../../src/sessions';
import { PASSPHRASE, within } from '../support/env';
import { startVariant, type Variant } from '../support/variants';
import { expect, test } from '../support/test';
import { alerts } from '../support/ui';

// Copies of the app with settings the demo never has, each started for its own tests: no webhook secret and no public address, a key that
// Sent does not know, no Sent at all, and a session secret that the test knows so it can make a session that has expired.
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

async function signedIn(baseUrl: string) {
  const api = await request.newContext({ baseURL: baseUrl });
  const answer = await api.post('/api/session/login', { data: { username: 'admin', password: PASSPHRASE } });
  expect(answer.status()).toBe(200);
  return api;
}

test.describe('an app with no webhook secret and no public address', () => {
  let variant: Variant;
  test.beforeAll(async () => {
    variant = await startVariant({ webhookSecret: false, publicUrl: false });
  });
  test.afterAll(async () => variant.stop());

  test('the setup page names what is missing and what to do, and every webhook is refused', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: variant.baseUrl });
    const page = await context.newPage();
    await page.goto('/sign-in');
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.goto('/setup');
    await expect(page.getByTestId('setup-api_key').locator('.pill')).toHaveText('Done');
    await expect(page.getByTestId('setup-account').locator('.pill')).toHaveText('Done');
    const secret = page.getByTestId('setup-webhook_secret');
    await expect(secret.locator('.pill')).toHaveText('To do');
    await expect(secret).toContainText('SENT_DM_WEBHOOK_SECRET is not set, so every webhook is rejected with 503. The inbox still fills when you press Refresh from Sent.');
    await expect(secret).toContainText('npm run setup:webhook -- https://your-address --write-env');
    const address = page.getByTestId('setup-public_url');
    await expect(address.locator('.pill')).toHaveText('Check');
    await expect(address).toContainText('PUBLIC_BASE_URL is not set');
    await expect(page.getByTestId('setup-webhook')).toContainText('Without a public address there is no webhook address to look for.');
    await expect(page.getByTestId('setup-sync')).toContainText('GET /v3/conversations has not been read yet.');
    await expect(page.getByText('No public address yet')).toBeVisible();
    // The webhook route says why it refuses.
    const webhook = await context.request.post('/webhooks/sent', { data: { field: 'message' }, headers: { 'webhook-id': 'x', 'webhook-timestamp': String(Math.floor(Date.now() / 1000)), 'webhook-signature': 'v1,AAAA' } });
    expect(webhook.status()).toBe(503);
    expect(await webhook.json()).toEqual({ error: 'The webhook secret is not configured.' });
    // Without a webhook the inbox still fills, through Refresh from Sent.
    await page.goto('/inbox');
    await page.getByTestId('sync').click();
    await expect(page.getByTestId('thread-row').first()).toBeVisible(within(30_000));
    await context.close();
  });

  test('the only admin cannot be deactivated or made an agent, and can once another admin exists', async ({ browser }) => {
    const api = await signedIn(variant.baseUrl);
    const me = (await (await api.get('/api/session')).json()).user as { id: string };
    for (const change of [{ active: false }, { role: 'agent' }]) {
      const refused = await api.patch(`/api/team/${me.id}`, { data: change });
      expect(refused.status(), JSON.stringify(change)).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'last_admin', error: 'There must be at least one active admin.' });
    }
    // The same refusal in the page.
    const context = await browser.newContext({ baseURL: variant.baseUrl, storageState: await api.storageState() });
    const page = await context.newPage();
    await page.goto('/team');
    await page.getByTestId('people').getByRole('listitem').filter({ hasText: '(you)' }).getByRole('button', { name: 'Deactivate' }).click();
    await expect(alerts(page)).toContainText('There must be at least one active admin.');
    // A second admin makes it possible.
    const added = await api.post('/api/team', { data: { username: 'second-admin', displayName: 'Second', role: 'admin', password: 'a-long-enough-password' } });
    expect(added.status()).toBe(201);
    expect((await api.patch(`/api/team/${me.id}`, { data: { role: 'agent' } })).status()).toBe(200);
    await context.close();
    await api.dispose();
  });
});

test.describe('an app whose key Sent does not know', () => {
  let variant: Variant;
  test.beforeAll(async () => {
    variant = await startVariant({ apiKey: 'a-key-that-sent-does-not-know' });
  });
  test.afterAll(async () => variant.stop());

  test('the setup page says the key was rejected, and Refresh from Sent says the same', async ({ browser, problems }) => {
    problems.allow(/HTTP 50\d|HTTP 502/);
    const api = await signedIn(variant.baseUrl);
    const context = await browser.newContext({ baseURL: variant.baseUrl, storageState: await api.storageState() });
    const page = await context.newPage();
    await page.goto('/setup');
    const account = page.getByTestId('setup-account');
    await expect(account.locator('.pill')).toHaveText('To do');
    await expect(account).toContainText('Could not read the account from Sent: Sent rejected the API key. Check SENT_DM_API_KEY.');
    await expect(account).toContainText('Check SENT_DM_API_KEY, and SENT_BASE_URL if you set it.');
    await expect(page.getByTestId('setup-webhook_secret').locator('.pill')).toHaveText('Done');
    await expect(page.getByTestId('setup-webhook')).toContainText('Could not read the webhooks from Sent');
    await page.goto('/inbox');
    await expect(page.getByText('No open threads')).toBeVisible();
    await page.getByTestId('sync').click();
    await expect(alerts(page)).toContainText('Sent rejected the API key. Check SENT_DM_API_KEY.', within(30_000));
    await context.close();
    await api.dispose();
  });
});

test.describe('an app with no Sent behind it', () => {
  let variant: Variant;
  test.beforeAll(async () => {
    variant = await startVariant({ mock: false });
  });
  test.afterAll(async () => variant.stop());

  test('the setup page and a send say that Sent cannot be reached', async ({ browser, problems }) => {
    problems.allow(/HTTP 50\d|HTTP 502|HTTP 503/);
    const api = await signedIn(variant.baseUrl);
    const context = await browser.newContext({ baseURL: variant.baseUrl, storageState: await api.storageState() });
    const page = await context.newPage();
    await page.goto('/setup');
    await expect(page.getByTestId('setup-account')).toContainText('Could not read the account from Sent: Could not reach Sent. Check the network connection and try again.', within(60_000));
    await page.goto('/inbox');
    await page.getByTestId('sync').click();
    await expect(alerts(page)).toContainText('Could not reach Sent. Check the network connection and try again.', within(60_000));
    await context.close();
    await api.dispose();
  });
});

test.describe('a session that has expired', () => {
  const sessionSecret = `e2e-session-secret-${'x'.repeat(40)}`;
  let variant: Variant;
  test.beforeAll(async () => {
    variant = await startVariant({ sessionSecret });
  });
  test.afterAll(async () => variant.stop());

  test('is refused by the API and sends the browser to sign in, while a fresh one is accepted', async ({ browser }) => {
    const api = await signedIn(variant.baseUrl);
    const cookie = (await api.storageState()).cookies.find((entry) => entry.name === SESSION_COOKIE)?.value ?? '';
    const [userId, , version] = cookie.split('.');
    const claims = { userId: userId as string, tokenVersion: Number(version) };
    const codec = createSessionCodec(sessionSecret);
    const make = (at: number) => /^[^=]+=([^;]*)/.exec(codec.issue(new Request(variant.baseUrl), claims, at))?.[1] ?? '';
    const as = async (value: string) => request.newContext({ baseURL: variant.baseUrl, extraHTTPHeaders: { cookie: `${SESSION_COOKIE}=${value}` } });

    // The secret is the right one: a cookie made now is accepted, one made 12 hours and a minute ago is not, one a second inside the time is.
    const hours = 3_600_000;
    for (const [issuedAgo, status] of [[0, 200], [12 * hours - 60_000, 200], [12 * hours + 60_000, 401], [13 * hours, 401], [48 * hours, 401]] as const) {
      const check = await as(make(Date.now() - issuedAgo));
      expect((await check.get('/api/threads')).status(), `a session issued ${(issuedAgo / hours).toFixed(2)} hours ago`).toBe(status);
      await check.dispose();
    }

    const context = await browser.newContext({ baseURL: variant.baseUrl });
    const url = new URL(variant.baseUrl);
    await context.addCookies([{ name: SESSION_COOKIE, value: make(Date.now() - 13 * hours), domain: url.hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Finbox/);
    await context.addCookies([{ name: SESSION_COOKIE, value: make(Date.now()), domain: url.hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/inbox$/);
    // The session ends while the page is open: the next request is refused and the page says so.
    await context.addCookies([{ name: SESSION_COOKIE, value: make(Date.now() - 13 * hours), domain: url.hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
    await page.getByTestId('filter-all').click();
    await expect(page).toHaveURL(/\/sign-in\?expired=1/);
    await expect(page.getByText('Your session ended')).toBeVisible();
    await context.close();
    await api.dispose();
  });
});
