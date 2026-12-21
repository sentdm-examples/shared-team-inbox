import { newContact, unique } from '../support/api';
import { audit } from '../support/axe';
import { THREAD, within } from '../support/env';
import { mock } from '../support/mock';
import { expect, test } from '../support/test';
import { addNote, filterButton, notes, openFromList, openNotes, openThread, searchBox, sendReply } from '../support/ui';

// An accessibility check with axe on every page and on the states that change what a page holds (see support/axe.ts: it fails on a serious or a critical
// violation, and no rule is switched off), the accessibility tree of the thread view, landmarks, names and focus. It is an automated scan and checks of
// accessible names. It is not a session with a screen reader: VoiceOver, NVDA and JAWS were not run.
const HOUR = 3_600_000;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test(`the start page, the sign in page and the 404 page`, async ({ fresh, problems }, info) => {
      problems.allow(/HTTP 404 \/no-such-page/);
      const { page } = await fresh();
      for (const path of ['/', '/sign-in', '/sign-in?expired=1', '/no-such-page']) {
        await page.goto(path);
        await expect(page.getByRole('main')).toBeVisible();
        await audit(page, path, info);
      }
    });

    test(`the inbox with a thread open: free text, closed window with a blocked banner, opted out`, async ({ as }, info) => {
      const { page } = await as('ana');
      await page.goto('/inbox');
      await expect(page.getByTestId('thread-row').first()).toBeVisible();
      await audit(page, 'the inbox with no thread open', info);
      await openFromList(page, THREAD.daniel.name);
      await expect(page.getByRole('textbox', { name: 'Reply text' })).toBeVisible();
      await audit(page, 'an open thread with free text', info);
      await openFromList(page, THREAD.priya.name);
      await expect(page.getByTestId('blocked-banner')).toBeVisible();
      await audit(page, 'a closed window with a blocked banner and a template form', info);
      await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'reopen_conversation' });
      await audit(page, 'a template form with variables', info);
      await openFromList(page, THREAD.grace.name);
      await expect(page.getByTestId('optout-banner')).toBeVisible();
      await audit(page, 'an opted out thread', info);
    });

    test(`the notes and the dialogs`, async ({ as }, info) => {
      const { page, api } = await as('ben');
      const contact = await newContact(api);
      await openThread(page, contact);
      await addNote(page, unique('A note for the audit'));
      await audit(page, 'notes open', info);
      await notes(page).getByRole('button', { name: 'Delete' }).click();
      await expect(page.getByRole('dialog', { name: 'Delete this note?' })).toBeVisible();
      await audit(page, 'the delete note dialog', info);
      await page.keyboard.press('Escape');
    });

    test(`the team page for an admin and for an agent, and the setup page`, async ({ as }, info) => {
      const admin = await as('admin');
      await admin.page.goto('/team');
      await expect(admin.page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
      await expect(admin.page.getByTestId('people').getByRole('listitem').first()).toBeVisible();
      await audit(admin.page, 'the team page as an admin', info);
      await admin.page.getByRole('button', { name: 'Reset password' }).first().click();
      await expect(admin.page.getByRole('dialog')).toBeVisible();
      await audit(admin.page, 'the reset password dialog', info);
      await admin.page.keyboard.press('Escape');
      await admin.page.goto('/setup');
      await expect(admin.page.getByTestId('setup-webhook')).toBeVisible();
      await audit(admin.page, 'the setup page', info);
      const agent = await as('chen');
      await agent.page.goto('/team');
      await expect(agent.page.getByTestId('people').getByRole('listitem').first()).toBeVisible();
      await audit(agent.page, 'the team page as an agent', info);
    });
  });
}

