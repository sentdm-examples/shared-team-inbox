import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, MOCK_PORT } from './support/env';

// The suite drives the offline demo (npm run demo:production): the app and the mock of Sent on fixed ports, with a clean temporary database
// for every run. Nothing is sent and no secret is used.
//
// The full suite runs on Chrome (Chromium), by the owner's decision. Firefox and WebKit run a smoke subset only (E2E_GROUP=engines).
//
// Projects: chromium runs everything. phone is Chromium at 390 by 844 with touch. faults, setup-checks, many-threads and variants hold the tests
// that change what every other test sees (faults at Sent, the setup checks, hundreds of threads) or start apps of their own, so they run after
// the others, one project after the other.

const slow = Number(process.env.E2E_SLOW ?? 0);
// E2E_TIMEOUT_FACTOR=3 triples every timeout, for a machine that is busy with other work.
const factor = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
// E2E_GROUP=browsers runs the browser projects, E2E_GROUP=exclusive the tests that change what every other test sees. Both together is the default.
// E2E_GROUP=engines runs only the smoke subset on Firefox, WebKit and WebKit with an iPhone 13 profile (npx playwright install firefox webkit). It is not part of
// the default. CI runs the groups as three jobs, each with an app of its own.
const GROUP = process.env.E2E_GROUP ?? 'all';
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60_000 * factor,
  expect: { timeout: 10_000 * factor },
  fullyParallel: true,
  forbidOnly: ci,
  // The engine smoke job does not retry: a test that fails there fails the job, so a flake cannot hide.
  retries: ci && GROUP !== 'engines' ? 1 : 0,
  workers: ci ? 3 : undefined,
  reporter: ci ? [['github'], ['list'], ['html', { open: 'never', outputFolder: './playwright-report' }], ['json', { outputFile: './test-results/results.json' }]] : [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000 * factor,
    navigationTimeout: 30_000 * factor,
    launchOptions: { slowMo: slow },
  },
  webServer: {
    command: process.env.E2E_SKIP_BUILD ? 'npx tsx scripts/demo.ts --production' : 'npm run demo:production',
    cwd: '..',
    env: { DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT) },
    wait: { stdout: /The demo is running\./ },
    timeout: 5 * 60_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    ...(GROUP === 'exclusive' || GROUP === 'engines'
      ? []
      : [
          { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.phone\.spec\.ts/, /\.smoke\.spec\.ts/], dependencies: ['setup'] },
          { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }, testMatch: /\.phone\.spec\.ts/, dependencies: ['setup'] },
        ]),
    ...(GROUP === 'browsers' || GROUP === 'engines'
      ? []
      : [
          // Each of these changes what every other test would see, so they run one after the other, and after the browser projects when both groups run.
          { name: 'faults', use: { ...devices['Desktop Chrome'] }, testMatch: /faults\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: GROUP === 'all' ? ['chromium', 'phone'] : ['setup'] },
          { name: 'setup-checks', use: { ...devices['Desktop Chrome'] }, testMatch: /setup\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: ['faults'] },
          { name: 'many-threads', use: { ...devices['Desktop Chrome'] }, testMatch: /many\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: ['setup-checks'] },
          { name: 'variants', use: { ...devices['Desktop Chrome'] }, testMatch: /variants\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: ['setup-checks'] },
        ]),
    ...(GROUP === 'engines'
      ? [
          // WebKit with an iPhone 13 profile approximates Safari on iOS. It is not a real iPhone.
          { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
          { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
          { name: 'webkit-iphone', use: { ...devices['iPhone 13'] }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
        ]
      : []),
  ],
});
