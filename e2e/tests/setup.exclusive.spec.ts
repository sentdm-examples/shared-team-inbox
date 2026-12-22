import type { Page } from '@playwright/test';
import { mock } from '../support/mock';
import { BASE_URL } from '../support/env';
import { expect, test } from '../support/test';

// The checks of the setup page in each state the demo can be put in. Each test changes what the mock says about the webhook, asks the page to
// check again, and puts the mock back. The setup page caches its checks for a minute, so every test presses Check again.
test.describe.configure({ mode: 'serial' });
test.afterEach(async () => {
  await mock.webhookConfig({ present: true, active: true, eventTypes: ['message', 'contact'], failures: 0 });
  await mock.clearFaults();
});

const item = (page: Page, id: string) => page.getByTestId(`setup-${id}`);
async function checkAgain(page: Page) {
  const answer = page.waitForResponse((response) => response.url().endsWith('/api/setup/refresh'));
  await page.getByTestId('setup-check').click();
  await answer;
}

test.describe('the setup page', () => {
  test('everything done: the key, the account, the secret, the address, the webhook and the last read', async ({ as }) => {
    const { page, api } = await as('admin');
    await api.post('/api/sync');
    await page.goto('/setup');
    await expect(page.getByRole('heading', { level: 1, name: 'Is everything connected?' })).toBeVisible();
    await checkAgain(page);
    for (const id of ['api_key', 'account', 'webhook_secret', 'public_url', 'webhook', 'sync']) {
      await expect(item(page, id).locator('.pill')).toHaveText('Done');
    }
    await expect(item(page, 'public_url')).toContainText(`Sent should post to ${BASE_URL}/webhooks/sent.`);
    await expect(item(page, 'webhook')).toContainText('Active, subscribed to message and contact events.');
    await expect(page.getByText('Live', { exact: true })).toBeVisible();
    await expect(page.getByText(`${BASE_URL}/webhooks/sent`).first()).toBeVisible();
  });

  test('no webhook at Sent: the page says so and gives the command that registers it', async ({ as }) => {
    const { page } = await as('admin');
    await mock.webhookConfig({ present: false });
    await page.goto('/setup');
    await checkAgain(page);
    await expect(item(page, 'webhook').locator('.pill')).toHaveText('To do');
    await expect(item(page, 'webhook')).toContainText(`No webhook of the account posts to ${BASE_URL}/webhooks/sent.`);
    await expect(item(page, 'webhook')).toContainText(`Run: npm run setup:webhook -- ${BASE_URL} --write-env`);
    await expect(item(page, 'webhook_secret').locator('.pill')).toHaveText('Done');
  });

  test('a webhook that is turned off is a warning with the reason', async ({ as }) => {
    const { page } = await as('admin');
    await mock.webhookConfig({ active: false });
    await page.goto('/setup');
    await checkAgain(page);
    await expect(item(page, 'webhook').locator('.pill')).toHaveText('Check');
    await expect(item(page, 'webhook')).toContainText('The webhook exists and is turned off. Sent turns a webhook off after an hour of failed deliveries.');
    await expect(item(page, 'webhook')).toContainText('Turn it on in the Sent dashboard once this app answers.');
  });

  test('a webhook without contact events, or without message events, says which is missing', async ({ as }) => {
    const { page } = await as('admin');
    await mock.webhookConfig({ eventTypes: ['message'] });
    await page.goto('/setup');
    await checkAgain(page);
    await expect(item(page, 'webhook').locator('.pill')).toHaveText('Check');
    await expect(item(page, 'webhook')).toContainText('subscribes to message events but not contact events');
    await mock.webhookConfig({ eventTypes: ['contact'] });
    await checkAgain(page);
    await expect(item(page, 'webhook')).toContainText('does not subscribe to message events, so replies do not arrive');
  });

  test('a webhook that failed some deliveries says how many', async ({ as }) => {
    const { page } = await as('admin');
    await mock.webhookConfig({ failures: 4 });
    await page.goto('/setup');
    await checkAgain(page);
    await expect(item(page, 'webhook')).toContainText('4 failed deliveries in a row');
  });

  test('Sent failing to list the webhooks is a warning, not a crash', async ({ as, problems }) => {
    problems.allow(/HTTP 50\d/);
    const { page } = await as('admin');
    await mock.fault({ api: 'webhooks', status: 503, times: 4 });
    await page.goto('/setup');
    await checkAgain(page);
    await expect(item(page, 'webhook').locator('.pill')).toHaveText('Check');
    await expect(item(page, 'webhook')).toContainText('Could not read the webhooks from Sent');
    await expect(item(page, 'api_key').locator('.pill')).toHaveText('Done');
  });

  test('a failed read of the conversations shows as a warning until a read works', async ({ as, problems }) => {
    problems.allow(/HTTP (429|50\d)/);
    const admin = await as('admin');
    await mock.fault({ api: 'conversations', status: 503, times: 4 });
    expect((await admin.api.post('/api/sync')).status).toBeGreaterThanOrEqual(400);
    await admin.page.goto('/setup');
    await checkAgain(admin.page);
    await expect(item(admin.page, 'sync').locator('.pill')).toHaveText('Check');
    await expect(item(admin.page, 'sync')).toContainText('The last read of GET /v3/conversations failed');
    await mock.clearFaults();
    expect((await admin.api.post('/api/sync')).status).toBe(200);
    await checkAgain(admin.page);
    await expect(item(admin.page, 'sync').locator('.pill')).toHaveText('Done');
  });
});
