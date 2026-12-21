import { newContact, unique } from '../support/api';
import { mock } from '../support/mock';
import { within } from '../support/env';
import { expect, test } from '../support/test';
import { addNote, filterButton, message, noteBox, notes, openNotes, openThread, row, rows, searchBox, sendReply, threadTitle } from '../support/ui';

const take = (page: import('@playwright/test').Page) => page.getByTestId('take');
const release = (page: import('@playwright/test').Page) => page.getByTestId('release');
const assignLine = (page: import('@playwright/test').Page, text: string) => page.locator('.assign-line').filter({ hasText: text });

test.describe('who holds a thread', () => {
  test('Take assigns the thread to the person and Release gives it back @cross', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    await expect(assignLine(page, 'Unassigned')).toBeVisible();
    await expect(release(page)).toHaveCount(0);

    await take(page).click();
    await expect(assignLine(page, 'Assigned to Ana')).toBeVisible();
    await expect(take(page)).toHaveCount(0);
    await expect(release(page)).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Assign to' })).toHaveValue((await api.me()).id);
    // The list shows the owner on the row and under Mine.
    await expect(row(page, contact.label).locator('.avatar')).toHaveAttribute('title', 'Assigned to Ana', within(15_000));
    await filterButton(page, 'mine').click();
    await searchBox(page).fill(contact.label);
    await expect(row(page, contact.label)).toBeVisible();

    await release(page).click();
    await expect(assignLine(page, 'Unassigned')).toBeVisible();
    await expect(take(page)).toBeVisible();
    expect((await api.thread(contact.id)).body.assignedTo).toBeNull();
    await expect(row(page, contact.label)).toHaveCount(0, within(15_000));
  });

  test('an agent cannot take or release a thread that someone else holds, an admin can', async ({ as }) => {
    const ana = await as('ana');
    const ben = await as('ben');
    const admin = await as('admin');
    const contact = await newContact(ana.api);
    expect((await ana.api.post(`/api/threads/${contact.id}/assign`, { assignTo: (await ana.api.me()).id, expectedAssignee: null })).status).toBe(200);

    await openThread(ben.page, contact);
    await expect(assignLine(ben.page, 'Assigned to Ana')).toBeVisible();
    await expect(take(ben.page)).toHaveCount(0);
    await expect(release(ben.page)).toHaveCount(0);
    await expect(ben.page.getByRole('combobox', { name: 'Assign to' })).toHaveCount(0);
    // The API says the same to Ben, whatever the browser shows.
    const benId = (await ben.api.me()).id;
    for (const assignTo of [benId, null]) {
      const refused = await ben.api.post(`/api/threads/${contact.id}/assign`, { assignTo });
      expect(refused.status, JSON.stringify(assignTo)).toBe(403);
      expect(refused.body).toMatchObject({ code: 'not_allowed' });
    }
    expect((await ana.api.thread(contact.id)).body.assignedTo?.displayName).toBe('Ana');

    await openThread(admin.page, contact);
    await expect(take(admin.page)).toBeVisible();
    await take(admin.page).click();
    await expect(assignLine(admin.page, 'Assigned to Admin')).toBeVisible();
  });

  test('the holder hands the thread to a colleague, who then holds it', async ({ as }) => {
    const ana = await as('ana');
    const ben = await as('ben');
    const contact = await newContact(ana.api);
    await openThread(ana.page, contact);
    await take(ana.page).click();
    await expect(assignLine(ana.page, 'Assigned to Ana')).toBeVisible();
    await openThread(ben.page, contact);
    await expect(assignLine(ben.page, 'Assigned to Ana')).toBeVisible();
    await expect(release(ben.page)).toHaveCount(0);

    await ana.page.getByRole('combobox', { name: 'Assign to' }).selectOption({ label: 'Ben' });
    await expect(assignLine(ana.page, 'Assigned to Ben')).toBeVisible();
    // Ana has let go: no Release, no Assign to, and no Take on a thread that Ben holds.
    await expect(release(ana.page)).toHaveCount(0);
    await expect(ana.page.getByRole('combobox', { name: 'Assign to' })).toHaveCount(0);
    await expect(take(ana.page)).toHaveCount(0);
    // Ben's open page picks it up on its next poll.
    await expect(assignLine(ben.page, 'Assigned to Ben')).toBeVisible(within(15_000));
    await expect(release(ben.page)).toBeVisible();
    await expect(row(ben.page, contact.label).locator('.avatar')).toHaveAttribute('title', 'Assigned to Ben', within(15_000));
  });

  test('a thread cannot be handed to someone who is not a person of the inbox', async ({ as }) => {
    const { api } = await as('ana');
    const contact = await newContact(api);
    const unknown = await api.post(`/api/threads/${contact.id}/assign`, { assignTo: '00000000-0000-4000-8000-000000000000' });
    expect(unknown.status).toBe(400);
    expect(unknown.body).toMatchObject({ code: 'unknown_user' });
    const garbage = await api.post(`/api/threads/${contact.id}/assign`, { assignTo: 42 });
    expect(garbage.status).toBe(400);
    expect((await api.thread(contact.id)).body.assignedTo).toBeNull();
  });

  test('replying on a thread someone else holds asks first, and Cancel changes nothing', async ({ as }) => {
    const ana = await as('ana');
    const ben = await as('ben');
    const contact = await newContact(ana.api);
    await ana.api.post(`/api/threads/${contact.id}/assign`, { assignTo: (await ana.api.me()).id, expectedAssignee: null });
    await openThread(ben.page, contact);
    const text = unique('Ben writes');
    await ben.page.getByRole('textbox', { name: 'Reply text' }).fill(text);
    await ben.page.getByTestId('reply-send').click();
    const dialog = ben.page.getByRole('dialog', { name: 'Take this thread?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Ana is working on this thread. Take it and send?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(ben.page.getByRole('textbox', { name: 'Reply text' })).toHaveValue(text);
    expect((await mock.messagesOf(contact.phone)).filter((held) => held.direction === 'OUTBOUND')).toHaveLength(0);
    expect((await ana.api.thread(contact.id)).body.assignedTo?.displayName).toBe('Ana');

    // Taking over is a choice: the reply goes out and Ben holds the thread.
    await ben.page.getByTestId('reply-send').click();
    await dialog.getByRole('button', { name: 'Take it and send' }).click();
    await expect(message(ben.page, text)).toBeVisible();
    await expect(assignLine(ben.page, 'Assigned to Ben')).toBeVisible();
    expect((await ana.api.thread(contact.id)).body.assignedTo?.displayName).toBe('Ben');
  });
});

test.describe('internal notes', () => {
  test('two people write notes, each sees the other, and only the author or an admin can delete @cross', async ({ as }) => {
    const ana = await as('ana');
    const ben = await as('ben');
    const admin = await as('admin');
    const contact = await newContact(ana.api);
    const first = unique('Ana: patient prefers mornings');
    const second = unique('Ben: called back, no answer');

    await openThread(ana.page, contact);
    await openNotes(ana.page);
    await noteBox(ana.page).fill(first);
    await noteBox(ana.page).press('Control+Enter');
    await expect(notes(ana.page).filter({ hasText: first })).toContainText('Ana');
    await expect(noteBox(ana.page)).toHaveValue('');
    await expect(ana.page.getByText('Internal notes (1)')).toBeVisible();

    await openThread(ben.page, contact);
    await openNotes(ben.page);
    const anasNote = notes(ben.page).filter({ hasText: first });
    await expect(anasNote).toContainText('Ana');
    await expect(anasNote.getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await addNote(ben.page, second);
    await expect(ben.page.getByText('Internal notes (2)')).toBeVisible();
    // Ben's note and Ana's note reach the other page within a poll, with their authors.
    await expect(notes(ana.page).filter({ hasText: second })).toContainText('Ben', within(15_000));
    await expect(notes(ana.page).filter({ hasText: first }).getByRole('button', { name: 'Delete' })).toBeVisible();
    await expect(notes(ana.page).filter({ hasText: second }).getByRole('button', { name: 'Delete' })).toHaveCount(0);
    // The API agrees.
    const bens = (await ana.api.thread(contact.id)).body.notes.find((note) => note.body === second);
    const refused = await ana.api.delete(`/api/threads/${contact.id}/notes/${bens?.id}`);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: 'not_allowed' });

    // Deleting asks first. Escape closes the question and focus goes back to the button.
    const mine = notes(ben.page).filter({ hasText: second });
    await mine.getByRole('button', { name: 'Delete' }).click();
    const dialog = ben.page.getByRole('dialog', { name: 'Delete this note?' });
    await expect(dialog).toContainText(second);
    await ben.page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(mine.getByRole('button', { name: 'Delete' })).toBeFocused();
    await expect(mine).toHaveCount(1);
    await mine.getByRole('button', { name: 'Delete' }).click();
    await dialog.getByRole('button', { name: 'Delete note' }).click();
    await expect(mine).toHaveCount(0);

    // An admin can delete a note of someone else.
    await openThread(admin.page, contact);
    await openNotes(admin.page);
    await notes(admin.page).filter({ hasText: first }).getByRole('button', { name: 'Delete' }).click();
    await admin.page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete note' }).click();
    await expect(notes(admin.page)).toHaveCount(0);
    expect((await ana.api.thread(contact.id)).body.notes).toEqual([]);
  });

  test('a note needs text, keeps its line breaks and stops at 2000 characters', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    await openNotes(page);
    await expect(page.getByTestId('note-add')).toBeDisabled();
    await noteBox(page).fill('   ');
    await expect(page.getByTestId('note-add')).toBeDisabled();
    await expect(noteBox(page)).toHaveAttribute('maxlength', '2000');
    await noteBox(page).fill('first line\nsecond line');
    await page.getByTestId('note-add').click();
    await expect(notes(page)).toHaveCount(1);
    expect(await notes(page).locator('.note-text').textContent()).toBe('first line\nsecond line');
    const tooLong = await api.post(`/api/threads/${contact.id}/notes`, { body: 'x'.repeat(2001) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toMatchObject({ code: 'invalid_note' });
    const exact = await api.post(`/api/threads/${contact.id}/notes`, { body: 'y'.repeat(2000) });
    expect(exact.status).toBe(200);
  });
});

test.describe('unread and read', () => {
  test('a new message makes the thread unread for everyone, opening it clears that for everyone, and Mark unread brings it back @cross', async ({ as }) => {
    const ana = await as('ana');
    const ben = await as('ben');
    const contact = await newContact(ana.api, { text: 'First message' });
    const unread = (page: import('@playwright/test').Page) => row(page, contact.label);

    await ana.page.goto('/inbox');
    await searchBox(ana.page).fill(contact.label);
    await expect(unread(ana.page)).toHaveAccessibleName(new RegExp(`${contact.label}.*1 unread`));
    await expect(unread(ana.page).locator('.count-badge')).toContainText('1');
    await filterButton(ana.page, 'unread').click();
    await expect(unread(ana.page)).toBeVisible();

    await mock.inbound({ from: contact.phone, text: 'Second message' });
    await expect(unread(ana.page)).toHaveAccessibleName(new RegExp(`${contact.label}.*2 unread`), within(15_000));

    // Ben opens it: for Ana it is read now, because read state belongs to the thread.
    await openThread(ben.page, contact);
    await expect(message(ben.page, 'Second message')).toBeVisible();
    await expect(unread(ana.page)).toHaveCount(0, within(30_000));
    await filterButton(ana.page, 'open').click();
    await expect(unread(ana.page)).not.toHaveAccessibleName(/unread/);
    await expect(unread(ana.page).locator('.count-badge')).toHaveCount(0);

    // Mark unread puts the last message back as unread, for both.
    await ben.page.getByTestId('mark-unread').click();
    await expect(unread(ana.page)).toHaveAccessibleName(new RegExp(`${contact.label}.*1 unread`), within(15_000));
    // Ben stays on the thread, and its next poll does not mark it read again behind his back.
    await ben.page.waitForResponse((response) => response.url().endsWith(`/api/threads/${contact.id}`) && response.request().method() === 'GET', within(15_000));
    expect((await ana.api.thread(contact.id)).body.unread).toBeGreaterThan(0);
  });

  test('a message that arrives while the thread is open is read at once', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'Hello' });
    await openThread(page, contact);
    await expect(async () => expect((await api.thread(contact.id)).body.unread).toBe(0)).toPass();
    await mock.inbound({ from: contact.phone, text: 'Are you still there?' });
    await expect(message(page, 'Are you still there?')).toBeVisible(within(15_000));
    await expect(async () => expect((await api.thread(contact.id)).body.unread).toBe(0)).toPass();
  });

  test('sending a reply marks the thread read', async ({ as }) => {
    const { page, api } = await as('chen');
    const contact = await newContact(api, { text: 'Hello' });
    expect((await api.thread(contact.id)).body.unread).toBe(1);
    await page.goto(`/inbox/${contact.id}`);
    await expect(async () => expect((await api.thread(contact.id)).body.unread).toBe(0)).toPass();
    await sendReply(page, unique('Hi'));
    await expect(message(page, 'Hi')).toBeVisible();
    expect((await api.thread(contact.id)).body.unread).toBe(0);
  });
});

