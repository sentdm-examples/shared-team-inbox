import { expect, type Locator, type Page } from '@playwright/test';
import type { NewContact } from './api';

// Selectors the specs share. They use roles, labels and the data-testid hooks of the app, never CSS classes.
export const filterButton = (page: Page, name: 'open' | 'mine' | 'unassigned' | 'unread' | 'blocked' | 'done' | 'all') => page.getByTestId(`filter-${name}`);
export const filterCount = (page: Page, name: Parameters<typeof filterButton>[1]) => filterButton(page, name).locator('.count');
export const searchBox = (page: Page) => page.getByRole('searchbox', { name: 'Search threads' });
export const rows = (page: Page) => page.getByTestId('thread-row');
export const row = (page: Page, title: string | RegExp) => rows(page).filter({ hasText: title });
export const messages = (page: Page) => page.getByTestId('message');
export const message = (page: Page, text: string | RegExp) => messages(page).filter({ hasText: text });
export const replyBox = (page: Page) => page.getByRole('textbox', { name: 'Reply text' });
export const sendButton = (page: Page) => page.getByTestId('reply-send');
export const noteBox = (page: Page) => page.getByRole('textbox', { name: 'Add a note for your team' });
export const notes = (page: Page) => page.getByTestId('note');
// The messages the page announces as alerts. Next.js keeps an empty alert of its own for route changes, so an empty one does not count.
export const alerts = (page: Page) => page.getByRole('alert').filter({ hasText: /\S/ });
export const threadTitle = (page: Page) => page.getByRole('heading', { level: 1 });

// Opens a thread by its address and waits until it has loaded.
export async function openThread(page: Page, thread: Pick<NewContact, 'id' | 'label'> | { id: string; name: string }) {
  await page.goto(`/inbox/${thread.id}`);
  const name = 'label' in thread ? thread.label : thread.name;
  await expect(threadTitle(page)).toHaveText(name);
  await expect(page.getByTestId('refresh-thread')).toBeVisible();
}

// Finds a thread through the search box and opens it from the list, the way a person does.
export async function openFromList(page: Page, text: string, title: string | RegExp = text) {
  await page.goto('/inbox');
  await filterButton(page, 'all').click();
  await searchBox(page).fill(text);
  await row(page, title).first().click();
  await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]+$/);
}

// Types a reply and sends it. `how` is the way a person sends: the button, or Ctrl+Enter.
export async function sendReply(page: Page, text: string, how: 'button' | 'keyboard' = 'button') {
  await replyBox(page).fill(text);
  if (how === 'keyboard') await replyBox(page).press('Control+Enter');
  else await sendButton(page).click();
}

export async function addNote(page: Page, text: string) {
  const details = page.getByTestId('notes');
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open))) await details.locator('summary').click();
  await noteBox(page).fill(text);
  await page.getByTestId('note-add').click();
}

export async function openNotes(page: Page) {
  const details = page.getByTestId('notes');
  if (!(await details.evaluate((node) => (node as HTMLDetailsElement).open))) await details.locator('summary').click();
}

// Waits until React has taken over the first form of the page. A press of a button before that submits the form the browser's way and reloads the page.
export const hydrated = (page: Page) => page.waitForFunction(() => Object.keys(document.querySelector('form') ?? {}).some((key) => key.startsWith('__reactProps')));

export const bubbleStatus = (bubble: Locator) => bubble.getAttribute('data-status');

// The messages of the open thread as plain data, oldest first.
export async function timeline(page: Page): Promise<{ direction: string; status: string; text: string }[]> {
  return messages(page).evaluateAll((nodes) =>
    nodes.map((node) => ({
      direction: node.getAttribute('data-direction') ?? '',
      status: node.getAttribute('data-status') ?? '',
      text: node.querySelector('.msg-body')?.textContent ?? '',
    })),
  );
}
