import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { APP_PORT, BASE_URL, MOCK_PORT, PASSPHRASE } from './support/env';
import { mock } from './support/mock';

// npm run demo:gif records docs/demo.gif: a visible walk through the offline demo (the mock of Sent, fictional people and numbers), driven by Playwright in
// Chromium at 1280 by 800 with slow motion. It needs ffmpeg. Nothing leaves the machine and no secret is used.

const OUTPUT = new URL('../docs/demo.gif', import.meta.url).pathname;
const ROOT = new URL('..', import.meta.url).pathname;
// The pauses are the time a viewer needs to read the screen. PACE shortens them all, so the GIF stays near 35 seconds.
const PACE = 0.55;
const pause = (page: Page, ms: number) => page.waitForTimeout(ms * PACE);

async function startDemo() {
  // The demo runs in its own process group, so stopping it also stops the app and the mock that npm starts.
  const child = spawn('npm', ['run', 'demo:production'], { cwd: ROOT, detached: true, env: { ...process.env, DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  // The project's TypeScript target has no Promise.withResolvers, so this uses the executor form.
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
  return () => process.kill(-(child.pid ?? 0), 'SIGTERM');
}

async function walk(page: Page) {
  // Sign in as Ana.
  await page.goto('/sign-in');
  await page.getByLabel('Username').fill('ana');
  await page.locator('input[type=password]').fill(PASSPHRASE);
  await pause(page, 600);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.getByTestId('thread-row').first().waitFor();
  await pause(page, 1500);

  // A text arrives from a new patient. The list shows it, unread, without a reload.
  const phone = await mock.freshPhone();
  await mock.inbound({ from: phone, text: 'Hello, can I move my cleaning to Friday morning?', channel: 'sms' });
  const arrived = page.getByTestId('thread-row').first();
  await arrived.filter({ hasText: 'Friday morning' }).waitFor({ timeout: 30_000 });
  await pause(page, 2000);
  await arrived.click();
  await page.getByTestId('refresh-thread').waitFor();
  await pause(page, 1200);

  // Take the thread and reply. The status moves to sent and then delivered.
  await page.getByRole('button', { name: 'Take', exact: true }).click();
  await pause(page, 1000);
  const reply = page.getByRole('textbox', { name: 'Reply text' });
  await reply.pressSequentially('Yes, Friday at 9 works. See you then.', { delay: 20 });
  await pause(page, 500);
  await reply.press('Control+Enter');
  await page.getByTestId('message').filter({ hasText: 'Friday at 9 works' }).waitFor();
  await pause(page, 900);
  await page.locator('[data-testid="message"][data-status="DELIVERED"]', { hasText: 'Friday at 9 works' }).waitFor({ timeout: 30_000 });
  await pause(page, 1500);

  // An internal note stays inside the team.
  await page.getByTestId('notes').locator('summary').click();
  await page.getByRole('textbox', { name: 'Add a note for your team' }).pressSequentially('Moved from Thursday. Check the hygienist is in on Friday.', { delay: 20 });
  await page.getByTestId('note-add').click();
  await page.getByTestId('note').first().waitFor();
  await pause(page, 1800);

  // A WhatsApp thread whose 24 hour window is closed offers only templates.
  await page.goto('/inbox');
  await page.getByTestId('filter-all').click();
  await page.getByRole('searchbox', { name: 'Search threads' }).pressSequentially('Priya', { delay: 90 });
  await page.getByTestId('thread-row').filter({ hasText: 'Priya Raman' }).first().click();
  await page.getByTestId('window-banner').waitFor();
  await pause(page, 2200);
  await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'reopen_conversation' });
  await pause(page, 600);
  await page.getByLabel('customer_name').pressSequentially('Priya', { delay: 60 });
  await page.getByLabel('business_name').pressSequentially('Maple Street Dental', { delay: 40 });
  await pause(page, 1200);
  await page.getByRole('button', { name: 'Send template' }).click();
  await page.getByTestId('message').filter({ hasText: 'Template: reopen_conversation' }).waitFor();
  await pause(page, 2500);

  // STOP from the first patient turns replies off.
  await page.goto('/inbox');
  await page.getByTestId('filter-all').click();
  await page.getByTestId('thread-row').filter({ hasText: 'Friday at 9 works' }).first().click();
  await page.getByRole('textbox', { name: 'Reply text' }).waitFor();
  await pause(page, 1000);
  await mock.inbound({ from: phone, text: 'STOP' });
  await page.getByTestId('optout-banner').waitFor({ timeout: 30_000 });
  await pause(page, 3000);
}

function convert(video: string) {
  const palette = join(tmpdir(), `demo-palette-${process.pid}.png`);
  const filters = 'fps=10,scale=800:-1:flags=lanczos';
  const first = spawnSync('ffmpeg', ['-y', '-i', video, '-vf', `${filters},palettegen=max_colors=64:stats_mode=diff`, palette], { stdio: 'inherit' });
  if (first.status !== 0) throw new Error('ffmpeg palettegen failed.');
  const second = spawnSync('ffmpeg', ['-y', '-i', video, '-i', palette, '-lavfi', `${filters} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4`, '-loop', '0', OUTPUT], { stdio: 'inherit' });
  rmSync(palette, { force: true });
  if (second.status !== 0) throw new Error('ffmpeg paletteuse failed.');
}

const stopDemo = await startDemo();
const videos = mkdtempSync(join(tmpdir(), 'inbox-demo-video-'));
try {
  const browser = await chromium.launch({ slowMo: 120 });
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1280, height: 800 }, recordVideo: { dir: videos, size: { width: 1280, height: 800 } } });
  const page = await context.newPage();
  await walk(page);
  await context.close();
  await browser.close();
  const file = readdirSync(videos).find((name) => name.endsWith('.webm'));
  if (!file) throw new Error('No video was recorded.');
  convert(join(videos, file));
  if (!existsSync(OUTPUT)) throw new Error('The GIF was not written.');
  console.log(`Wrote ${OUTPUT}`);
} finally {
  rmSync(videos, { recursive: true, force: true });
  stopDemo();
}