test.describe('done and open', () => {
  test('Mark done moves a thread to Done and Reopen brings it back @cross', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await page.goto('/inbox');
    await searchBox(page).fill(contact.label);
    await expect(row(page, contact.label)).toBeVisible();
    await row(page, contact.label).click();
    await expect(threadTitle(page)).toHaveText(contact.label);

    await page.getByTestId('status-toggle').click();
    await expect(page.getByTestId('status-toggle')).toHaveText('Reopen');
    await expect(page.locator('.thread-sub').getByText('Done', { exact: true })).toBeVisible();
    await expect(row(page, contact.label)).toHaveCount(0);
    await filterButton(page, 'done').click();
    await expect(row(page, contact.label)).toBeVisible();
    await expect(row(page, contact.label).getByText('Done', { exact: true })).toBeVisible();
    expect((await api.thread(contact.id)).body.status).toBe('done');

    await page.getByTestId('status-toggle').click();
    await expect(page.getByTestId('status-toggle')).toHaveText('Mark done');
    await expect(row(page, contact.label)).toHaveCount(0);
    await filterButton(page, 'open').click();
    await expect(row(page, contact.label)).toBeVisible();
  });

  test('a new message from the contact reopens a finished thread', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    expect((await api.post(`/api/threads/${contact.id}/status`, { status: 'done' })).status).toBe(200);
    await openThread(page, contact);
    await expect(page.getByTestId('status-toggle')).toHaveText('Reopen');
    await mock.inbound({ from: contact.phone, text: 'One more thing' });
    await expect(message(page, 'One more thing')).toBeVisible(within(15_000));
    await expect(page.getByTestId('status-toggle')).toHaveText('Mark done', within(15_000));
    expect((await api.thread(contact.id)).body.status).toBe('open');
  });

  test('a status other than open or done is refused', async ({ as }) => {
    const { api } = await as('ana');
    const contact = await newContact(api);
    const refused = await api.post(`/api/threads/${contact.id}/status`, { status: 'archived' });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: 'invalid_status' });
  });
});

