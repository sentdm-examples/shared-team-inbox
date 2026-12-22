import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { type AppApi, unique } from '../support/api';
import { mock } from '../support/mock';
import { within } from '../support/env';
import { expect, test } from '../support/test';
import { filterButton, filterCount, openThread, row, rows, searchBox } from '../support/ui';

// Hundreds of threads. The seeded demo has 15, so this test adds 500 contacts through the mock, each with a signed webhook, and then checks
// that the list stays usable: pages of 40, no thread twice and none missing, search and filters that agree with the counts, and a polling
// cost that is measured and written down. It runs after the other tests because it changes every count on the page.
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const BULK = 500;
let run = '';
const phones: string[] = [];
let failedBefore = 0;
let baseline = { threads: 0, listPageMedianMs: 0, listPageKb: 0 };

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number;

// The cost of one poll of the list, ten times: time to answer and bytes.
async function measureList(api: AppApi) {
  const timings: number[] = [];
  const sizes: number[] = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    const started = Date.now();
    const answer = await api.request.get('/api/threads?filter=open&limit=40');
    sizes.push((await answer.body()).length);
    timings.push(Date.now() - started);
  }
  return { threads: (await api.threads('filter=all&limit=1')).body.counts.all, listPageMedianMs: median(timings), listPageKb: Math.round((median(sizes) / 1024) * 10) / 10 };
}

async function seed(api: AppApi) {
  baseline = await measureList(api);
  run = Date.now().toString(36).slice(-5);
  // A set of area codes of its own for this run, so a retry of the test adds new numbers.
  const area = 300 + randomInt(0, 500);
  // Numbers in the fictional range: +1 AAA 555 01NN, 100 per area code.
  for (let index = 0; index < BULK; index++) phones.push(`+1${area + Math.floor(index / 100)}55501${String(index % 100).padStart(2, '0')}`);
  const before = (await api.threads('filter=all&limit=1')).body.counts.all;
  failedBefore = (await mock.state()).counts.failedDeliveries ?? 0;
  for (let start = 0; start < BULK; start += 25) {
    await Promise.all(
      phones.slice(start, start + 25).map((phone, offset) => {
        const index = start + offset;
        return mock.inbound({ from: phone, text: `bulk ${run} number ${index} end`, channel: index % 7 === 0 ? 'rcs' : index % 5 === 0 ? 'whatsapp' : 'sms' });
      }),
    );
  }
  await expect.poll(async () => (await api.threads('filter=all&limit=1')).body.counts.all, { timeout: 120_000, message: 'all the bulk threads to arrive' }).toBe(before + BULK);
}

test('500 threads arrive through signed webhooks and are counted', async ({ as }) => {
  const { api } = await as('ana');
  await seed(api);
  const counts = (await api.threads('filter=all&limit=1')).body.counts;
  expect(counts.all).toBeGreaterThanOrEqual(BULK + 15);
  expect(counts.open + counts.done).toBe(counts.all);
  // The faults project failed some deliveries on purpose before this test. None of the 500 may have failed.
  const failed = ((await mock.state()).counts.failedDeliveries ?? 0) - failedBefore;
  expect(failed, 'every webhook of the 500 was answered with a 2xx').toBe(0);
});

