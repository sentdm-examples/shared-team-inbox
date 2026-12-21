import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, MOCK_PORT } from './support/env';

// The suite drives the offline demo (npm run demo:production): the app and the mock of Sent on fixed ports, with a clean temporary database
// for every run. Nothing is sent and no secret is used.
//
// Projects: chromium runs everything. firefox and webkit run the tests tagged @cross, the flows where the engines differ most (forms, keyboard,
// dialogs, scrolling, polling). phone is Chromium at 390 by 844. faults, setup-checks, many-threads and variants hold the tests that change what every other test sees (faults at
// Sent, the setup checks, hundreds of threads) or start apps of their own, so they run after the others, one project after the other.

const slow = Number(process.env.E2E_SLOW ?? 0);
// E2E_TIMEOUT_FACTOR=3 triples every timeout, for a machine that is busy with other work.
const factor = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
// E2E_BROWSERS=chromium,webkit leaves an engine out, for a machine where it is not installed or does not start.
// E2E_GROUP=browsers runs the browser projects, E2E_GROUP=exclusive the tests that change what every other test sees. Both together is the default.
// CI runs the two groups as two jobs, each with an app of its own.
const GROUP = process.env.E2E_GROUP ?? 'all';
const ENGINES = (process.env.E2E_BROWSERS ?? 'chromium,firefox,webkit').split(',').filter((name): name is 'chromium' | 'firefox' | 'webkit' => name === 'chromium' || name === 'firefox' || name === 'webkit');
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60_000 * factor,
  expect: { timeout: 10_000 * factor },
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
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
    ...(GROUP === 'exclusive'
      ? []
      : [
          ...ENGINES.map((name) => ({
            name,
            use: { ...devices[name === 'chromium' ? 'Desktop Chrome' : name === 'firefox' ? 'Desktop Firefox' : 'Desktop Safari'] },
            // Chromium runs everything. The other two run the tests tagged @cross.
            ...(name === 'chromium' ? {} : { grep: /@cross/ }),
            testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.phone\.spec\.ts/],
            dependencies: ['setup'],
          })),
          { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }, testMatch: /\.phone\.spec\.ts/, dependencies: ['setup'] },
        ]),
    ...(GROUP === 'browsers'
      ? []
      : [
          // Each of these changes what every other test would see, so they run one after the other, and after the browser projects when both groups run.
          { name: 'faults', use: { ...devices['Desktop Chrome'] }, testMatch: /faults\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: GROUP === 'all' ? [...ENGINES, 'phone'] : ['setup'] },
          { name: 'setup-checks', use: { ...devices['Desktop Chrome'] }, testMatch: /setup\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: ['faults'] },
          { name: 'many-threads', use: { ...devices['Desktop Chrome'] }, testMatch: /many\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: ['setup-checks'] },
          { name: 'variants', use: { ...devices['Desktop Chrome'] }, testMatch: /variants\.exclusive\.spec\.ts/, fullyParallel: false, dependencies: ['many-threads'] },
        ]),
  ],
});
