import { newContact, unique } from '../support/api';
import { mock } from '../support/mock';
import { within } from '../support/env';
import { expect, test } from '../support/test';
import { alerts, message, messages, openThread, replyBox, sendButton, sendReply } from '../support/ui';

// Sent is slow, busy or down. Each test makes the mock fail the next requests of one kind, and looks at what the person sees and at what
// Sent holds afterwards: nothing may be lost, and nothing may be sent twice. These tests run after all the others, one at a time, because
// a fault on the webhook or on the conversations read would be seen by every test that runs beside them.
test.describe.configure({ mode: 'serial' });
test.afterEach(async () => {
  await mock.clearFaults();
});

const heldAt = async (phone: string) => (await mock.messagesOf(phone)).filter((held) => held.direction === 'OUTBOUND');
const attempts = async (phone: string) => (await mock.requests('/v3/messages')).filter((request) => request.body?.to?.includes(phone));

test.describe('a send that Sent answers with an error', () => {
  for (const status of [429, 503]) {
    test(`one ${status} is retried by the client, so the person sees a normal send and Sent holds one message`, async ({ as }) => {
      const { page, api } = await as('ana');
      const contact = await newContact(api, { channel: 'sms' });
      await mock.fault({ api: 'messages', status, times: 1, retryAfterSeconds: status === 429 ? 1 : undefined, phone: contact.phone });
      await openThread(page, contact);
      const text = unique(`Sent after one ${status}`);
      await sendReply(page, text);
      await expect(message(page, text)).toBeVisible(within(20_000));
      await expect(alerts(page)).toHaveCount(0);
      await expect(message(page, text)).toHaveAttribute('data-status', /DELIVERED/, within(20_000));
      const tries = await attempts(contact.phone);
      expect(tries.map((entry) => entry.faulted ?? false)).toEqual([true, false]);
      expect(new Set(tries.map((entry) => entry.idempotencyKey)).size, 'every try carries the same idempotency key').toBe(1);
      expect((await heldAt(contact.phone)).map((held) => held.message_body.content)).toEqual([text]);
      await expect(messages(page).filter({ hasText: text })).toHaveCount(1);
    });
  }

  test('503 on every try: the person is told, keeps the text, and sending again sends once', async ({ as, problems }) => {
    problems.allow(/HTTP 502 .*\/reply/);
    const { page, api } = await as('ben');
    const contact = await newContact(api, { channel: 'sms' });
    await mock.fault({ api: 'messages', status: 503, times: 3, phone: contact.phone });
    await openThread(page, contact);
    const text = unique('Sent after Sent was down');
    await sendReply(page, text);
    await expect(alerts(page)).toContainText('Sent returned an error: Unexpected internal server error', within(30_000));
    await expect(replyBox(page)).toHaveValue(text);
    await expect(message(page, text)).toHaveCount(0);
    expect(await heldAt(contact.phone)).toHaveLength(0);
    expect((await api.thread(contact.id)).body.messages.filter((entry) => entry.body === text)).toHaveLength(0);

    // Sent is back. The same text goes out, with the same request id.
    await expect(sendButton(page)).toBeEnabled();
    await sendButton(page).click();
    await expect(message(page, text)).toBeVisible(within(20_000));
    await expect(alerts(page)).toHaveCount(0);
    expect((await heldAt(contact.phone)).map((held) => held.message_body.content)).toEqual([text]);
    expect(new Set((await attempts(contact.phone)).map((entry) => entry.idempotencyKey)).size).toBe(1);
    await expect(messages(page).filter({ hasText: text })).toHaveCount(1);
  });

  test('429 on every try says Sent is rate limiting and keeps the text', async ({ as, problems }) => {
    problems.allow(/HTTP 429 .*\/reply/);
    const { page, api } = await as('chen');
    const contact = await newContact(api, { channel: 'sms' });
    await mock.fault({ api: 'messages', status: 429, times: 3, retryAfterSeconds: 1, phone: contact.phone });
    await openThread(page, contact);
    const text = unique('Rate limited');
    await sendReply(page, text);
    await expect(alerts(page)).toContainText('Sent is rate limiting requests. Try again in a moment.', within(30_000));
    await expect(replyBox(page)).toHaveValue(text);
    expect(await heldAt(contact.phone)).toHaveLength(0);
  });

  test('Sent rejecting the key is said plainly', async ({ as, problems }) => {
    problems.allow(/HTTP 502 .*\/reply/);
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await mock.fault({ api: 'messages', status: 401, times: 1, phone: contact.phone });
    await openThread(page, contact);
    await sendReply(page, unique('Key rejected'));
    await expect(alerts(page)).toContainText('Sent rejected the API key. Check SENT_DM_API_KEY.', within(20_000));
  });
});

