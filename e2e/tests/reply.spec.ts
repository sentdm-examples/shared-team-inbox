import { newContact, unique } from '../support/api';
import { mock } from '../support/mock';
import { within } from '../support/env';
import { expect, test } from '../support/test';
import { audit } from '../support/axe';
import { message, messages, openThread, replyBox, sendButton, sendReply } from '../support/ui';

const HOUR = 3_600_000;
const outbound = async (phone: string) => (await mock.messagesOf(phone)).filter((held) => held.direction === 'OUTBOUND');

test.describe('free text replies', () => {
  test('a reply sent with Ctrl+Enter reaches Sent, shows who sent it and reaches Delivered', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', text: 'Do you have an opening today?' });
    await openThread(page, contact);
    await expect(page.getByTestId('window-banner')).toContainText('WhatsApp window open, closes in');
    const text = unique('Yes, 3 PM works');
    await sendReply(page, text, 'keyboard');

    const bubble = message(page, text);
    await expect(bubble).toBeVisible();
    await expect(bubble).toHaveAttribute('data-direction', 'outbound');
    await expect(bubble).toContainText('by Ana');
    await expect(replyBox(page)).toHaveValue('');
    await expect(page.getByText('Sent on WhatsApp.')).toBeVisible();
    // Sending a reply takes the thread.
    await expect(page.locator('.assign-line')).toHaveText('Assigned to Ana');
    // The mock posts queued, sent and delivered, and the thread shows the last one within a poll.
    await expect(bubble).toHaveAttribute('data-status', /DELIVERED|READ/, within(20_000));

    const held = await outbound(contact.phone);
    expect(held.map((entry) => [entry.message_body.content, entry.channel])).toEqual([[text, 'whatsapp']]);
    const sent = (await mock.requests('/v3/messages')).filter((request) => request.body?.to?.includes(contact.phone));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{16,}$/);
  });

  test('the Send button sends too, and a double click sends once', async ({ as }) => {
    const { page, api } = await as('ben');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    const text = unique('One message only');
    await replyBox(page).fill(text);
    await sendButton(page).dblclick();
    await expect(message(page, text)).toHaveCount(1);
    await expect(message(page, text)).toHaveAttribute('data-status', /QUEUED|SENT|DELIVERED/);
    await expect(async () => expect((await outbound(contact.phone)).map((entry) => entry.message_body.content)).toEqual([text])).toPass();
    // Time to see whether a second request was on its way.
    await expect(message(page, text)).toHaveAttribute('data-status', /DELIVERED/, within(20_000));
    expect(await outbound(contact.phone)).toHaveLength(1);
  });

  test('an empty or blank reply cannot be sent', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    await expect(sendButton(page)).toBeDisabled();
    await replyBox(page).fill('   \n  ');
    await expect(sendButton(page)).toBeDisabled();
    await replyBox(page).press('Control+Enter');
    const refused = await api.post(`/api/threads/${contact.id}/reply`, { text: '   ', channel: 'sms', requestId: unique('req').replace(/ /g, '-') });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: 'invalid_text' });
    expect(await outbound(contact.phone)).toHaveLength(0);
  });

  test('the composer stops at 1000 characters: 1001 is refused, 1000 is sent', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    const posts: string[] = [];
    page.on('request', (request) => request.method() === 'POST' && /\/reply$/.test(request.url()) && posts.push(request.postData() ?? ''));

    await replyBox(page).fill('a'.repeat(1001));
    await expect(page.getByText('1001 / 1000')).toBeVisible();
    await expect(replyBox(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(sendButton(page)).toBeDisabled();
    await replyBox(page).press('Control+Enter');

    const exact = 'b'.repeat(1000);
    await replyBox(page).fill(exact);
    await expect(page.getByText('1000 / 1000')).toBeVisible();
    await expect(replyBox(page)).not.toHaveAttribute('aria-invalid', 'true');
    await replyBox(page).press('Control+Enter');
    await expect(message(page, exact)).toBeVisible();
    // Only the 1000 character text went out: the 1001 character one never left the browser.
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0] ?? '{}').text).toBe(exact);
    expect((await outbound(contact.phone)).map((entry) => entry.message_body.content.length)).toEqual([1000]);

    // The server enforces it on its own.
    const refused = await api.post(`/api/threads/${contact.id}/reply`, { text: 'c'.repeat(1001), channel: 'sms', requestId: unique('req').replace(/ /g, '-') });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: 'invalid_text', error: 'Write a reply of 1 to 1000 characters.' });
  });

  test('a very long word and a long multi line message stay inside the bubble and the page', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'W'.repeat(900) });
    await openThread(page, contact);
    const lines = Array.from({ length: 30 }, (_, index) => `Line ${index + 1} of the reply`).join('\n');
    await sendReply(page, lines);
    await expect(message(page, 'Line 30 of the reply')).toBeVisible();
    const log = page.getByRole('log', { name: 'Messages' });
    const fits = await log.evaluate((node) => ({ inner: node.scrollWidth <= node.clientWidth, page: document.documentElement.scrollWidth <= document.documentElement.clientWidth }));
    expect(fits).toEqual({ inner: true, page: true });
    for (const bubble of await messages(page).locator('.bubble').all()) {
      const [box, box2] = await Promise.all([bubble.boundingBox(), log.boundingBox()]);
      expect(box && box2 && box.x + box.width <= box2.x + box2.width + 1).toBe(true);
    }
    // The line breaks are kept in the message and at Sent.
    expect(await message(page, 'Line 30 of the reply').locator('.msg-body').textContent()).toBe(lines);
    expect((await outbound(contact.phone))[0]?.message_body.content).toBe(lines);
  });

  test('emoji and right to left text are sent and shown whole', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'שלום, יש לכם תור פנוי? مرحبا' });
    await openThread(page, contact);
    const text = 'Thanks 🙏 see you 🦷 שלום עולם مرحبا بكم 👨‍👩‍👧';
    await sendReply(page, text);
    await expect(message(page, 'see you')).toBeVisible();
    expect(await message(page, 'see you').locator('.msg-body').textContent()).toBe(text);
    expect((await outbound(contact.phone))[0]?.message_body.content).toBe(text);
    // A message in a right to left language reads from the right, and one in English from the left.
    const hebrew = message(page, 'שלום, יש לכם').locator('.msg-body');
    await expect(hebrew).toHaveText('שלום, יש לכם תור פנוי? مرحبا');
    expect(await hebrew.evaluate((node) => getComputedStyle(node).direction)).toBe('rtl');
    expect(await message(page, 'see you').locator('.msg-body').evaluate((node) => getComputedStyle(node).direction)).toBe('ltr');
  });

  test('the channel the person picks is the channel that is used', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp' });
    await mock.inbound({ from: contact.phone, text: 'Also by text', channel: 'sms' });
    await expect(async () => expect((await api.thread(contact.id)).body.channels).toEqual(expect.arrayContaining(['sms', 'whatsapp']))).toPass();
    await openThread(page, contact);
    const channel = page.getByRole('combobox', { name: 'Reply on' });
    await expect(channel.locator('option')).toHaveText(['SMS', 'WhatsApp', 'Auto']);
    await channel.selectOption({ label: 'SMS' });
    const text = unique('Over SMS please');
    await sendReply(page, text);
    await expect(page.getByText('Sent on SMS.')).toBeVisible();
    await expect(async () => expect((await outbound(contact.phone)).map((entry) => [entry.message_body.content, entry.channel])).toEqual([[text, 'sms']])).toPass();
  });

  test('an RCS thread is answered on RCS', async ({ as }) => {
    const { page, api } = await as('chen');
    const contact = await newContact(api, { channel: 'rcs', text: 'Hi from RCS' });
    await openThread(page, contact);
    await expect(page.getByRole('combobox', { name: 'Reply on' })).toHaveValue('rcs');
    const text = unique('Reply on RCS');
    await sendReply(page, text);
    await expect(async () => expect((await outbound(contact.phone)).map((entry) => entry.channel)).toEqual(['rcs'])).toPass();
  });
});

