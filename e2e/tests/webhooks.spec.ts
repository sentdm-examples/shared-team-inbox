import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { newContact, unique } from '../support/api';
import { MOCK_URL, within } from '../support/env';
import { mock } from '../support/mock';
import { expect, test } from '../support/test';
import { filterButton, message, messages, openThread, replyBox, row, rows, searchBox, sendReply } from '../support/ui';

const run = promisify(execFile);
const ROOT = new URL('../..', import.meta.url).pathname;

// `npm run simulate`, the way a person runs it with no .env file in the folder.
const simulate = (...args: string[]) => run('npm', ['run', '--silent', 'simulate', '--', ...args], { cwd: ROOT, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SENT_BASE_URL: MOCK_URL } });

test.describe('what arrives from Sent', () => {
  test('a message from the mock shows up without a reload: the row, the unread mark and the open thread @cross', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'First' });
    await page.goto('/inbox');
    await filterButton(page, 'all').click();
    await searchBox(page).fill(contact.label);
    await expect(row(page, contact.label)).toContainText('First');
    await row(page, contact.label).click();
    await expect(message(page, 'First')).toBeVisible();

    const text = unique('E2E inbound: are you open Saturday?');
    await mock.inbound({ from: contact.phone, text, channel: 'sms' });
    await expect(message(page, text)).toBeVisible(within(15_000));
    await expect(message(page, text)).toHaveAttribute('data-direction', 'inbound');
    await expect(row(page, contact.label)).toContainText(text, within(15_000));
    // The first message of a number the inbox has never seen makes a thread of its own.
    const phone = await mock.freshPhone();
    const stranger = unique('New number says hello');
    await mock.inbound({ from: phone, text: stranger });
    await filterButton(page, 'all').click();
    await searchBox(page).fill('');
    await searchBox(page).fill(stranger);
    await expect(rows(page)).toHaveCount(1, within(20_000));
  });

  test('the same webhook delivered twice is shown once, and answered 2xx both times', async ({ as }) => {
    const { page, api } = await as('ben');
    const contact = await newContact(api, { text: 'Hello' });
    await openThread(page, contact);
    const text = unique('Delivered twice');
    const posted = await mock.inbound({ from: contact.phone, text, duplicate: true });
    await expect(message(page, text)).toBeVisible(within(15_000));
    // Both deliveries reached the app and it answered 200, and still the thread holds one message and one unread.
    await expect(async () => {
      const deliveries = (await mock.state()).deliveries.filter((delivery) => delivery.eventId === posted.eventIds[0]);
      expect(deliveries.map((delivery) => delivery.status)).toEqual([200, 200]);
    }).toPass();
    expect((await api.thread(contact.id)).body.messages.filter((entry) => entry.body === text)).toHaveLength(1);
    await expect(message(page, text)).toHaveCount(1);
  });

  test('npm run simulate works with no .env file, and --duplicate shows one message', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'Hello' });
    await openThread(page, contact);
    const text = unique('From the simulate command');
    const { stdout } = await simulate('inbound', contact.phone, text, '--duplicate');
    expect(JSON.parse(stdout)).toMatchObject({ messageId: expect.any(String), eventIds: [expect.any(String)] });
    await expect(message(page, text)).toBeVisible(within(15_000));
    await expect(message(page, text)).toHaveCount(1);
    const optout = await simulate('optout', contact.phone);
    expect(JSON.parse(optout.stdout).eventIds).toHaveLength(2);
    await expect(page.getByTestId('optout-banner')).toBeVisible(within(15_000));
    await simulate('optin', contact.phone);
    await expect(page.getByTestId('optout-banner')).toHaveCount(0, within(15_000));
    await expect(replyBox(page)).toBeEnabled();
  });

  test('a status that arrives late never takes a message back', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    const text = unique('Status order');
    await sendReply(page, text);
    const bubble = message(page, text);
    await expect(bubble).toHaveAttribute('data-status', /DELIVERED/, within(20_000));
    const id = (await mock.messagesOf(contact.phone)).find((held) => held.message_body.content === text)?.id as string;
    expect(id).toBeTruthy();

    const settle = async (status: string) => {
      await mock.status(id, status);
      await expect(async () => {
        const deliveries = (await mock.state()).deliveries;
        expect(deliveries.at(-1)?.status).toBe(200);
      }).toPass();
    };
    // SENT comes after DELIVERED: it is old news.
    await settle('SENT');
    await expect.poll(async () => (await api.thread(contact.id)).body.messages.find((entry) => entry.body === text)?.status).toBe('DELIVERED');
    await expect(bubble).toHaveAttribute('data-status', 'DELIVERED');
    // READ is newer and shows. After READ, an old DELIVERED or QUEUED changes nothing.
    await settle('READ');
    await expect(bubble).toHaveAttribute('data-status', 'READ', within(15_000));
    await settle('DELIVERED');
    await settle('QUEUED');
    await expect.poll(async () => (await api.thread(contact.id)).body.messages.find((entry) => entry.body === text)?.status).toBe('READ');
    await page.getByTestId('refresh-thread').click();
    await expect(bubble).toHaveAttribute('data-status', 'READ');
    await expect(bubble.getByText('Read', { exact: true })).toBeVisible();
  });

  test('a message that failed stays failed when a later event says it was sent', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await mock.outcome({ phone: contact.phone, status: 'FAILED', reasonCode: 'DELIVERY_001', reason: 'The carrier could not accept the message' });
    await openThread(page, contact);
    const text = unique('Will fail');
    await sendReply(page, text);
    const bubble = message(page, text);
    await expect(bubble).toHaveAttribute('data-status', 'FAILED', within(15_000));
    const id = (await mock.messagesOf(contact.phone)).find((held) => held.message_body.content === text)?.id as string;
    await mock.status(id, 'SENT');
    await mock.status(id, 'DELIVERED');
    await expect.poll(async () => (await mock.state()).deliveries.at(-1)?.status).toBe(200);
    await page.getByTestId('refresh-thread').click();
    await expect(bubble).toHaveAttribute('data-status', 'FAILED');
    await expect(bubble).toContainText('DELIVERY_001');
    await expect(bubble).toContainText('The carrier could not accept the message');
  });

  test('a webhook with no signature, a wrong signature or an old timestamp is refused', async ({ anon }) => {
    const body = JSON.stringify({ field: 'message', event: 'message.received', payload: { message_id: 'x', inbound_number: '+12125550199', text: 'forged' } });
    const bare = await anon.post('/webhooks/sent', JSON.parse(body));
    expect(bare.status).toBe(400);
    const headers = (timestamp: string) => ({ 'webhook-id': 'msg_forged', 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${Buffer.from('not the signature').toString('base64')}` });
    const wrong = await anon.post('/webhooks/sent', JSON.parse(body), headers(String(Math.floor(Date.now() / 1000))));
    expect(wrong.status).toBe(401);
    const old = await anon.post('/webhooks/sent', JSON.parse(body), headers(String(Math.floor(Date.now() / 1000) - 3600)));
    expect(old.status).toBe(401);
    expect((await anon.get('/webhooks/sent')).status).toBe(405);
  });

  test('an inbound message with no text is shown as a message without text, and the preview says so', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: '' });
    await openThread(page, contact);
    await expect(messages(page).first()).toContainText('No text in this message');
    await filterButton(page, 'all').click();
    await searchBox(page).fill(contact.label);
    await expect(row(page, contact.label)).toContainText('No text in this message');
  });
});
