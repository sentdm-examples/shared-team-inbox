import { type Browser, type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { AppApi } from './api';
import { authFile, BASE_URL, PASSPHRASE, type Seeded } from './env';

export interface Session {
  name: string;
  context: BrowserContext;
  page: Page;
  api: AppApi;
}

export interface Credentials {
  username: string;
  password: string;
}

// What a page may do without failing the test: nothing. A console error, an uncaught error, a failed request of the app and an answer of
// 500 or more all count. A test that causes one on purpose says so with `allow`.
export interface Problems {
  allow(pattern: RegExp): void;
  list(): string[];
}

function watch(page: Page, found: string[]) {
  page.on('console', (message) => {
    // The browser also logs every 4xx answer of a fetch as an error. The response listener below decides which answers matter.
    if (message.type() === 'error' && !/^Failed to load resource/.test(message.text())) found.push(`console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => found.push(`uncaught error: ${error.message}`));
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== BASE_URL) return;
    const status = response.status();
    if (status >= 500) found.push(`HTTP ${status} ${url.pathname}`);
    else if (status === 404 && !url.pathname.startsWith('/api/')) found.push(`HTTP 404 ${url.pathname}`);
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    // A navigation or a poll that the page itself cancels is not a failure. Chromium says ERR_ABORTED and Firefox NS_BINDING_ABORTED or
    // NS_BASE_STREAM_CLOSED when a page is left while its request is still open.
    if (url.origin === BASE_URL && !/ERR_ABORTED|NS_BINDING_ABORTED|NS_BASE_STREAM_CLOSED|NS_ERROR_ABORT|cancelled|aborted/i.test(request.failure()?.errorText ?? '')) found.push(`request failed ${url.pathname}: ${request.failure()?.errorText}`);
  });
}

interface Fixtures {
  problems: Problems;
  // A signed in browser: one of the seeded staff, or a person the test made.
  as: (who: Seeded | Credentials) => Promise<Session>;
  // The API as nobody.
  anon: AppApi;
  // Another browser, signed out, that is watched like the others.
  fresh: () => Promise<Session>;
}

export const test = base.extend<Fixtures>({
  problems: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from its first argument, and this one needs none
    async ({}, use) => {
      const allowed: RegExp[] = [];
      const found: string[] = [];
      const problems: Problems = {
        allow: (pattern) => void allowed.push(pattern),
        list: () => found.filter((entry) => !allowed.some((pattern) => pattern.test(entry))),
      };
      (problems as Problems & { _found: string[] })._found = found;
      await use(problems);
      expect(problems.list(), 'console errors, uncaught errors and server errors the pages produced').toEqual([]);
    },
    { auto: true },
  ],

  as: async ({ browser, playwright, problems, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme }, use) => {
    const opened: Session[] = [];
    const found = (problems as Problems & { _found: string[] })._found;
    const open = async (who: Seeded | Credentials): Promise<Session> => {
      const credentials = typeof who === 'string' ? null : who;
      const api = credentials ? await AppApi.signIn(playwright, credentials.username, credentials.password) : await AppApi.fromFile(playwright, who as string);
      const storageState = credentials ? await api.request.storageState() : authFile(who as string);
      const context = await browser.newContext({ baseURL: BASE_URL, storageState, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme });
      context.on('page', (created) => watch(created, found));
      const page = await context.newPage();
      const session = { name: typeof who === 'string' ? who : who.username, context, page, api };
      opened.push(session);
      return session;
    };
    await use(open);
    for (const session of opened) {
      await session.context.close();
      await session.api.dispose();
    }
  },

  anon: async ({ playwright }, use) => {
    const api = await AppApi.anonymous(playwright);
    await use(api);
    await api.dispose();
  },

  fresh: async ({ browser, problems, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme }, use) => {
    const contexts: BrowserContext[] = [];
    const found = (problems as Problems & { _found: string[] })._found;
    await use(async () => {
      const context = await browser.newContext({ baseURL: BASE_URL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme });
      contexts.push(context);
      context.on('page', (created) => watch(created, found));
      const page = await context.newPage();
      return { name: 'nobody', context, page, api: new AppApi(context.request) };
    });
    for (const context of contexts) await context.close();
  },
});

export { expect };
export type { Browser };
export { PASSPHRASE };