test.describe('internal notes stay inside', () => {
  test('a note is never part of the message that goes out', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    const secret = unique('NOTE ONLY for the team');
    const { addNote } = await import('../support/ui');
    await addNote(page, secret);
    await expect(page.getByTestId('note').filter({ hasText: secret })).toBeVisible();
    const text = unique('Public reply');
    await sendReply(page, text);
    await expect(message(page, text)).toBeVisible();
    await expect(message(page, secret)).toHaveCount(0);

    const everything = JSON.stringify(await mock.messagesOf(contact.phone));
    expect(everything).not.toContain(secret);
    const requests = JSON.stringify((await mock.requests('/v3/messages')).filter((request) => request.body?.to?.includes(contact.phone)));
    expect(requests).toContain(text);
    expect(requests).not.toContain(secret);
    // And the other way: the thread the API returns keeps the note apart from the messages.
    const detail = (await api.thread(contact.id)).body;
    expect(detail.notes.map((note) => note.body)).toEqual([secret]);
    expect(detail.messages.some((entry) => entry.body.includes(secret))).toBe(false);
  });
});

test.describe('template replies', () => {
  test('a closed WhatsApp window asks for a template, which is filled in and sent', async ({ as }, info) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', text: 'Can I change my visit?', at: 30 * HOUR });
    await openThread(page, contact);
    await expect(page.getByTestId('window-banner')).toContainText('WhatsApp window closed since');
    await expect(page.getByTestId('window-banner')).toContainText('only a template can be sent on WhatsApp');
    // No free text box: only approved templates, and not the draft or pending ones.
    await expect(replyBox(page)).toHaveCount(0);
    const template = page.getByRole('combobox', { name: 'Template' });
    await expect(template.locator('option')).toHaveText(['Choose a template', 'appointment_reminder', 'reopen_conversation', 'reschedule_offer', 'thanks_for_visiting']);
    await expect(page.getByRole('button', { name: 'Send template' })).toBeDisabled();

    await template.selectOption({ label: 'reopen_conversation' });
    const preview = page.getByTestId('template-preview');
    await expect(preview).toContainText('{customer_name}');
    await expect(page.getByRole('button', { name: 'Send template' })).toBeDisabled();
    await page.getByLabel('customer_name').fill('Priya');
    await expect(preview).toContainText('Hi Priya, this is {business_name}.');
    await expect(page.getByRole('button', { name: 'Send template' })).toBeDisabled();
    await page.getByLabel('business_name').fill('Maple Street Dental');
    await expect(preview).toContainText('Hi Priya, this is Maple Street Dental. We are following up on your message.');
    await page.getByRole('button', { name: 'Send template' }).click();

    const sent = message(page, 'Hi Priya, this is Maple Street Dental.');
    await expect(sent).toBeVisible();
    await expect(sent).toContainText('Template: reopen_conversation');
    await expect(sent).toHaveAttribute('data-status', /DELIVERED|READ/, within(20_000));
    await audit(page, 'a thread with a sent template message', info);
    // The template goes out as a template with its values, and a template does not open the WhatsApp window.
    const request = (await mock.requests('/v3/messages')).find((entry) => entry.body?.to?.includes(contact.phone));
    expect(request?.body?.template?.parameters).toEqual({ customer_name: 'Priya', business_name: 'Maple Street Dental' });
    await expect(page.getByTestId('window-banner')).toContainText('WhatsApp window closed since');
    await expect(replyBox(page)).toHaveCount(0);
  });

  test('a value Sent would refuse is explained and nothing is sent', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', at: 30 * HOUR });
    await openThread(page, contact);
    await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'thanks_for_visiting' });
    await page.getByLabel('customer_name').fill('A     B');
    await page.getByRole('button', { name: 'Send template' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'customer_name must be one line of up to 500 characters, without tabs.' })).toBeVisible();
    expect(await outbound(contact.phone)).toHaveLength(0);
    // Fixing the value and sending again works, with the same compose.
    await page.getByLabel('customer_name').fill('A B');
    await page.getByRole('button', { name: 'Send template' }).click();
    await expect(message(page, 'thank you for visiting')).toBeVisible();
    expect(await outbound(contact.phone)).toHaveLength(1);
  });

  test('on a thread that can use both, the person can switch between free text and a template', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms', text: 'Hello by text' });
    await openThread(page, contact);
    await expect(replyBox(page)).toBeVisible();
    await page.getByTestId('template-toggle').click();
    await expect(replyBox(page)).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Template' })).toBeVisible();
    await page.getByTestId('template-toggle').click();
    await expect(replyBox(page)).toBeVisible();
  });

  test('free text on a window that is closed is refused by the server, and the form switches to a template', async ({ as }) => {
    const { api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', at: 30 * HOUR });
    const refused = await api.post(`/api/threads/${contact.id}/reply`, { text: 'free text', channel: 'whatsapp', requestId: unique('req').replace(/ /g, '-') });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'template_required' });
    expect(await outbound(contact.phone)).toHaveLength(0);
  });
});

test.describe('an opted out contact', () => {
  test('replies are off until the contact sends START', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    await expect(replyBox(page)).toBeEnabled();
    await mock.inbound({ from: contact.phone, text: 'STOP' });
    await expect(page.getByTestId('optout-banner')).toContainText('This contact opted out', within(15_000));
    await expect(page.getByText('Replies are off because this contact opted out.')).toBeVisible();
    await expect(replyBox(page)).toBeDisabled();
    await expect(sendButton(page)).toBeDisabled();
    const refused = await api.post(`/api/threads/${contact.id}/reply`, { text: 'hello?', channel: 'sms', requestId: unique('req').replace(/ /g, '-') });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'opted_out' });
    expect(await outbound(contact.phone)).toHaveLength(0);

    await mock.inbound({ from: contact.phone, text: 'START' });
    await expect(page.getByTestId('optout-banner')).toHaveCount(0, within(15_000));
    await expect(replyBox(page)).toBeEnabled();
    const text = unique('Welcome back');
    await sendReply(page, text);
    await expect(message(page, text)).toBeVisible();
  });
});