test('the list pages in 40s with no thread twice and none missing, newest first', async ({ as }) => {
  const { page, api } = await as('ana');
  await page.goto('/inbox');
  await filterButton(page, 'all').click();
  await expect(rows(page)).toHaveCount(40);
  const more = page.getByRole('button', { name: 'Load more' });
  await expect(more).toBeVisible();
  const total = (await api.threads('filter=all&limit=1')).body.counts.all;
  let seen = 40;
  while (await more.isVisible()) {
    await more.click();
    await expect(rows(page)).toHaveCount(Math.min(total, seen + 40));
    seen = await rows(page).count();
  }
  expect(seen).toBe(total);
  // Every thread once, in the order the API gives them.
  const hrefs = await rows(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  const expected: string[] = [];
  let cursor: string | null = null;
  do {
    const batch: { body: { threads: { id: string }[]; nextCursor: string | null } } = await api.get(`/api/threads?filter=all&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    expected.push(...batch.body.threads.map((thread) => `/inbox/${thread.id}`));
    cursor = batch.body.nextCursor;
  } while (cursor);
  expect(hrefs).toEqual(expected);
});

test('a new thread arriving while the list holds more than one page leaves no gap', async ({ as }) => {
  const { page, api } = await as('ana');
  await page.goto('/inbox');
  await filterButton(page, 'all').click();
  await expect(rows(page)).toHaveCount(40);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(rows(page)).toHaveCount(80);
  const before = await rows(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
  const fresh = await mock.freshPhone();
  const text = unique('Arrives on a long list');
  await mock.inbound({ from: fresh, text });
  await expect(rows(page).first()).toContainText(text, within(20_000));
  // The new thread is on top and the loaded rows are still one unbroken run of the list: the thread that fell off the first page is not missing.
  const everything: string[] = [];
  let cursor: string | null = null;
  do {
    const batch: { body: { threads: { id: string }[]; nextCursor: string | null } } = await api.get(`/api/threads?filter=all&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    everything.push(...batch.body.threads.map((thread) => `/inbox/${thread.id}`));
    cursor = batch.body.nextCursor;
  } while (cursor && everything.length < 200);
  // The list reads its extra pages again after the poll that brought the new thread, so the check repeats until it settles.
  await expect(async () => {
    const after = await rows(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
    expect(new Set(after).size).toBe(after.length);
    expect(after.slice(1, 40)).toEqual(before.slice(0, 39));
    expect(after).toEqual(everything.slice(0, after.length));
    expect(after.length).toBeGreaterThanOrEqual(80);
  }).toPass(within(30_000));
  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible();
});

test('search finds one thread among hundreds, and the filters agree with their counts', async ({ as }) => {
  const { page, api } = await as('ben');
  await page.goto('/inbox');
  await filterButton(page, 'all').click();
  await searchBox(page).fill(`bulk ${run} number 137 end`);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, `bulk ${run} number 137 end`)).toBeVisible();
  await searchBox(page).fill(`bulk ${run}`);
  await expect(rows(page)).toHaveCount(40);
  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible();
  await searchBox(page).fill('');

  // A channel filter: every seventh bulk thread is RCS and every fifth (not seventh) WhatsApp, and the seeded RCS thread is there too.
  await page.getByRole('combobox', { name: 'Channel' }).selectOption({ label: 'RCS' });
  const rcs = (await api.threads(`filter=all&limit=100&channel=rcs`)).body.threads;
  expect(rcs.filter((thread) => thread.lastMessagePreview.startsWith(`bulk ${run} `)).length).toBe(Math.ceil(BULK / 7));
  await expect(rows(page)).toHaveCount(Math.min(40, rcs.length));
  await page.getByRole('combobox', { name: 'Channel' }).selectOption({ label: 'All channels' });

  // Each count equals what the list holds when it is walked to the end.
  for (const name of ['open', 'unread', 'unassigned', 'blocked', 'done', 'mine'] as const) {
    await filterButton(page, name).click();
    const shown = Number(await filterCount(page, name).textContent());
    let total = 0;
    let cursor: string | null = null;
    do {
      const batch: { body: { threads: unknown[]; nextCursor: string | null } } = await api.get(`/api/threads?filter=${name}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      total += batch.body.threads.length;
      cursor = batch.body.nextCursor;
    } while (cursor);
    expect(total, `the ${name} list`).toBe(shown);
  }
});

test('opening a thread from deep in the list works, and the cost of keeping the inbox open is measured', async ({ as }) => {
  const { page, api } = await as('chen');
  const list = await measureList(api);

  const target = (await api.threads(`filter=all&limit=100&q=${encodeURIComponent(`bulk ${run} number 3 end`)}`)).body.threads.find((thread) => thread.lastMessagePreview === `bulk ${run} number 3 end`);
  expect(target).toBeDefined();
  await openThread(page, { id: target?.id as string, name: target?.title as string });
  await expect(page.getByTestId('message').filter({ hasText: `bulk ${run} number 3 end` })).toBeVisible();

  // Keep the inbox open on the list and a thread for 45 seconds and count what the browser asks the app.
  const requests: { path: string; bytes: number }[] = [];
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/api/')) return;
    requests.push({ path: url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id'), bytes: (await response.body().catch(() => Buffer.alloc(0))).length });
  });
  await page.goto(`/inbox/${target?.id}`);
  await expect(page.getByTestId('message').first()).toBeVisible();
  const startedAt = Date.now();
  requests.length = 0;
  await page.waitForTimeout(45_000);
  const minutes = (Date.now() - startedAt) / 60_000;
  const perMinute = Math.round(requests.length / minutes);
  const kbPerMinute = Math.round(requests.reduce((sum, request) => sum + request.bytes, 0) / 1024 / minutes);
  const byPath: Record<string, number> = {};
  for (const request of requests) byPath[request.path] = (byPath[request.path] ?? 0) + 1;

  const summary = {
    baseline,
    withManyThreads: list,
    requestsPerMinute: perMinute,
    kbPerMinute,
    byPath,
  };
  test.info().annotations.push({ type: 'polling cost', description: JSON.stringify(summary) });
  writeFileSync(test.info().outputPath('polling-cost.json'), JSON.stringify(summary, null, 2));
  console.log(`polling cost: ${JSON.stringify(summary)}`);
  // A list poll every 8 s, a thread poll every 5 s and the team list once: about 20 requests a minute. Far more would be a loop.
  expect(perMinute).toBeLessThanOrEqual(30);
  expect(list.listPageKb).toBeLessThan(80);
  expect(list.listPageMedianMs).toBeLessThan(500);
});
