import { randomBytes } from 'node:crypto';
import { type Page, request } from '@playwright/test';
import { newContact, newPerson } from '../support/api';
import { BASE_URL } from '../support/env';
import { expect, test } from '../support/test';
import { alerts, hydrated } from '../support/ui';

const personRow = (page: Page, name: string) => page.getByTestId('people').getByRole('listitem').filter({ hasText: name });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

async function signInThroughTheForm(page: Page, username: string, password: string) {
  await page.goto('/sign-in');
  await hydrated(page);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.describe('adding people', () => {
  test('an admin adds a person with the form, and that person can sign in @cross', async ({ as, fresh }) => {
    const { page } = await as('admin');
    await page.goto('/team');
    const add = page.getByRole('region', { name: 'Add a person' });
    await add.getByRole('button', { name: 'Add person' }).click();
    await expect(add.getByText('Enter a username.')).toBeVisible();
    await expect(add.getByText('Enter the name to show.')).toBeVisible();
    await expect(add.getByText('Enter a password.')).toBeVisible();
    await expect(field(page, 'Username').first()).toBeFocused();

    const suffix = `${Date.now().toString(36).slice(-4)}${randomBytes(2).toString('hex')}`;
    const username = `e2e-add-${suffix}`;
    const name = `Added ${suffix}`;
    await add.getByLabel('Username').fill(username);
    await add.getByLabel('Name to show').fill(name);
    await add.getByLabel('Starting password', { exact: true }).fill('short');
    await add.getByRole('button', { name: 'Add person' }).click();
    await expect(add.getByText('Use at least 10 characters.')).toBeVisible();
    await add.getByLabel('Starting password', { exact: true }).fill('a-long-enough-password');
    await add.getByRole('button', { name: 'Add person' }).click();
    await expect(add.getByRole('status')).toContainText(`${name} was added. Give them the username and the password.`);
    await expect(add.getByLabel('Username')).toHaveValue('');
    await expect(personRow(page, name)).toContainText(username);
    await expect(personRow(page, name)).toContainText('Agent');
    await expect(personRow(page, name)).toContainText('Active');

    const person = await fresh();
    await signInThroughTheForm(person.page, username, 'a-long-enough-password');
    await expect(person.page).toHaveURL(/\/inbox$/);
    await expect(person.page.getByRole('banner').getByText(name, { exact: true })).toBeVisible();
    await person.page.goto('/team');
    await expect(personRow(person.page, name)).toContainText('(you)');
  });

  test('a taken user name and a bad user name are explained', async ({ as }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    await admin.page.goto('/team');
    const add = admin.page.getByRole('region', { name: 'Add a person' });
    await add.getByLabel('Username').fill(person.username.toUpperCase());
    await add.getByLabel('Name to show').fill('Same again');
    await add.getByLabel('Starting password', { exact: true }).fill('a-long-enough-password');
    await add.getByRole('button', { name: 'Add person' }).click();
    await expect(alerts(admin.page)).toContainText('That user name is taken.');
    await add.getByLabel('Username').fill('bad name!');
    await add.getByRole('button', { name: 'Add person' }).click();
    await expect(alerts(admin.page)).toContainText('The user name must be 2 to 32 characters');
    expect((await admin.api.post('/api/team', { username: 'x', displayName: 'X', role: 'agent', password: 'a-long-enough-password' })).status).toBe(400);
    expect((await admin.api.post('/api/team', { username: 'fine-name', displayName: 'X', role: 'owner', password: 'a-long-enough-password' })).status).toBe(400);
    expect((await admin.api.post('/api/team', { username: 'fine-name', displayName: ' ', role: 'agent', password: 'a-long-enough-password' })).status).toBe(400);
  });
});

test.describe('changing a person', () => {
  test('a role change takes effect on the next request of that person, both ways', async ({ as }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    const them = await as(person);
    await them.page.goto('/inbox');
    await expect(them.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Setup' })).toHaveCount(0);
    expect((await them.api.get('/api/setup')).status).toBe(403);

    await admin.page.goto('/team');
    await personRow(admin.page, person.displayName).getByRole('combobox', { name: `Role of ${person.displayName}` }).selectOption('admin');
    await expect(personRow(admin.page, person.displayName).locator('.pill', { hasText: 'Admin' })).toBeVisible();
    expect((await them.api.get('/api/setup')).status).toBe(200);
    await them.page.reload();
    await expect(them.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Setup' })).toBeVisible();
    await them.page.goto('/setup');
    await expect(them.page.getByRole('heading', { level: 1, name: 'Is everything connected?' })).toBeVisible();

    await personRow(admin.page, person.displayName).getByRole('combobox', { name: `Role of ${person.displayName}` }).selectOption('agent');
    await expect(personRow(admin.page, person.displayName).locator('.pill', { hasText: 'Agent' })).toBeVisible();
    expect((await them.api.get('/api/setup')).status).toBe(403);
    await them.page.goto('/setup');
    await expect(them.page).toHaveURL(/\/inbox$/);
  });

  test('deactivating ends the session on the next request, and reactivating does not bring it back @cross', async ({ as, fresh }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    const them = await as(person);
    const oldCookie = (await them.context.cookies()).find((cookie) => cookie.name === 'inbox_session')?.value ?? '';
    await them.page.goto('/inbox');
    await expect(them.page.getByTestId('filter-open')).toBeVisible();
    // The person holds a thread and has written a note, which stay.
    const contact = await newContact(admin.api);
    await them.api.post(`/api/threads/${contact.id}/assign`, { assignTo: person.id, expectedAssignee: null });
    await them.api.post(`/api/threads/${contact.id}/notes`, { body: 'A note from someone who leaves' });

    await admin.page.goto('/team');
    await personRow(admin.page, person.displayName).getByRole('button', { name: 'Deactivate' }).click();
    await expect(personRow(admin.page, person.displayName)).toContainText('Deactivated');
    await expect(personRow(admin.page, person.displayName).getByRole('button', { name: 'Reactivate' })).toBeVisible();

    // The next request of the open page is refused, and the page sends the person to sign in.
    expect((await them.api.get('/api/threads')).status).toBe(401);
    await them.page.getByTestId('filter-all').click();
    await expect(them.page).toHaveURL(/\/sign-in\?expired=1/);
    // And they cannot come back in.
    const again = await fresh();
    await signInThroughTheForm(again.page, person.username, person.password);
    await expect(alerts(again.page)).toContainText('The user name or the password is not correct.');
    // Their notes and their threads stay.
    const detail = (await admin.api.thread(contact.id)).body;
    expect(detail.assignedTo?.displayName).toBe(person.displayName);
    expect(detail.notes.map((note) => note.author.displayName)).toEqual([person.displayName]);

    await personRow(admin.page, person.displayName).getByRole('button', { name: 'Reactivate' }).click();
    await expect(personRow(admin.page, person.displayName)).toContainText('Active');
    await signInThroughTheForm(again.page, person.username, person.password);
    await expect(again.page).toHaveURL(/\/inbox$/);
    // The session from before the deactivation is gone for good.
    const check = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { cookie: `inbox_session=${oldCookie}` } });
    expect((await check.get('/api/threads')).status()).toBe(401);
    await check.dispose();
  });

  test('a reset password replaces the old one and ends the sessions of that person', async ({ as, fresh }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    const them = await as(person);
    await admin.page.goto('/team');
    await personRow(admin.page, person.displayName).getByRole('button', { name: 'Reset password' }).click();
    const dialog = admin.page.getByRole('dialog', { name: `Reset the password of ${person.displayName}` });
    await dialog.getByRole('button', { name: 'Set password' }).click();
    await expect(dialog.getByText('Enter a password.')).toBeVisible();
    await dialog.getByLabel('New password', { exact: true }).fill('short');
    await dialog.getByRole('button', { name: 'Set password' }).click();
    await expect(dialog.getByText('Use at least 10 characters.')).toBeVisible();
    await dialog.getByLabel('New password', { exact: true }).fill('a-brand-new-password');
    await dialog.getByRole('button', { name: 'Set password' }).click();
    await expect(dialog).toBeHidden();

    expect((await them.api.get('/api/threads')).status).toBe(401);
    const attempt = await fresh();
    await signInThroughTheForm(attempt.page, person.username, person.password);
    await expect(alerts(attempt.page)).toContainText('The user name or the password is not correct.');
    await signInThroughTheForm(attempt.page, person.username, 'a-brand-new-password');
    await expect(attempt.page).toHaveURL(/\/inbox$/);
  });

  test('an agent reads the list and has no add form, no role and no Deactivate @cross', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/team');
    await expect(page.getByTestId('people').getByRole('listitem')).not.toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Add a person' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reset password' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: /^Role of/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Change my password' })).toBeVisible();
  });
});

