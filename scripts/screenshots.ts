import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from '@playwright/test';

// npm run screenshots writes the README screenshots to docs/screenshots/: six PNG files, each a 1280 by 800 viewport capture (not full page) of the offline demo
// (the mock of Sent, fictional patients and +1 212 555 01xx numbers), light theme. Nothing leaves the machine and no secret is used.
// Run it, then optimise the files (for example to 8 bit palette PNG) so that each one stays under about 200 KB.

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
const PORT = 3731;
const MOCK_PORT = 4731;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSPHRASE = 'inbox-demo-passphrase';

async function startDemo() {
  // The demo runs in its own process group, so stopping it also stops the app and the mock that npm starts.
  const child = spawn('npm', ['run', 'demo:production'], { cwd: ROOT, detached: true, env: { ...process.env, DEMO_APP_PORT: String(PORT), DEMO_MOCK_PORT: String(MOCK_PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The demo did not start in 5 minutes.')), 5 * 60_000);
    child.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('The demo is running.')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => reject(new Error(`The demo stopped with code ${code}.`)));
  });
  return () => {
    try {
      process.kill(-(child.pid ?? 0), 'SIGTERM');
    } catch {
      // The demo has already stopped.
    }
  };
}

async function signIn(page: Page, username: string) {
  await page.goto('/sign-in?view=present');
  await page.getByLabel('Username').fill(username);
  await page.locator('input[type=password]').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByTestId('thread-row').first().waitFor();
}

async function open(page: Page, name: string) {
  await page.goto('/inbox');
  await page.getByTestId('filter-all').click();
  await page.getByRole('searchbox', { name: 'Search threads' }).fill(name);
  await page.getByTestId('thread-row').filter({ hasText: name }).first().click();
  await page.getByTestId('refresh-thread').waitFor();
  await page.getByRole('heading', { level: 1, name }).waitFor();
  // The search only finds the thread. Clearing it puts the whole list back beside the open thread.
  await page.getByRole('searchbox', { name: 'Search threads' }).fill('');
  await page.getByTestId('thread-row').nth(5).waitFor();
  // The list and the thread settle on their next poll, so the shot waits for a quiet moment. The search box is not left focused.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(800);
}

const shot = (page: Page, file: string) => page.screenshot({ path: `${OUT}${file}`, type: 'png' });

mkdirSync(OUT, { recursive: true });
const stopDemo = await startDemo();
try {
  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light' });
  const page = await context.newPage();

  await signIn(page, 'ana');
  await open(page, 'Daniel Okafor');
  await shot(page, 'inbox-overview.png');

  await open(page, 'Priya Raman');
  await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'reopen_conversation' });
  await page.getByLabel('customer_name').fill('Priya');
  await page.getByLabel('business_name').fill('Maple Street Dental');
  await page.getByLabel('business_name').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, 'window-closed-template.png');

  await open(page, 'Tom Becker');
  await shot(page, 'blocked-reason.png');

  await open(page, 'Grace Chen');
  await shot(page, 'opted-out.png');

  await open(page, 'Marcus Reed');
  await page.getByTestId('notes').locator('summary').click();
  await page.waitForTimeout(300);
  await shot(page, 'notes-and-owner.png');

  await context.clearCookies();
  await signIn(page, 'admin');
  await page.goto('/setup');
  await page.getByTestId('setup-webhook').waitFor();
  await page.waitForTimeout(600);
  await shot(page, 'setup-checks.png');

  await browser.close();
} finally {
  stopDemo();
}
