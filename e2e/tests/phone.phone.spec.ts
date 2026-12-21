import type { Page } from '@playwright/test';
import { newContact, unique } from '../support/api';
import { audit } from '../support/axe';
import { THREAD, within } from '../support/env';
import { mock } from '../support/mock';
import { expect, test } from '../support/test';
import { addNote, message, openThread, replyBox, row, searchBox, sendButton } from '../support/ui';

// A phone: 390 by 844, touch, Chromium. The list shows alone, a thread shows alone with a way back, nothing scrolls sideways, and the
// composer can be reached and used with a finger.
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test.describe('on a phone', () => {
  test('the list shows alone and a thread shows alone, with a way back', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await expect(page.getByRole('region', { name: 'Threads', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Thread', exact: true })).toBeHidden();
    expect(await noSidewaysScroll(page)).toBe(true);
    await searchBox(page).fill(THREAD.daniel.name);
    await row(page, THREAD.daniel.name).tap();
    await expect(page.getByRole('heading', { level: 1, name: THREAD.daniel.name })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Threads', exact: true })).toBeHidden();
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.getByRole('link', { name: /Back to the list/ }).tap();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(searchBox(page)).toBeVisible();
  });

  test('the composer can be reached and a reply sent with taps', async ({ as }) => {
    const { page, api } = await as('ben');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    await expect(replyBox(page)).toBeVisible();
    await replyBox(page).scrollIntoViewIfNeeded();
    const text = unique('From a phone');
    await replyBox(page).fill(text);
    const box = await sendButton(page).boundingBox();
    expect(box && box.y + box.height <= 844 + 1, 'the Send button is inside the screen').toBe(true);
    await sendButton(page).tap();
    await expect(message(page, text)).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('filters and search work with taps, and the filter bar does not widen the page', async ({ as }) => {
    const { page } = await as('chen');
    await page.goto('/inbox');
    await page.getByTestId('filter-done').tap();
    await expect(row(page, THREAD.ken.name)).toBeVisible();
    await searchBox(page).fill('Ken');
    await expect(row(page, THREAD.ken.name)).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
  });

  test('the team page, the setup page and the sign in page fit the screen', async ({ as, fresh }) => {
    const admin = await as('admin');
    for (const path of ['/team', '/setup']) {
      await admin.page.goto(path);
      await expect(admin.page.getByRole('main')).toBeVisible();
      await expect(admin.page.getByRole('heading', { level: 2 }).first()).toBeVisible();
      expect(await noSidewaysScroll(admin.page), path).toBe(true);
    }
    const nobody = await fresh();
    await nobody.page.goto('/sign-in');
    expect(await noSidewaysScroll(nobody.page)).toBe(true);
  });

  test('axe finds nothing serious or critical at this width, with the touch target rule on', async ({ as, fresh }, info) => {
    const nobody = await fresh();
    await nobody.page.goto('/sign-in');
    await expect(nobody.page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await audit(nobody.page, 'the sign in page', info);

    const { page, api } = await as('admin');
    await page.goto('/inbox');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await audit(page, 'the list', info);

    // A thread with free text, and its notes.
    const open = await newContact(api, { channel: 'sms', text: 'Hello from a phone' });
    await openThread(page, open);
    await expect(replyBox(page)).toBeVisible();
    await audit(page, 'a thread with the composer', info);
    await addNote(page, unique('A note at phone width'));
    await audit(page, 'a thread with notes open', info);

    // The closed window, with the failed message and the template picker.
    await page.goto('/inbox');
    await searchBox(page).fill(THREAD.priya.name);
    await row(page, THREAD.priya.name).tap();
    await expect(page.getByTestId('blocked-banner')).toBeVisible();
    await audit(page, 'a closed window with a blocked banner', info);
    await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'reopen_conversation' });
    await audit(page, 'the template picker with its variables', info);

    // An opted out contact.
    const stopped = await newContact(api, { channel: 'sms' });
    await openThread(page, stopped);
    await mock.inbound({ from: stopped.phone, text: 'STOP' });
    await expect(page.getByTestId('optout-banner')).toBeVisible(within(15_000));
    await audit(page, 'an opted out thread', info);

    await page.goto('/team');
    await expect(page.getByTestId('people')).toBeVisible();
    await audit(page, 'the team page', info);
    await page.goto('/setup');
    await expect(page.getByTestId('setup-webhook')).toBeVisible();
    await audit(page, 'the setup page', info);
  });
});
