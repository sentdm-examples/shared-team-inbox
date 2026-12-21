import { THREAD, within } from '../support/env';
import { expect, test } from '../support/test';
import { openFromList } from '../support/ui';

// Every page, as each kind of visitor, loads with no console error, no uncaught error, no failed request and no answer of 500 or more.
// The `problems` fixture of every test watches for these. This test only visits the pages, waits until each one has drawn its content
// and lets the polling run once.
const pollOnce = (page: import('@playwright/test').Page) => page.waitForResponse((response) => /\/api\/threads(\?|\/)/.test(response.url()) && response.request().method() === 'GET', within(20_000));

test.describe('no page has a console error', () => {
  test('signed out: the start page, the sign in page and the not found page', async ({ fresh, problems }) => {
    problems.allow(/HTTP 404 \/nothing-here/);
    const { page } = await fresh();
    for (const [path, heading] of [['/', 'One inbox for SMS, WhatsApp and RCS, shared by the whole team.'], ['/sign-in', 'Sign in'], ['/nothing-here', 'This page does not exist']] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    }
  });

  test('an agent: the start page, the inbox, a thread, the team page and a refused setup page @cross', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Open the inbox' })).toBeVisible();
    await page.goto('/inbox');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await openFromList(page, THREAD.daniel.name);
    await expect(page.getByTestId('message').first()).toBeVisible();
    await pollOnce(page);
    await page.goto('/team');
    await expect(page.getByTestId('people')).toBeVisible();
    await page.goto('/setup');
    await expect(page).toHaveURL(/\/inbox$/);
    await page.goto('/sign-in');
    await expect(page).toHaveURL(/\/inbox$/);
  });

  test('an admin: the same, and the setup page', async ({ as }) => {
    const { page } = await as('admin');
    await page.goto('/inbox');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await pollOnce(page);
    await page.goto('/team');
    await expect(page.getByTestId('people')).toBeVisible();
    await page.goto('/setup');
    await expect(page.getByTestId('setup-webhook')).toBeVisible();
    await page.getByTestId('setup-check').click();
    await expect(page.getByTestId('setup-check')).toBeEnabled();
  });

  test('each page has a title of its own', async ({ as }) => {
    const { page } = await as('admin');
    for (const [path, title] of [['/inbox', /^Inbox \| /], ['/team', /^Team \| /], ['/setup', /^Setup \| /]] as const) {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
    }
    await openFromList(page, THREAD.priya.name);
    await expect(page).toHaveTitle(/^Thread \| /);
  });
});