test.describe('landmarks, names and focus', () => {
  test('the inbox has one banner, one main, a labelled navigation, and a named region for the list and for the thread', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.daniel.name);
    await openNotes(page);
    await expect(page.getByRole('banner')).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Threads', exact: true })).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Thread', exact: true })).toHaveCount(1);
    await expect(page.getByRole('log', { name: 'Messages' })).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'Filter threads' })).toHaveCount(1);
    // Every field has a name a screen reader can read, and every filter says whether it is on.
    for (const control of ['Search threads', 'Channel', 'Reply on', 'Reply text', 'Assign to', 'Add a note for your team']) {
      await expect(page.getByRole(control === 'Search threads' ? 'searchbox' : control === 'Reply text' || control === 'Add a note for your team' ? 'textbox' : control === 'Channel' || control === 'Reply on' || control === 'Assign to' ? 'combobox' : 'textbox', { name: control, exact: true })).toHaveCount(1);
    }
    for (const filter of ['open', 'mine', 'unassigned', 'unread', 'blocked', 'done', 'all'] as const) await expect(filterButton(page, filter)).toHaveAttribute('aria-pressed', /true|false/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('the inbox page without a thread still has a heading for a screen reader', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('each message says who wrote it, for a screen reader', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.daniel.name);
    await expect(page.getByRole('article', { name: 'Message from the contact' }).first()).toBeAttached();
    await expect(page.getByRole('article', { name: /^Message from your team/ }).first()).toBeAttached();
  });

  test('tab order follows the page: skip link, top bar, filters, search, the list, then the thread', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.daniel.name);
    await page.goto('/inbox');
    await expect(page.getByTestId('thread-row').first()).toBeVisible();
    const names: string[] = [];
    for (let step = 0; step < 18; step++) {
      await page.keyboard.press('Tab');
      names.push(await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        const label = element?.getAttribute('aria-label') ?? element?.textContent ?? '';
        const labelled = element?.id ? document.querySelector(`label[for="${element.id}"]`)?.textContent : null;
        return `${(labelled ?? label).replace(/\s+/g, ' ').trim()}|${element?.tagName.toLowerCase()}`;
      }));
    }
    const at = (name: RegExp) => names.findIndex((entry) => name.test(entry));
    const order = [/^Skip to content\|a/, /^Maple Street Dental\|a/, /^Inbox\|a/, /^Team\|a/, /^Sign out\|button/, /^Open\s*\d*\|button/, /^Mine\s*\d*\|button/, /^Unassigned/, /^Unread/, /^Blocked/, /^Done/, /^All/, /^Search threads\|input/, /^Channel\|select/, /^Refresh from Sent\|button/].map(at);
    expect(order.every((index) => index >= 0), `tab stops seen: ${names.join(' > ')}`).toBe(true);
    expect([...order].sort((a, b) => a - b), `tab stops seen: ${names.join(' > ')}`).toEqual(order);
    expect(names.slice(order.at(-1)! + 1).some((entry) => /^Daniel Okafor|^Chloe Martin|, \d+ unread|\|a$/.test(entry))).toBe(true);
  });

  test('Enter opens the focused thread, and Space or Enter toggles a filter', async ({ as }) => {
    const { page } = await as('ana');
    await page.goto('/inbox');
    const done = filterButton(page, 'done');
    await done.focus();
    await page.keyboard.press('Enter');
    await expect(done).toHaveAttribute('aria-pressed', 'true');
    await searchBox(page).fill(THREAD.ken.name);
    await expect(page.getByTestId('thread-row').filter({ hasText: THREAD.ken.name })).toBeVisible();
    await filterButton(page, 'all').focus();
    await page.keyboard.press('Space');
    await expect(filterButton(page, 'all')).toHaveAttribute('aria-pressed', 'true');
    await searchBox(page).fill(THREAD.ken.name);
    const link = page.getByTestId('thread-row').filter({ hasText: THREAD.ken.name });
    // Pressing a filter restarts the list, and the rows are replaced when the new page arrives. A link focused in that gap loses focus, so the focus and the key
    // press are tried together until the list has settled. What the test asserts is unchanged: Enter on a focused thread link opens that thread.
    await expect(async () => {
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]+$/, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1, name: THREAD.ken.name })).toBeVisible();
  });

  test('a dialog holds focus while open and gives it back when it closes', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    await addNote(page, unique('Dialog focus'));
    const button = notes(page).getByRole('button', { name: 'Delete' });
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Delete this note?' });
    await expect(dialog).toBeVisible();
    // The page behind a modal dialog is inert. Focus stays on the dialog, or leaves the page for the browser's own controls, and never lands behind it.
    const behind = () => dialog.evaluate((node) => document.activeElement !== document.body && !node.contains(document.activeElement));
    for (let step = 0; step < 8; step++) {
      await page.keyboard.press('Tab');
      expect(await behind(), `after ${step + 1} Tab presses`).toBe(false);
    }
    await page.keyboard.press('Shift+Tab');
    expect(await behind()).toBe(false);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('a new message is added to the live region of the thread, which is polite, and the list says when it was read', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { text: 'Hello' });
    await openThread(page, contact);
    const log = page.getByRole('log', { name: 'Messages' });
    await expect(log).toHaveAttribute('aria-live', 'polite');
    await expect(log).toHaveAttribute('aria-relevant', 'additions');
    await log.evaluate((node) => {
      (window as unknown as { __added: string[] }).__added = [];
      new MutationObserver((records) => {
        for (const record of records) for (const added of record.addedNodes) if (added instanceof HTMLElement && added.matches('article, article *')) (window as unknown as { __added: string[] }).__added.push(added.textContent ?? '');
      }).observe(node, { childList: true, subtree: true });
    });
    const text = unique('Announced message');
    await mock.inbound({ from: contact.phone, text });
    await expect(page.getByTestId('message').filter({ hasText: text })).toBeVisible(within(15_000));
    // The message was added into the region. The region itself was not replaced, so a screen reader announces only what is new.
    expect((await page.evaluate(() => (window as unknown as { __added: string[] }).__added)).some((entry) => entry.includes(text))).toBe(true);
    await expect(log).toBeAttached();
    await expect(page.locator('.list-sync .muted')).toHaveAttribute('aria-live', 'polite');
    // Sending shows its result in a status region.
    await page.getByRole('textbox', { name: 'Reply text' }).fill('ok');
    await sendReply(page, 'ok');
    await expect(page.getByRole('status').filter({ hasText: /Sent on/ })).toBeVisible();
  });

  test('every control that opens or closes something says its state', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api);
    await openThread(page, contact);
    await openNotes(page);
    await expect(page.getByTestId('notes')).toHaveAttribute('open', '');
    await page.goto('/team');
    await expect(page.getByRole('button', { name: 'Show current password' })).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Show current password' }).click();
    await expect(page.getByRole('button', { name: 'Show current password' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Current password', { exact: true })).toHaveAttribute('type', 'text');
  });
});

