import { newPerson } from '../support/api';
import { BASE_URL, DISPLAY, PASSPHRASE } from '../support/env';
import { expect, test } from '../support/test';
import { hydrated } from '../support/ui';

const WRONG = 'The user name or the password is not correct.';

async function submit(page: import('@playwright/test').Page, username: string, password: string) {
  await hydrated(page);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('sign in and sign out', () => {
  test('the sign in page has a landmark, a heading and labelled fields @cross', async ({ fresh, browserName }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await expect(page).toHaveTitle(/Sign in/);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expect(page.getByLabel('Username')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show password' })).toBeVisible();
    // The skip link is the first stop of the keyboard. Safari does not Tab to links unless the person turns that on.
    if (browserName !== 'webkit') {
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    }
  });

  test('empty fields are explained and the first one gets focus @cross', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter your username.')).toBeVisible();
    await expect(page.getByText('Enter your password.')).toBeVisible();
    await expect(page.getByLabel('Username')).toBeFocused();
    await expect(page.getByLabel('Username')).toHaveAttribute('aria-invalid', 'true');
  });

  test('a wrong password and an unknown user get the same refusal, and no session @cross', async ({ fresh }) => {
    const { page, context } = await fresh();
    await page.goto('/sign-in');
    await submit(page, 'ana', 'not-the-password');
    await expect(page.getByRole('alert').filter({ hasText: WRONG })).toBeVisible();
    await expect(page).toHaveURL(/\/sign-in/);
    await page.getByLabel('Username').fill('nobody-here');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: WRONG })).toBeVisible();
    expect((await context.cookies()).find((cookie) => cookie.name === 'inbox_session')).toBeUndefined();
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Finbox/);
  });

  test('signing in opens the inbox with the name of the person, and the top bar offers what the role may use @cross', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await submit(page, 'ana', PASSPHRASE);
    await expect(page).toHaveURL(/\/inbox$/);
    const bar = page.getByRole('banner');
    await expect(bar.getByText(DISPLAY.ana, { exact: true })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Team' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Setup' })).toHaveCount(0);
  });

  test('an admin sees Setup in the top bar', async ({ as }) => {
    const { page } = await as('admin');
    await page.goto('/inbox');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Setup' })).toBeVisible();
  });

  test('a page that needs a session sends you to sign in and back to it afterwards @cross', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/team');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fteam/);
    await submit(page, 'ben', PASSPHRASE);
    await expect(page).toHaveURL(/\/team$/);
    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
  });

  test('a next address that leaves the site is ignored', async ({ fresh }) => {
    for (const next of ['https://evil.example/phish', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      const { page } = await fresh();
      await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
      await submit(page, 'ana', PASSPHRASE);
      await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/inbox$/);
    }
  });

  test('signing out ends the session: the inbox, the API and the back button refuse @cross', async ({ as }) => {
    const ana = await as('ana');
    const { page } = ana;
    await page.goto('/inbox');
    await expect(page.getByTestId('filter-open')).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Finbox/);
    await page.goBack();
    await page.reload();
    await expect(page).toHaveURL(/\/sign-in/);
    const answer = await page.request.get('/api/threads');
    expect(answer.status()).toBe(401);
    expect(await answer.json()).toMatchObject({ code: 'signed_out' });
  });

  test('a session that ended while the page was open sends you to sign in with a notice', async ({ as }) => {
    const { page, context } = await as('ben');
    await page.goto('/inbox');
    await expect(page.getByTestId('filter-open')).toBeVisible();
    await context.clearCookies();
    await page.getByTestId('filter-all').click();
    await expect(page).toHaveURL(/\/sign-in\?expired=1/);
    await expect(page.getByText('Your session ended')).toBeVisible();
    await expect(page.getByText('Sign in again to continue.')).toBeVisible();
  });

  test('a changed or made up session cookie is not a session', async ({ as, playwright }) => {
    const ana = await as('ana');
    const cookie = (await ana.context.cookies()).find((entry) => entry.name === 'inbox_session');
    expect(cookie).toBeDefined();
    const [userId, expires, version, signature] = (cookie?.value ?? '').split('.');
    const forged = [
      `${userId}.${Number(expires) + 1000}.${version}.${signature}`,
      `${userId}.${expires}.${Number(version) + 1}.${signature}`,
      `${userId}.${expires}.${version}.${signature?.slice(0, -2)}xx`,
      `${userId}.${expires}.${version}`,
      `${userId}.${expires}.${version}.${signature}.extra`,
      'not-a-session',
      '',
    ];
    for (const value of forged) {
      const request = await playwright.request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { cookie: `inbox_session=${value}` } });
      const answer = await request.get('/api/threads');
      await request.dispose();
      expect(answer.status(), `cookie ${value}`).toBe(401);
    }
  });
});

test.describe('too many wrong passwords', () => {
  test('five wrong passwords lock that person out for a while, another person can still sign in', async ({ as, fresh }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    const { page } = await fresh();
    await page.goto('/sign-in');
    for (let attempt = 1; attempt <= 5; attempt++) {
      await submit(page, person.username, `wrong-${attempt}-password`);
      await expect(page.getByRole('alert').filter({ hasText: WRONG })).toBeVisible();
    }
    // The sixth is refused as too many, and so is the right password now.
    await submit(page, person.username, `wrong-6-password`);
    await expect(page.getByRole('alert').filter({ hasText: /Too many failed sign-in attempts/ })).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(person.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Too many failed sign-in attempts/ })).toBeVisible();
    await expect(page).toHaveURL(/\/sign-in/);

    // Another person is not affected: the limit is kept per user name.
    const other = await newPerson(admin.api);
    await page.getByLabel('Username').fill(other.username);
    await page.getByLabel('Password', { exact: true }).fill(other.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
  });
});