test.describe('my own password', () => {
  test('a wrong current password is refused, a new one ends my other sessions and keeps this one', async ({ as, fresh }) => {
    const admin = await as('admin');
    const person = await newPerson(admin.api);
    const here = await as(person);
    const elsewhere = await as(person);
    await here.page.goto('/team');
    const form = here.page.getByRole('region', { name: 'Change my password' });
    await form.getByRole('button', { name: 'Change my password' }).click();
    await expect(form.getByText('Enter your current password.')).toBeVisible();
    await form.getByLabel('Current password', { exact: true }).fill('not my password');
    await form.getByLabel('New password', { exact: true }).fill('a-brand-new-password');
    await form.getByRole('button', { name: 'Change my password' }).click();
    await expect(alerts(here.page)).toContainText('The current password is not correct.');
    await form.getByLabel('Current password', { exact: true }).fill(person.password);
    await form.getByLabel('New password', { exact: true }).fill('short');
    await form.getByRole('button', { name: 'Change my password' }).click();
    await expect(form.getByText('Use at least 10 characters.')).toBeVisible();
    await form.getByLabel('New password', { exact: true }).fill('a-brand-new-password');
    await form.getByRole('button', { name: 'Change my password' }).click();
    await expect(form.getByRole('status')).toContainText('Password changed');

    // This browser was given a new session, the other one ended.
    expect((await here.context.request.get('/api/threads')).status()).toBe(200);
    await here.page.reload();
    await expect(here.page).toHaveURL(/\/team$/);
    expect((await elsewhere.api.get('/api/threads')).status).toBe(401);

    const attempt = await fresh();
    await signInThroughTheForm(attempt.page, person.username, person.password);
    await expect(alerts(attempt.page)).toContainText('The user name or the password is not correct.');
    await signInThroughTheForm(attempt.page, person.username, 'a-brand-new-password');
    await expect(attempt.page).toHaveURL(/\/inbox$/);
  });
});
