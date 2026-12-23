import { audit } from '../support/axe';
import { THREAD } from '../support/env';
import { expect, test } from '../support/test';
import { openFromList } from '../support/ui';

// The presentation view (`?view=present`) is what the README screenshots and the GIF are made in: the business name and the role in the header, no
// words about a demo, a mock or a simulation above the fold, and one quiet note below the first screen. The normal view is unchanged.
const WORDS = /\b(demo|mock|mocked|simulated|sandbox|stand in|test mode)\b/i;

// The text that a person sees in the first screen: every element whose box starts inside the viewport.
const aboveTheFold = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const seen: string[] = [];
    for (const node of document.querySelectorAll<HTMLElement>('body *')) {
      if (node.children.length > 0 || !node.textContent?.trim()) continue;
      const box = node.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && box.top < window.innerHeight && box.bottom > 0) seen.push(node.textContent.trim());
    }
    return seen.join('\n');
  });

test.describe('the presentation view', () => {
  test('shows the business name and the role, no demo wording above the fold, and one note below it', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox?view=present');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await expect(page.locator('.brand')).toContainText('Maple Street Dental');
    await expect(page.locator('.who')).toContainText('Ana');
    await expect(page.locator('.role-chip')).toHaveText('Agent');
    expect(await aboveTheFold(page)).not.toMatch(WORDS);
    const note = page.locator('.present-note');
    await expect(note).toContainText('Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.');
    const box = await note.boundingBox();
    expect(box && box.y >= (page.viewportSize()?.height ?? 0), 'the note starts below the first screen').toBe(true);
  });

  test('stays on while the person moves between pages, and the normal view has no role chip and no note', async ({ as }) => {
    const { page } = await as('admin');
    await page.goto('/inbox?view=present');
    await expect(page.locator('.role-chip')).toHaveText('Admin');
    await openFromList(page, THREAD.daniel.name);
    await expect(page.locator('.role-chip')).toHaveText('Admin');
    await page.goto('/inbox?view=normal');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await expect(page.locator('.role-chip')).toHaveCount(0);
    await expect(page.locator('.present-note')).toHaveCount(0);
  });

  test('axe finds nothing serious or critical in the presentation view at 1280 pixels', async ({ as }, info) => {
    const { page } = await as('ana');
    await page.goto('/inbox?view=present');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await audit(page, 'the inbox in the presentation view', info);
    await openFromList(page, THREAD.priya.name);
    await audit(page, 'a thread in the presentation view', info);
    await page.goto('/team');
    await expect(page.getByTestId('people')).toBeVisible();
    await audit(page, 'the team page in the presentation view', info);
  });
});
