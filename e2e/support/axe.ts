import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

// The accessibility scan every spec shares. It runs axe with the WCAG 2.0, 2.1 and 2.2 A and AA rules and the best practice rules, and it fails on a
// serious or a critical violation. Moderate and minor ones are attached to the report and do not fail the test. No rule is switched off.
//
// This is an automated scan of the page. It is not a session with a screen reader: VoiceOver, NVDA and JAWS were not run.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

export async function audit(page: Page, what: string, info: { annotations: { type: string; description?: string }[] }) {
  // After a client side navigation Next.js swaps the <title> a moment after the page body changes, and axe, run in that gap, reports document-title on a page that
  // has its title a few milliseconds later. The scan waits for the navigation to finish, so it judges the page the person ends up on.
  await page.waitForFunction(() => document.title.trim() !== '');
  // A dialog scales in over a third of a second. Axe measures size and colour, so it waits for the animation to end.
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'));
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const format = (violation: (typeof results.violations)[number]) => `${violation.impact} ${violation.id}: ${violation.help} | ${violation.nodes.slice(0, 3).map((node) => node.target.join(' ')).join(' ; ')}`;
  for (const violation of results.violations.filter((entry) => entry.impact !== 'serious' && entry.impact !== 'critical')) info.annotations.push({ type: `axe ${what}`, description: format(violation) });
  expect(results.violations.filter((entry) => entry.impact === 'serious' || entry.impact === 'critical').map(format), `axe on ${what}`).toEqual([]);
}
