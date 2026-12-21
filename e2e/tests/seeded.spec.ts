import { THREAD } from '../support/env';
import { expect, test } from '../support/test';
import { message, messages, openFromList, replyBox, sendButton } from '../support/ui';

// What the conversations of the demo look like. These tests read the seeded threads and change nothing in them.

test.describe('the seeded conversations', () => {
  test('Daniel Okafor: an open WhatsApp window with its countdown, and free text on WhatsApp @cross', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.daniel.name);
    const banner = page.getByTestId('window-banner');
    await expect(banner).toContainText('WhatsApp window open, closes in');
    await expect(banner).toContainText('Free text can be sent on WhatsApp until then.');
    await expect(page.getByRole('combobox', { name: 'Reply on' })).toHaveValue('whatsapp');
    await expect(page.getByRole('combobox', { name: 'Reply on' }).locator('option')).toHaveText(['SMS', 'WhatsApp', 'Auto']);
    await expect(replyBox(page)).toBeEnabled();
    await expect(page.locator('.assign-line')).toHaveText('Assigned to Ana');
  });

  test('Priya Raman: the window is closed, only a template is offered, and the failed send says why @cross', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.priya.name);
    await expect(page.getByTestId('window-banner')).toContainText('WhatsApp window closed since');
    await expect(page.getByTestId('window-banner')).toContainText('only a template can be sent on WhatsApp');
    const banner = page.getByTestId('blocked-banner');
    await expect(banner).toContainText('The last message failed');
    await expect(banner).toContainText('WHATSAPP_TEMPLATE_REQUIRED');
    await expect(banner).toContainText('Only a template message can be sent outside the 24-hour customer service window');
    await expect(replyBox(page)).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Template' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send template' })).toBeDisabled();
    await expect(page.getByText('Internal notes (1)')).toBeVisible();
  });

  test('Tom Becker: a contact who never replied can only get a template, and the blocked send says why', async ({ as }) => {
    const { page } = await as('ben');
    await openFromList(page, THREAD.tom.name);
    await expect(page.getByTestId('blocked-banner')).toContainText('CONVERSATION_TEMPLATE_REQUIRED');
    await expect(page.getByText('This contact has not replied and no approved template went out in the last 7 days.').first()).toBeVisible();
    await expect(replyBox(page)).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Template' })).toBeVisible();
  });

  test('Grace Chen: opted out, so the composer is off and the filtered message says why @cross', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.grace.name);
    await expect(page.getByTestId('optout-banner')).toContainText('This contact opted out. Sent will not deliver messages on any channel.');
    await expect(page.getByText('Replies are off because this contact opted out.')).toBeVisible();
    await expect(replyBox(page)).toBeDisabled();
    await expect(sendButton(page)).toBeDisabled();
    await expect(page.getByTestId('blocked-banner')).toContainText('BUSINESS_004');
    await expect(page.getByTestId('template-toggle')).toHaveCount(0);
  });

  test('Aisha Bello: one thread with messages from SMS and WhatsApp, each tagged', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.aisha.name);
    await expect(messages(page).locator('.chan', { hasText: 'SMS' }).first()).toBeVisible();
    await expect(messages(page).locator('.chan', { hasText: 'WhatsApp' }).first()).toBeVisible();
  });

  test('Sofia Rossi: HTML in a message is text, and nothing runs', async ({ as }) => {
    const { page } = await as('ana');
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await openFromList(page, THREAD.sofia.name);
    await expect(message(page, '<b>this</b>')).toBeVisible();
    await expect(message(page, '<script>alert(1)</script>')).toBeVisible();
    await expect(page.locator('.bubble b, .bubble script')).toHaveCount(0);
    expect(dialogs).toEqual([]);
  });

  test('Noah Adams: a message with no text is not an empty bubble', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.noah.name);
    await expect(page.getByText('No text in this message (it may be a photo, a file or a reaction).')).toBeVisible();
  });

  test('Elena Petrova: line breaks of a message are kept', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.elena.name);
    await expect(messages(page).first()).toBeVisible();
    const bodies = await messages(page).locator('.msg-body').allInnerTexts();
    expect(bodies.some((body) => body.includes('\n'))).toBe(true);
  });

  test('Ken Watanabe: a finished thread says Done and offers Reopen', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.ken.name);
    await expect(page.getByTestId('status-toggle')).toHaveText('Reopen');
    await expect(page.locator('.thread-sub').getByText('Done', { exact: true })).toBeVisible();
  });

  test('Luis Herrera: an RCS thread is answered on RCS, and Ben holds it', async ({ as }) => {
    const { page } = await as('ben');
    await openFromList(page, THREAD.luis.name);
    await expect(page.getByRole('combobox', { name: 'Reply on' })).toHaveValue('rcs');
    await expect(page.locator('.assign-line')).toHaveText('Assigned to Ben');
    await expect(page.getByTestId('release')).toBeVisible();
  });

  test('Maria Lopez: the plain unread SMS thread has no window and no banner', async ({ as }) => {
    const { page } = await as('chen');
    await openFromList(page, THREAD.maria.name);
    await expect(page.getByTestId('window-banner')).toHaveCount(0);
    await expect(page.getByTestId('blocked-banner')).toHaveCount(0);
    await expect(message(page, 'Can I move my cleaning from Tuesday to Thursday?')).toBeVisible();
  });
});