test.describe('a send that Sent is too slow to answer', () => {
  test('the person gets an answer inside the 30 seconds the page has, and a send that Sent did accept is not sent twice', async ({ as, problems }) => {
    problems.allow(/HTTP 50\d .*\/reply/);
    test.setTimeout(150_000);
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    // Sent takes 12 seconds to answer the first two tries. It accepts the message each time, and the client has given up before the answer.
    await mock.fault({ api: 'messages', delayMs: 12_000, times: 2, phone: contact.phone });
    await openThread(page, contact);
    const text = unique('Sent while Sent was slow');
    const started = Date.now();
    await sendReply(page, text);
    await expect(alerts(page)).toContainText('Could not reach Sent. Check the network connection and try again.', within(60_000));
    const waited = (Date.now() - started) / 1000;
    expect(waited, `the person waited ${waited.toFixed(1)} s for an answer, and the route allows 30 s`).toBeLessThan(30);
    await expect(replyBox(page)).toHaveValue(text);

    // Sent did take the message, and the same request id asks for it again: Sent answers with the one it has.
    await expect(async () => expect((await heldAt(contact.phone)).length).toBeGreaterThanOrEqual(1)).toPass(within(30_000));
    await sendButton(page).click();
    await expect(message(page, text)).toBeVisible(within(30_000));
    await expect(alerts(page)).toHaveCount(0);
    expect((await heldAt(contact.phone)).map((held) => held.message_body.content)).toEqual([text]);
    await expect(messages(page).filter({ hasText: text })).toHaveCount(1);
  });
});

test.describe('reading from Sent while Sent is failing', () => {
  test('Refresh from Sent says why it failed, the inbox keeps working, and the next refresh recovers', async ({ as, problems }) => {
    problems.allow(/HTTP 4\d\d .*\/api\/sync|HTTP 50\d .*\/api\/sync/);
    const { page, api } = await as('ana');
    await page.goto('/inbox');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await mock.fault({ api: 'conversations', status: 429, times: 4, retryAfterSeconds: 1 });
    await page.getByTestId('sync').click();
    await expect(alerts(page)).toContainText('Sent is rate limiting requests. Try again in a moment.', within(30_000));
    // The threads that were already read stay on the screen and open.
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await page.getByTestId('thread-row').first().click();
    await expect(page.getByRole('log', { name: 'Messages' })).toBeVisible();
    expect((await api.threads('filter=all&limit=5')).status).toBe(200);

    await mock.clearFaults();
    await page.goto('/inbox');
    await page.getByTestId('sync').click();
    await expect(alerts(page)).toHaveCount(0);
    await expect(page.getByText(/Last read (just now|\d+ min ago)/)).toBeVisible();
  });

  test('Refresh this thread says why it failed, and a message that arrived while Sent was failing is not lost', async ({ as, problems }) => {
    problems.allow(/HTTP 50\d .*\/refresh/);
    const { page, api } = await as('ben');
    const contact = await newContact(api);
    const text = unique('Arrived without a webhook');
    await mock.inbound({ from: contact.phone, text, deliver: false });
    await mock.fault({ api: 'conversations', status: 503, times: 4 });
    await openThread(page, contact);
    await page.getByTestId('refresh-thread').click();
    await expect(alerts(page)).toContainText(/Sent returned an error|Could not reach Sent/, within(30_000));
    await expect(message(page, text)).toHaveCount(0);
    await mock.clearFaults();
    await page.getByTestId('refresh-thread').click();
    await expect(message(page, text)).toBeVisible();
    await expect(alerts(page)).toHaveCount(0);
  });
});

test.describe('the webhook does not arrive', () => {
  test('a message whose webhook failed still shows up, once, through the next read of Sent', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'Hello' });
    await openThread(page, contact);
    const text = unique('The webhook failed for this one');
    await mock.webhookFault(503, 1);
    await mock.inbound({ from: contact.phone, text });
    await expect(async () => expect((await mock.state()).deliveries.some((delivery) => delivery.faulted)).toBe(true)).toPass();
    // Nothing reached the app by webhook. The app reads Sent every few seconds while the inbox is open, and finds it.
    await expect(message(page, text)).toBeVisible(within(40_000));
    const found = (await api.thread(contact.id)).body.messages.filter((entry) => entry.body === text);
    expect(found).toHaveLength(1);
    expect(found[0]?.source).toBe('sync');
    expect((await api.thread(contact.id)).body.unread).toBeLessThanOrEqual(1);
  });
});
