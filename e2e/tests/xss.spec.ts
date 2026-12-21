import type { Page } from '@playwright/test';
import { newContact, unique } from '../support/api';
import { mock } from '../support/mock';
import { within } from '../support/env';
import { expect, test } from '../support/test';
import { addNote, filterButton, message, notes, openNotes, openThread, row, searchBox, sendReply, threadTitle } from '../support/ui';

// Every place where text from a contact, a colleague or the person at the keyboard is shown. Each payload would set window.__xss, open
// a dialog or leave an element behind if it were treated as HTML.
const PAYLOADS = [
  '<img src=x onerror="window.__xss=(window.__xss||0)+1">',
  '<script>window.__xss=(window.__xss||0)+1</script>',
  '"><svg onload="window.__xss=(window.__xss||0)+1">',
  '<a href="javascript:window.__xss=1">click</a>',
  '<style>body{display:none}</style>',
  `{{constructor.constructor("window.__xss=1")()}} \${window.__xss=1}`,
];

async function guard(page: Page) {
  page.on('dialog', (dialog) => {
    void dialog.dismiss();
    throw new Error(`A dialog opened: ${dialog.message()}`);
  });
}

async function nothingRan(page: Page) {
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(page.locator('main :is(img[src="x"], svg[onload], a[href^="javascript:" i], .bubble style, .bubble script, .note style, .note script, .person style)')).toHaveCount(0);
  await expect(page.locator('body')).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).display)).not.toBe('none');
}

test.describe('text is text', () => {
  test('a message from a contact, in the thread, the list preview and the search @cross', async ({ as }) => {
    const { page, api } = await as('ana');
    await guard(page);
    const contact = await newContact(api);
    await openThread(page, contact);
    for (const [index, payload] of PAYLOADS.entries()) {
      const text = `${payload} #${index}`;
      await mock.inbound({ from: contact.phone, text });
      await expect(page.getByTestId('message').filter({ has: page.locator('.msg-body', { hasText: `#${index}` }) })).toBeVisible(within(15_000));
      await expect(page.locator('.msg-body').filter({ hasText: `#${index}` })).toHaveText(text);
    }
    await nothingRan(page);
    await filterButton(page, 'all').click();
    await searchBox(page).fill(contact.label);
    await expect(row(page, contact.label)).toContainText('#5');
    // Looking for the markup finds the message and runs nothing.
    await searchBox(page).fill(PAYLOADS[0] as string);
    await expect(row(page, contact.label)).toBeVisible();
    await nothingRan(page);
    await searchBox(page).fill('<img src=nothing-matches-this>');
    await expect(page.getByText('Nothing matches "<img src=nothing-matches-this>" in this view.')).toBeVisible();
    await nothingRan(page);
  });

  test('a reply, a note and a label typed by staff @cross', async ({ as }) => {
    const { page, api } = await as('ben');
    await guard(page);
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    const reply = `${PAYLOADS[0]} reply ${unique('r')}`;
    await sendReply(page, reply);
    await expect(message(page, 'reply').filter({ hasText: reply })).toBeVisible();
    expect((await mock.messagesOf(contact.phone)).some((held) => held.message_body.content === reply)).toBe(true);

    const note = `${PAYLOADS[1]} ${PAYLOADS[2]} note`;
    await addNote(page, note);
    await expect(notes(page).locator('.note-text')).toHaveText(note);
    // The delete question shows the note as text too.
    await notes(page).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('dialog', { name: 'Delete this note?' }).locator('.note-text')).toHaveText(note);
    await page.keyboard.press('Escape');

    const token = unique('label').replace(' ', '-');
    const label = `<b>Bold</b> ${token} <img src=x onerror=window.__xss=1>`;
    await page.getByRole('button', { name: 'Edit label' }).click();
    await page.getByRole('textbox', { name: 'Label for this contact' }).fill(label);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(threadTitle(page)).toHaveText(label);
    await page.goto('/inbox');
    await searchBox(page).fill(token);
    await expect(row(page, '<b>Bold</b>')).toBeVisible();
    await nothingRan(page);
  });

  test('a colleague whose name is markup, in every place a name is shown', async ({ as }) => {
    const admin = await as('admin');
    const name = 'Mallory <img src=x onerror=window.__xss=1>'.slice(0, 60);
    const created = await admin.api.post('/api/team', { username: `e2e-x${Date.now().toString(36).slice(-6)}`, displayName: name, role: 'agent', password: 'a-long-password-here' });
    expect(created.status).toBe(201);
    const username = (created.body as { username: string }).username;
    const mallory = await as({ username, password: 'a-long-password-here' });
    await guard(mallory.page);
    await guard(admin.page);
    const contact = await newContact(admin.api);
    await openThread(mallory.page, contact);
    await expect(mallory.page.getByRole('banner').locator('.who')).toHaveText(name);
    await mallory.page.getByTestId('take').click();
    await expect(mallory.page.locator('.assign-line')).toHaveText(`Assigned to ${name}`);
    const text = unique('Reply by Mallory');
    await sendReply(mallory.page, text);
    await expect(message(mallory.page, text)).toContainText(`by ${name}`);
    await addNote(mallory.page, 'a note');
    await expect(notes(mallory.page)).toContainText(name);
    await nothingRan(mallory.page);

    await openThread(admin.page, contact);
    await expect(admin.page.locator('.assign-line')).toHaveText(`Assigned to ${name}`);
    await expect(admin.page.getByRole('combobox', { name: 'Assign to' }).locator('option', { hasText: 'Mallory' })).toHaveText(name);
    await openNotes(admin.page);
    await expect(notes(admin.page)).toContainText(name);
    await nothingRan(admin.page);
    await admin.page.goto('/team');
    await expect(admin.page.getByTestId('people').getByText(name, { exact: true })).toBeVisible();
    await nothingRan(admin.page);
  });

  test('a template value typed by staff is text in the preview and in the sent message', async ({ as }) => {
    const { page, api } = await as('ana');
    await guard(page);
    const contact = await newContact(api, { channel: 'whatsapp', at: 30 * 3_600_000 });
    await openThread(page, contact);
    await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'thanks_for_visiting' });
    const value = '<img src=x onerror=window.__xss=1>';
    await page.getByLabel('customer_name').fill(value);
    await expect(page.getByTestId('template-preview')).toContainText(`Hi ${value}, thank you`);
    await page.getByRole('button', { name: 'Send template' }).click();
    await expect(message(page, 'thank you for visiting')).toContainText(value);
    await nothingRan(page);
  });

  test('markup in the address and in the sign in form is not reflected as HTML', async ({ fresh }) => {
    const { page } = await fresh();
    await guard(page);
    const payload = encodeURIComponent('"><img src=x onerror=window.__xss=1>');
    await page.goto(`/sign-in?next=${payload}&expired=${payload}`);
    await page.getByLabel('Username').fill('<img src=x onerror=window.__xss=1>');
    await page.getByLabel('Password', { exact: true }).fill('<script>window.__xss=1</script>');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'The user name or the password is not correct.' })).toBeVisible();
    await nothingRan(page);
    await page.goto(`/inbox/${payload}`);
    await expect(page).toHaveURL(/\/sign-in/);
    await nothingRan(page);
  });
});
