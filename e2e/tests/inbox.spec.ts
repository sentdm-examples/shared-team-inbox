import { THREAD, within } from '../support/env';
import { expect, test } from '../support/test';
import { filterButton, filterCount, row, rows, searchBox } from '../support/ui';

// What the list shows for the conversations of the demo. These tests only read the seeded threads: the tests that change a thread make their own.

test.describe('the thread list', () => {
  test('lists the imported conversations with a count on every filter @cross', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await expect(rows(page).first()).toBeVisible();
    await searchBox(page).fill(THREAD.daniel.name);
    await expect(row(page, THREAD.daniel.name)).toBeVisible();
    await searchBox(page).fill('');
    for (const name of ['open', 'mine', 'unassigned', 'unread', 'blocked', 'done', 'all'] as const) {
      await expect(filterCount(page, name)).toHaveText(/^\d+$/);
    }
    await expect(filterButton(page, 'open')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Threads' })).toBeVisible();
    await expect(page.getByText(/Last read (just now|\d+ min ago)/)).toBeVisible();
  });

  test('Open and Done always add up to All, and every count matches what the API counts @cross', async ({ as }) => {
    const { page, api } = await as('ana');
    await page.goto('/inbox');
    await expect(filterCount(page, 'all')).toHaveText(/^\d+$/);
    // Another test may add a thread between two reads, so the check repeats until both reads saw the same state.
    await expect(async () => {
      const shown = Object.fromEntries(await Promise.all((['open', 'mine', 'unassigned', 'unread', 'blocked', 'done', 'all'] as const).map(async (name) => [name, Number(await filterCount(page, name).textContent())])));
      const counted = (await api.threads('filter=all&limit=1')).body.counts;
      expect(shown).toEqual(counted);
      expect(counted.open + counted.done).toBe(counted.all);
      expect(counted.mine).toBeLessThanOrEqual(counted.open);
      expect(counted.unassigned).toBeLessThanOrEqual(counted.open);
    }).toPass(within(20_000));
  });

  test('each filter lists only threads that fit it @cross', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    // The tests that run beside this one add threads, and the list shows the newest 40 first, so a seeded thread is found by its name.
    const check = async (filter: Parameters<typeof filterButton>[1], name: string, listed: boolean) => {
      await filterButton(page, filter).click();
      await searchBox(page).fill(name);
      if (listed) await expect(row(page, name)).toBeVisible();
      else await expect(rows(page)).toHaveCount(0);
      await searchBox(page).fill('');
    };
    await expect(filterButton(page, 'open')).toHaveAttribute('aria-pressed', 'true');

    await check('mine', THREAD.daniel.name, true);
    await check('mine', THREAD.grace.name, true);
    await check('mine', THREAD.maria.name, false);
    // Every row under Mine carries the avatar of Ana.
    await expect(rows(page).first()).toBeVisible();
    for (const item of await rows(page).all()) await expect(item.locator('.avatar')).toHaveAttribute('title', 'Assigned to Ana');

    await check('unassigned', THREAD.maria.name, true);
    await check('unassigned', THREAD.daniel.name, false);
    await expect(rows(page).first()).toBeVisible();
    await expect(rows(page).locator('.avatar')).toHaveCount(0);

    for (const person of [THREAD.priya, THREAD.tom, THREAD.grace]) await check('blocked', person.name, true);
    await check('blocked', THREAD.maria.name, false);
    await expect(rows(page).first()).toBeVisible();
    for (const item of await rows(page).all()) await expect(item.getByText('Blocked', { exact: true })).toBeVisible();

    await check('done', THREAD.ken.name, true);
    await expect(rows(page).first()).toBeVisible();
    for (const item of await rows(page).all()) await expect(item.getByText('Done', { exact: true })).toBeVisible();

    await check('open', THREAD.ken.name, false);
    await check('open', THREAD.daniel.name, true);
    await check('all', THREAD.ken.name, true);
    await check('all', THREAD.daniel.name, true);
  });

  test('Mine follows the person: Ben sees his own thread and not Ana\'s', async ({ as }) => {
    const { page } = await as('ben');
    await page.goto('/inbox');
    await filterButton(page, 'mine').click();
    await searchBox(page).fill(THREAD.luis.name);
    await expect(row(page, THREAD.luis.name)).toBeVisible();
    await searchBox(page).fill(THREAD.daniel.name);
    await expect(rows(page)).toHaveCount(0);
  });

  test('the channel filter keeps threads that used that channel', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await filterButton(page, 'all').click();
    const channel = page.getByRole('combobox', { name: 'Channel' });
    const listed = async (name: string, yes: boolean) => {
      await searchBox(page).fill(name);
      if (yes) await expect(row(page, name)).toBeVisible();
      else await expect(rows(page)).toHaveCount(0);
    };
    await channel.selectOption({ label: 'RCS' });
    await listed(THREAD.luis.name, true);
    await listed(THREAD.maria.name, false);
    await channel.selectOption({ label: 'WhatsApp' });
    for (const person of [THREAD.daniel, THREAD.priya, THREAD.aisha]) await listed(person.name, true);
    await listed(THREAD.maria.name, false);
    await channel.selectOption({ label: 'SMS' });
    await listed(THREAD.maria.name, true);
    await listed(THREAD.aisha.name, true);
    await channel.selectOption({ label: 'All channels' });
    await listed(THREAD.luis.name, true);
  });

  test('search matches a name, the end of a number and the text of a message, and says when nothing matches @cross', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await filterButton(page, 'all').click();
    await expect(rows(page).first()).toBeVisible();

    // Other tests write names and numbers like these into threads of their own, so the seeded thread is found among others and the ones that do not match are not.
    await searchBox(page).fill('Priya');
    await expect(row(page, THREAD.priya.name)).toBeVisible();
    await expect(row(page, THREAD.maria.name)).toHaveCount(0);

    await searchBox(page).fill('0107');
    await expect(row(page, THREAD.luis.name)).toBeVisible();
    await expect(row(page, THREAD.maria.name)).toHaveCount(0);

    await searchBox(page).fill('broken filling');
    await expect(row(page, THREAD.daniel.name)).toBeVisible();
    await expect(row(page, THREAD.maria.name)).toHaveCount(0);

    await searchBox(page).fill('zzzz no such thing');
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByText('No threads match')).toBeVisible();
    await expect(page.getByText('Nothing matches "zzzz no such thing" in this view.')).toBeVisible();

    await searchBox(page).fill('');
    await expect(rows(page).nth(1)).toBeVisible();
  });

  test('a search with characters that mean something to a database or a pattern is plain text', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await filterButton(page, 'all').click();
    for (const text of ["' OR 1=1 --", '%', '_', '\\', '"; DROP TABLE threads; --']) {
      await searchBox(page).fill(text);
      await expect(page.getByTestId('thread-row').first().or(page.getByText('No threads match'))).toBeVisible();
      await expect(page.getByText('The threads could not be loaded.')).toHaveCount(0);
    }
    await searchBox(page).fill('%');
    // A percent sign is looked for as a percent sign, so it does not match every thread.
    await expect(rows(page).first().or(page.getByText('No threads match'))).toBeVisible();
    const matching = await rows(page).count();
    await searchBox(page).fill('');
    await expect(async () => expect(await rows(page).count()).toBeGreaterThan(matching)).toPass();
  });

  test('opening a row shows that thread and marks the row as the current page @cross', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await searchBox(page).fill(THREAD.priya.name);
    await row(page, THREAD.priya.name).click();
    await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { level: 1, name: THREAD.priya.name })).toBeVisible();
    await expect(row(page, THREAD.priya.name)).toHaveAttribute('aria-current', 'page');
    await searchBox(page).fill(THREAD.daniel.name);
    await row(page, THREAD.daniel.name).click();
    await expect(page.getByRole('heading', { level: 1, name: THREAD.daniel.name })).toBeVisible();
    await expect(row(page, THREAD.daniel.name)).toHaveAttribute('aria-current', 'page');
  });

  test('a thread address that does not exist says so', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox/00000000-0000-4000-8000-000000000000');
    await expect(page.getByText('This thread does not exist')).toBeVisible();
    await page.getByRole('link', { name: 'Back to the inbox' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
  });

  test('Refresh from Sent reads the conversations again and says when it did', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    const refresh = page.getByTestId('sync');
    await expect(refresh).toBeEnabled();
    const answer = page.waitForResponse((response) => response.url().endsWith('/api/sync') && response.request().method() === 'POST');
    await refresh.click();
    const result = await (await answer).json();
    expect(result).toMatchObject({ pages: expect.any(Number), fetched: expect.any(Number) });
    await expect(page.getByText(/Last read (just now|\d+ min ago)/)).toBeVisible();
    await expect(refresh).toHaveText('Refresh from Sent');
  });
});
