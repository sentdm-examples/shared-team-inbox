import { newContact, unique } from '../support/api';
import { PASSPHRASE, within } from '../support/env';
import { mock } from '../support/mock';
import { expect, test } from '../support/test';
import { addNote, message, notes, openThread, replyBox, row, sendReply } from '../support/ui';

// A short smoke subset for the other engines: Firefox, WebKit, and WebKit with an iPhone 13 profile. CI runs it as the job `e2e (firefox and webkit smoke)`.
// The Chrome suite is the full one. These six tests walk the path a person takes through a shift: sign in, a message arrives without a refresh, take and
// reply, a note, a template on a closed WhatsApp window, and a STOP. WebKit with an iPhone viewport approximates Safari on iOS. It is not a real iPhone.
const HOUR = 3_600_000;

test.describe('smoke on Firefox and WebKit', () => {
  test('sign in with the form, and a wrong password is refused', async ({ fresh }) => {
    const { page } = await fresh();
    await page.goto('/sign-in');
    await page.getByLabel('Username').fill('ana');
    await page.locator('input[type=password]').fill('not the password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
    await page.locator('input[type=password]').fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/inbox/);
    await expect(row(page, /./).first()).toBeVisible();
  });

  test('a message that arrives shows in the list, unread, without a refresh', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await expect(row(page, /./).first()).toBeVisible();
    const phone = await mock.freshPhone();
    const text = unique('Arrives without a refresh');
    await mock.inbound({ from: phone, text, channel: 'sms' });
    await expect(row(page, text)).toBeVisible(within(30_000));
    await expect(row(page, text)).toHaveClass(/unread/);
  });

  test('take a thread and reply, and the status reaches Delivered', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms', text: 'Can I move my cleaning?' });
    await openThread(page, contact);
    await page.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(page.locator('.assign-line')).toHaveText('Assigned to Ana');
    const text = unique('Yes, Friday works');
    await sendReply(page, text);
    await expect(message(page, text)).toHaveAttribute('data-status', /DELIVERED|READ/, within(30_000));
  });

  test('an internal note is added and shown, and it is not sent', async ({ as }) => {
    const { page, api } = await as('ben');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    const text = unique('A note for the team');
    await addNote(page, text);
    await expect(notes(page).filter({ hasText: text })).toBeVisible();
    expect((await mock.messagesOf(contact.phone)).filter((held) => held.direction === 'OUTBOUND')).toHaveLength(0);
  });

  test('a closed WhatsApp window offers only a template, and the template is sent', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', text: 'Can I change my visit?', at: 30 * HOUR });
    await openThread(page, contact);
    await expect(page.getByTestId('window-banner')).toContainText('WhatsApp window closed since');
    await expect(replyBox(page)).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'reopen_conversation' });
    await page.getByLabel('customer_name').fill('Priya');
    await page.getByLabel('business_name').fill('Maple Street Dental');
    await page.getByRole('button', { name: 'Send template' }).click();
    const sent = message(page, 'Hi Priya, this is Maple Street Dental.');
    await expect(sent).toBeVisible();
    await expect(sent).toHaveAttribute('data-status', /DELIVERED|READ/, within(30_000));
  });

  test('STOP turns replies off with a banner, and START turns them back on', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    await expect(replyBox(page)).toBeEnabled();
    await mock.inbound({ from: contact.phone, text: 'STOP' });
    await expect(page.getByTestId('optout-banner')).toContainText('This contact opted out', within(30_000));
    await expect(replyBox(page)).toBeDisabled();
    await mock.inbound({ from: contact.phone, text: 'START' });
    await expect(page.getByTestId('optout-banner')).toHaveCount(0, within(30_000));
    await expect(replyBox(page)).toBeEnabled();
  });
});