test.describe('the label of a thread', () => {
  test('a label can be added, changed and cleared, and it stops at 80 characters', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { label: 'Before' });
    await openThread(page, contact);
    await page.getByRole('button', { name: 'Edit label' }).click();
    const field = page.getByRole('textbox', { name: 'Label for this contact' });
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('maxlength', '80');
    const name = unique('After');
    await field.fill(name);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(threadTitle(page)).toHaveText(name);

    // Cancel keeps the label.
    await page.getByRole('button', { name: 'Edit label' }).click();
    await page.getByRole('textbox', { name: 'Label for this contact' }).fill('Not saved');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(threadTitle(page)).toHaveText(name);

    // An empty label puts the number back as the title.
    await page.getByRole('button', { name: 'Edit label' }).click();
    await page.getByRole('textbox', { name: 'Label for this contact' }).fill('');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(threadTitle(page)).toHaveText(/\+1[ \d-]+555[ -]?01\d\d/);
    await expect(page.getByRole('button', { name: 'Add label' })).toBeVisible();

    const tooLong = await api.patch(`/api/threads/${contact.id}`, { label: 'x'.repeat(81) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toMatchObject({ code: 'invalid_label' });
  });
});

test.describe('reading from Sent', () => {
  test('Refresh this thread brings a message the webhook never delivered', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    const text = unique('Silent message');
    await mock.inbound({ from: contact.phone, text, deliver: false });
    await expect(message(page, text)).toHaveCount(0);
    await page.getByTestId('refresh-thread').click();
    await expect(message(page, text)).toBeVisible();
    const found = (await api.thread(contact.id)).body.messages.find((entry) => entry.body === text);
    expect(found?.source).toBe('sync');
  });

  test('Refresh from Sent brings a new contact whose message the webhook never delivered', async ({ as }) => {
    const { page, api } = await as('ben');
    const phone = await mock.freshPhone();
    const text = unique('Message without a webhook');
    await mock.inbound({ from: phone, text, deliver: false });
    await page.goto('/inbox');
    await filterButton(page, 'all').click();
    await searchBox(page).fill(phone.slice(-4));
    await page.getByTestId('sync').click();
    await expect(rows(page).filter({ hasText: text })).toBeVisible();
    const thread = await api.waitForThread(phone);
    expect(thread.lastMessagePreview).toBe(text);
  });
});
