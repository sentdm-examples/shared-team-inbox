import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { APP_PORT, BASE_URL, MOCK_PORT, PASSPHRASE } from './support/env';

// npm run demo:gif records docs/demo.gif: a visible walk through the offline demo (the mock of Sent, fictional people and numbers), driven by Playwright in
// Chromium at 1280 by 800 with slow motion. It needs ffmpeg. Nothing leaves the machine and no secret is used.

const OUTPUT = new URL('../docs/demo.gif', import.meta.url).pathname;
const ROOT = new URL('..', import.meta.url).pathname;
// The pauses are the time a viewer needs to read the screen, so the GIF runs 25 to 30 seconds.
const pause = (page: Page, ms: number) => page.waitForTimeout(ms);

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
  return () => {
    try {
      process.kill(-(child.pid ?? 0), 'SIGTERM');
    } catch {
      // The demo has already stopped.
    }
  };
}

async function walk(page: Page) {
  const row = (name: string) => page.getByTestId('thread-row').filter({ hasText: name }).first();

  // Sign in as Ana. The presentation view puts the role in the header and keeps the page free of notes about a demo.
  await page.goto('/sign-in?view=present');
  await page.getByLabel('Username').fill('ana');
  await page.locator('input[type=password]').fill(PASSPHRASE);
  await pause(page, 500);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.getByTestId('thread-row').first().waitFor();
  await pause(page, 2600);

  // An unread thread: a teammate opens it, takes it and replies. The status moves to delivered.
  await row('Maria Lopez').click();
  await page.getByTestId('refresh-thread').waitFor();
  await pause(page, 1800);
  await page.getByRole('button', { name: 'Take', exact: true }).click();
  await pause(page, 900);
  const reply = page.getByRole('textbox', { name: 'Reply text' });
  await reply.pressSequentially('Thursday at 10 is free. See you then.', { delay: 28 });
  await pause(page, 500);
  await reply.press('Control+Enter');
  const sent = page.locator('[data-testid="message"]', { hasText: 'Thursday at 10 is free' });
  await sent.waitFor();
  await pause(page, 800);
  await page.locator('[data-testid="message"][data-status="DELIVERED"]', { hasText: 'Thursday at 10 is free' }).waitFor({ timeout: 30_000 });
  await pause(page, 2400);

  // A thread whose WhatsApp window has closed offers an approved template.
  await row('Priya Raman').click();
  await page.getByTestId('window-banner').waitFor();
  await pause(page, 2400);
  await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'reopen_conversation' });
  await pause(page, 700);
  await page.getByLabel('customer_name').pressSequentially('Priya', { delay: 70 });
  await page.getByLabel('business_name').pressSequentially('Maple Street Dental', { delay: 45 });
  await pause(page, 1000);
  await page.getByRole('button', { name: 'Send template' }).click();
  await page.getByTestId('message').filter({ hasText: 'Template: reopen_conversation' }).waitFor();
  await pause(page, 2400);

  // A contact who opted out: the reply box is off.
  await row('Grace Chen').click();
  await page.getByTestId('optout-banner').waitFor();
  await pause(page, 3800);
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
