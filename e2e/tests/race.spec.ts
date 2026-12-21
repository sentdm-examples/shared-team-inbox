import { newContact, unique } from '../support/api';
import { mock } from '../support/mock';
import { expect, test } from '../support/test';
import { within } from '../support/env';
import { alerts, messages, openThread, replyBox, sendButton, timeline } from '../support/ui';

const assignLine = (page: import('@playwright/test').Page) => page.locator('.assign-line');

test.describe('two people at once', () => {
  for (const round of [1, 2, 3]) {
    test(`both press Take on the same thread together: one wins, the other is told why (round ${round}) @cross`, async ({ as }) => {
      const ana = await as('ana');
      const ben = await as('ben');
      const contact = await newContact(ana.api);
      await Promise.all([openThread(ana.page, contact), openThread(ben.page, contact)]);
      await expect(ana.page.getByTestId('take')).toBeVisible();
      await expect(ben.page.getByTestId('take')).toBeVisible();

      await Promise.all([ana.page.getByTestId('take').click(), ben.page.getByTestId('take').click()]);

      // Exactly one person holds it, whichever request got there first.
      await expect.poll(async () => (await ana.api.thread(contact.id)).body.assignedTo?.displayName, within(15_000)).toMatch(/^(Ana|Ben)$/);
      const holder = (await ana.api.thread(contact.id)).body.assignedTo;
      expect(['Ana', 'Ben']).toContain(holder?.displayName);
      const [winner, loser] = holder?.displayName === 'Ana' ? [ana, ben] : [ben, ana];
      await expect(assignLine(winner.page)).toHaveText(`Assigned to ${holder?.displayName}`);
      await expect(winner.page.getByTestId('release')).toBeVisible();
      await expect(alerts(winner.page)).toHaveCount(0);

      // The other one is told that the thread changed hands, and then sees the owner, with no Take or Release of its own.
      await expect(alerts(loser.page)).toContainText('The thread changed hands. Open it again.');
      await expect(loser.page.getByText('Someone else changed the assignment. The latest state is shown now.')).toBeVisible();
      await expect(assignLine(loser.page)).toHaveText(`Assigned to ${holder?.displayName}`);
      await expect(loser.page.getByTestId('take')).toHaveCount(0);
      await expect(loser.page.getByTestId('release')).toHaveCount(0);
      // Nothing was duplicated: one thread, one owner, no message came from it.
      expect((await winner.api.thread(contact.id)).body.messages.filter((entry) => entry.direction === 'outbound')).toHaveLength(0);
    });
  }

  test('both send a reply on the same unassigned thread together: one message goes out, the loser keeps the draft', async ({ as }) => {
    const ana = await as('ana');
    const ben = await as('ben');
    const contact = await newContact(ana.api);
    await Promise.all([openThread(ana.page, contact), openThread(ben.page, contact)]);
    const fromAna = unique('Reply from Ana');
    const fromBen = unique('Reply from Ben');
    await replyBox(ana.page).fill(fromAna);
    await replyBox(ben.page).fill(fromBen);
    await expect(sendButton(ana.page)).toBeEnabled();
    await expect(sendButton(ben.page)).toBeEnabled();

    await Promise.all([sendButton(ana.page).click(), sendButton(ben.page).click()]);

    await expect(async () => {
      const sentCount = (await mock.messagesOf(contact.phone)).filter((held) => held.direction === 'OUTBOUND').length;
      expect(sentCount).toBeGreaterThanOrEqual(1);
    }).toPass();
    const holder = (await ana.api.thread(contact.id)).body.assignedTo?.displayName;
    const [winner, loser, winnerText, loserText] = holder === 'Ana' ? [ana, ben, fromAna, fromBen] : [ben, ana, fromBen, fromAna];
    await expect(replyBox(winner.page)).toHaveValue('');
    // The loser is told, in words, either that someone took the thread a moment ago or that another person is working on it, and still holds the text.
    await expect(alerts(loser.page).or(loser.page.getByRole('dialog', { name: 'Take this thread?' }))).toContainText(/Someone else took this thread a moment ago|Ana is working on this thread|Ben is working on this thread/);
    await expect(replyBox(loser.page)).toHaveValue(loserText);

    // Exactly one reply went out, and both people see the same timeline.
    const held = (await mock.messagesOf(contact.phone)).filter((entry) => entry.direction === 'OUTBOUND');
    expect(held.map((entry) => entry.message_body.content)).toEqual([winnerText]);
    await loser.page.reload();
    for (const person of [winner, loser]) {
      await expect(messages(person.page).filter({ hasText: winnerText })).toHaveCount(1);
      await expect(messages(person.page).filter({ hasText: loserText })).toHaveCount(0);
      expect((await timeline(person.page)).filter((entry) => entry.direction === 'outbound')).toHaveLength(1);
    }
  });

  test('the same person sending from two tabs with one request id sends once', async ({ as }) => {
    const ana = await as('ana');
    const contact = await newContact(ana.api, { channel: 'sms' });
    const requestId = unique('req').replace(/ /g, '-');
    const text = unique('Sent twice by accident');
    const answers = await Promise.all([1, 2, 3].map(() => ana.api.post(`/api/threads/${contact.id}/reply`, { text, channel: 'sms', requestId })));
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    const ids = new Set(answers.map((answer) => (answer.body as { message: { id: string } }).message.id));
    expect(ids.size).toBe(1);
    expect((await mock.messagesOf(contact.phone)).filter((held) => held.direction === 'OUTBOUND')).toHaveLength(1);
    expect((await ana.api.thread(contact.id)).body.messages.filter((entry) => entry.body === text)).toHaveLength(1);
  });
});
