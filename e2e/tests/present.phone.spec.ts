import { audit } from '../support/axe';
import { expect, test } from '../support/test';

// The presentation view at 390 pixels: the same checks as at 1280, and nothing scrolls sideways.
test('axe finds nothing serious or critical in the presentation view at 390 pixels', async ({ as }, info) => {
  const { page } = await as('ana');
  await page.goto('/inbox?view=present');
  await expect(page.getByTestId('thread-row').first()).toBeVisible();
  await expect(page.locator('.brand')).toContainText('Maple Street Dental');
  await audit(page, 'the inbox in the presentation view on a phone', info);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
});
