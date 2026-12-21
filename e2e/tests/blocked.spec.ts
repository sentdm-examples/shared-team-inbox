import { newContact, unique } from '../support/api';
import { mock } from '../support/mock';
import { within } from '../support/env';
import { expect, test } from '../support/test';
import { alerts, filterButton, message, openThread, replyBox, row, rows, searchBox, sendReply } from '../support/ui';

const HOUR = 3_600_000;
const banner = (page: import('@playwright/test').Page) => page.getByTestId('blocked-banner');

async function listedAsBlocked(page: import('@playwright/test').Page, label: string, listed: boolean) {
  await page.goto('/inbox');
  await filterButton(page, 'blocked').click();
  await searchBox(page).fill(label);
  if (listed) await expect(row(page, label)).toBeVisible();
  else await expect(rows(page)).toHaveCount(0);
}

test.describe('a send that Sent did not accept', () => {
  test('CONVERSATION_TEMPLATE_REQUIRED: the reason, the advice and the Blocked filter, cleared by a template @cross', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await mock.outcome({ phone: contact.phone, status: 'BLOCKED', reasonCode: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation with this contact. Send an approved template to start one before sending free-form content.' });
    await openThread(page, contact);
    const text = unique('Free text that Sent blocks');
    await sendReply(page, text);

    const bubble = message(page, text);
    await expect(bubble).toHaveAttribute('data-status', 'BLOCKED', within(15_000));
    await expect(bubble.locator('.msg-why')).toContainText('CONVERSATION_TEMPLATE_REQUIRED');
    await expect(bubble.locator('.msg-why')).toContainText('No open conversation with this contact.');
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).toContainText('Sent blocked the last message');
    await expect(banner(page)).toContainText('CONVERSATION_TEMPLATE_REQUIRED');
    await expect(banner(page)).toContainText('The contact has not replied and no approved template went out in the last 7 days. Send an approved template to open the conversation.');
    await listedAsBlocked(page, contact.label, true);
    await expect(row(page, contact.label).getByText('Blocked', { exact: true })).toBeVisible();

    // A template goes out next, and the newest send no longer failed, so the banner and the filter let go.
    await openThread(page, contact);
    await expect(banner(page)).toBeVisible();
    await page.getByTestId('template-toggle').click();
    await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'thanks_for_visiting' });
    await page.getByLabel('customer_name').fill('Dana');
    await page.getByRole('button', { name: 'Send template' }).click();
    await expect(message(page, 'thank you for visiting')).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await listedAsBlocked(page, contact.label, false);
  });

  test('WHATSAPP_TEMPLATE_REQUIRED: the failed message says why, and Mark handled hides the banner until the next failure', async ({ as }) => {
    const { page, api } = await as('ben');
    const contact = await newContact(api, { channel: 'whatsapp' });
    const reason = 'Only a template message can be sent outside the 24-hour customer service window';
    await mock.outcome({ phone: contact.phone, status: 'FAILED', reasonCode: 'WHATSAPP_TEMPLATE_REQUIRED', reason, times: 2 });
    await openThread(page, contact);
    await sendReply(page, unique('First attempt'));
    await expect(banner(page)).toContainText('The last message failed', within(15_000));
    await expect(banner(page)).toContainText('WHATSAPP_TEMPLATE_REQUIRED');
    await expect(banner(page)).toContainText(reason);
    await expect(banner(page)).toContainText("WhatsApp only allows free text within 24 hours of the contact's last WhatsApp message.");

    await banner(page).getByRole('button', { name: 'Mark handled' }).click();
    await expect(banner(page)).toHaveCount(0);
    await listedAsBlocked(page, contact.label, false);
    // The message itself still says what happened.
    await openThread(page, contact);
    await expect(page.getByTestId('message').filter({ hasText: 'First attempt' }).locator('.msg-why')).toContainText('WHATSAPP_TEMPLATE_REQUIRED');

    // The next failure is new, so the banner comes back.
    await sendReply(page, unique('Second attempt'));
    await expect(banner(page)).toBeVisible(within(15_000));
    await listedAsBlocked(page, contact.label, true);
  });

  test('BUSINESS_004: a contact who opted out at Sent but not here is filtered, and the inbox learns it', async ({ as }) => {
    const { page, api } = await as('chen');
    const contact = await newContact(api, { channel: 'sms' });
    // The contact is opted out at Sent, for example in its dashboard, and nothing tells the app, so the composer is still on.
    await mock.setOptOut(contact.phone, true);
    await openThread(page, contact);
    await expect(replyBox(page)).toBeEnabled();
    const text = unique('Reply to someone who left');
    await sendReply(page, text);

    const bubble = message(page, text);
    await expect(bubble).toHaveAttribute('data-status', 'FILTERED', within(15_000));
    await expect(bubble.locator('.msg-why')).toContainText('BUSINESS_004');
    await expect(banner(page)).toContainText('Sent filtered the last message');
    await expect(banner(page)).toContainText('BUSINESS_004');
    await expect(banner(page)).toContainText('The contact opted out or is on a suppression list.');
    // The refusal also told the app that the contact opted out, so replies are off now.
    await expect(page.getByTestId('optout-banner')).toBeVisible(within(15_000));
    await expect(replyBox(page)).toBeDisabled();
    const thread = (await api.thread(contact.id)).body;
    expect(thread.optedOut).toBe(true);
    await page.goto('/inbox');
    await filterButton(page, 'all').click();
    await searchBox(page).fill(contact.label);
    await expect(row(page, contact.label).getByText('Opted out', { exact: true })).toBeVisible();
  });

  test('a send that Sent refuses outright is explained, keeps the text and sends nothing', async ({ as, problems }) => {
    problems.allow(/HTTP 502 .*\/reply/);
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', text: 'Hello', at: HOUR });
    // Only sends to this number are refused, so the tests that run beside this one are not touched.
    await mock.fault({ api: 'messages', status: 403, times: 1, phone: contact.phone });
    await openThread(page, contact);
    const text = unique('Refused with 403');
    await sendReply(page, text);
    await expect(alerts(page)).toContainText('Sent refused the request', within(20_000));
    await expect(replyBox(page)).toHaveValue(text);
    await expect(message(page, text)).toHaveCount(0);
    expect((await mock.messagesOf(contact.phone)).filter((held) => held.direction === 'OUTBOUND')).toHaveLength(0);
  });
});