// The accessibility tree of the thread view, as a screen reader is given it. The checks name the controls, the banners and the status of a message, so a
// change that drops an accessible name fails here. A template lists the nodes that must be there in order, and anything else on the page is allowed.
test.describe('the thread view in the accessibility tree', () => {
  test('an open WhatsApp window: the controls, the messages, the window banner, the channel switch and the composer have names', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', text: 'Do you have an opening today?' });
    await openThread(page, contact);
    await expect(page.getByRole('region', { name: 'Thread', exact: true })).toMatchAriaSnapshot(`
      - heading "${contact.label}" [level=1]
      - button "Edit label"
      - button "Take"
      - button "Mark done"
      - button "Mark unread"
      - button "Refresh this thread"
      - group: /Internal notes \\(0\\)/
      - log "Messages":
        - article "Message from the contact":
          - paragraph: Do you have an opening today?
          - text: WhatsApp
      - paragraph:
        - strong: /WhatsApp window open, closes in/
      - text: Reply on
      - combobox "Reply on":
        - option "WhatsApp" [selected]
      - button "Reply with a template instead"
      - text: Reply text
      - textbox "Reply text"
      - button "Send" [disabled]
    `);
  });

  test('a sent reply says who wrote it and its status, in words', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    const text = unique('Status chip');
    await sendReply(page, text);
    await expect(page.getByTestId('message').filter({ hasText: text })).toHaveAttribute('data-status', /DELIVERED|READ/, within(20_000));
    await expect(page.getByRole('log', { name: 'Messages' })).toMatchAriaSnapshot(`
      - article /Message from your team/:
        - paragraph: ${text}
        - text: SMS
        - time
        - text: /Delivered|Read/
    `);
  });

  test('a closed WhatsApp window: the banner, the failed message with its code, and the template picker have names, and there is no free text box', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'whatsapp', text: 'Can I change my visit?', at: 30 * HOUR });
    await openThread(page, contact);
    await expect(page.getByRole('region', { name: 'Thread', exact: true })).toMatchAriaSnapshot(`
      - heading "${contact.label}" [level=1]
      - paragraph:
        - strong: /WhatsApp window closed since/
      - text: Reply on
      - combobox "Reply on"
      - text: Template
      - combobox "Template":
        - option "Choose a template" [selected]
        - option "reopen_conversation"
      - button "Send template" [disabled]
    `);
    await expect(page.getByRole('textbox', { name: 'Reply text' })).toHaveCount(0);
  });

  test('a blocked message: the alert names the code, the reason and the way out', async ({ as }) => {
    const { page } = await as('ana');
    await openFromList(page, THREAD.priya.name);
    await expect(page.getByRole('alert').filter({ hasText: 'The last message failed' })).toMatchAriaSnapshot(`
      - alert:
        - paragraph:
          - strong: The last message failed
          - code: WHATSAPP_TEMPLATE_REQUIRED
        - paragraph: Only a template message can be sent outside the 24-hour customer service window
        - button "Mark handled"
    `);
  });

  test('an opted out contact: the banner says so, and the composer and the Send button are disabled with their names', async ({ as }) => {
    const { page, api } = await as('ana');
    const contact = await newContact(api, { channel: 'sms' });
    await openThread(page, contact);
    await mock.inbound({ from: contact.phone, text: 'STOP' });
    await expect(page.getByTestId('optout-banner')).toBeVisible(within(15_000));
    await expect(page.getByRole('region', { name: 'Thread', exact: true })).toMatchAriaSnapshot(`
      - paragraph:
        - strong: /This contact opted out/
      - combobox "Reply on"
      - paragraph: Replies are off because this contact opted out.
      - text: Reply text
      - textbox "Reply text" [disabled]
      - button "Send" [disabled]
    `);
  });
});
