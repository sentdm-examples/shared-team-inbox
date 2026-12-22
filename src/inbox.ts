import { randomUUID } from 'node:crypto';
import type { ChannelGate, MessageView, SyncResult, TemplateList, ThreadDetail, ThreadFilter, ThreadList, ThreadSummary } from '../lib/client/types';
import type { Config } from './config';
import { ApiError, explainSentError, errorMessage } from './errors';
import { conversationIdFor } from './conversation-id';
import { recordFromSent } from './ingest';
import type { SendChannel, Sent, SentTemplate } from './sent';
import type { MessageRow, Store, ThreadRow, UserRow } from './store';
import { DuplicateError } from './store';
import type { Syncer } from './sync';
import { messageView, type People, threadDetail, threadSummary } from './views';
import { gateFor } from './windows';

export const MESSAGES_PER_PAGE = 200;
export const MAX_NOTE_CHARS = 2000;
const MAX_LABEL_CHARS = 80;
const MAX_VARIABLE_CHARS = 500;
const TEMPLATE_CACHE_MS = 5 * 60_000;
const FILTERS: readonly ThreadFilter[] = ['open', 'mine', 'unassigned', 'unread', 'blocked', 'done', 'all'];
const SEND_CHANNELS: readonly SendChannel[] = ['sms', 'whatsapp', 'rcs', 'auto'];
const LIST_CHANNELS = ['sms', 'mms', 'whatsapp', 'rcs'];
const REQUEST_ID = /^[A-Za-z0-9_-]{8,80}$/;

export interface ListParams {
  filter?: string | null;
  q?: string | null;
  channel?: string | null;
  cursor?: string | null;
  limit?: number;
}

export interface ReplyInput {
  text?: unknown;
  templateId?: unknown;
  parameters?: unknown;
  channel?: unknown;
  requestId?: unknown;
  takeOver?: unknown;
}

export interface Inbox {
  list(user: UserRow, params: ListParams): Promise<ThreadList>;
  detail(user: UserRow, id: string, before?: string | null): Promise<ThreadDetail>;
  setLabel(id: string, label: unknown): Promise<ThreadDetail>;
  markRead(id: string): Promise<ThreadSummary>;
  markUnread(id: string): Promise<ThreadSummary>;
  assign(user: UserRow, id: string, input: { assignTo?: unknown; expectedAssignee?: unknown }): Promise<ThreadDetail>;
  setStatus(id: string, status: unknown): Promise<ThreadDetail>;
  dismissBlocked(id: string): Promise<ThreadDetail>;
  refresh(id: string): Promise<ThreadDetail>;
  reply(user: UserRow, id: string, input: ReplyInput): Promise<{ message: MessageView; thread: ThreadDetail }>;
  replyTemplate(user: UserRow, id: string, input: ReplyInput): Promise<{ message: MessageView; thread: ThreadDetail }>;
  addNote(user: UserRow, id: string, body: unknown): Promise<ThreadDetail>;
  deleteNote(user: UserRow, id: string, noteId: string): Promise<ThreadDetail>;
  templates(channel?: string | null): Promise<TemplateList>;
  sync(): Promise<SyncResult>;
}

export interface InboxDeps {
  store: Store;
  sent: Sent;
  syncer: Syncer;
  config: Pick<Config, 'maxReplyChars' | 'sandbox'>;
  now: () => number;
}

const notFound = () => new ApiError(404, 'Thread not found.', { code: 'thread_not_found' });

export function createInbox(deps: InboxDeps): Inbox {
  const { store, sent, syncer, config, now } = deps;
  const iso = () => new Date(now()).toISOString();
  let templateCache: { at: number; templates: SentTemplate[] } | null = null;

  async function people(): Promise<People> {
    return new Map((await store.listUsers()).map((user) => [user.id, user]));
  }

  async function threadOrThrow(id: string): Promise<ThreadRow> {
    const thread = await store.getThread(id);
    if (!thread) throw notFound();
    return thread;
  }

  async function detailOf(id: string, before?: string | null): Promise<ThreadDetail> {
    const thread = await threadOrThrow(id);
    const [page, notes, who] = await Promise.all([store.listMessages(id, MESSAGES_PER_PAGE, before ?? undefined), store.listNotes(id), people()]);
    return threadDetail(thread, { messages: page.messages, hasOlder: page.hasOlder, notes, people: who, now: now() });
  }

  // Sent's own answer to a refused send, as an ApiError. Anything that is not an error of Sent is rethrown.
  function refused(err: unknown): never {
    const explained = explainSentError(err);
    if (!explained) throw err;
    throw new ApiError(explained.status, explained.message, { code: explained.code, fix: explained.fix });
  }

  function sendChannel(value: unknown): SendChannel {
    if (typeof value !== 'string' || !SEND_CHANNELS.includes(value as SendChannel)) throw new ApiError(400, 'The channel must be sms, whatsapp, rcs or auto.', { code: 'invalid_channel' });
    return value as SendChannel;
  }

  function requestId(value: unknown): string {
    if (typeof value !== 'string' || !REQUEST_ID.test(value)) throw new ApiError(400, 'requestId must be 8 to 80 letters, digits, dashes or underscores. Make a new one for every message.', { code: 'invalid_request_id' });
    return value;
  }

  // Replies are written by one person at a time. A thread another person holds needs an explicit take over.
  async function claim(user: UserRow, thread: ThreadRow, takeOver: boolean): Promise<void> {
    if (thread.assignedTo === user.id) return;
    if (thread.assignedTo !== null && !takeOver) {
      const holder = (await store.getUser(thread.assignedTo))?.displayName ?? 'Another person';
      throw new ApiError(409, `${holder} is working on this thread. Take it over to reply.`, { code: 'assigned_to_other', extra: { assignee: { id: thread.assignedTo, displayName: holder } } });
    }
    if (await store.setAssignee(thread.id, thread.assignedTo, user.id)) return;
    // The same person sending twice at once gets here with a stale read. Only someone else taking it first is a conflict.
    if ((await store.getThread(thread.id))?.assignedTo !== user.id) throw new ApiError(409, 'Someone else took this thread a moment ago. Open it again.', { code: 'assignee_changed' });
  }

  // A repeated request id answers with the message it already made. It never sends twice.
  async function replay(id: string, thread: ThreadRow): Promise<{ message: MessageView; thread: ThreadDetail } | null> {
    const earlier = await store.findByRequestId(id);
    if (!earlier) return null;
    if (earlier.threadId !== thread.id) throw new ApiError(409, 'That request id was used for another thread.', { code: 'request_id_reused' });
    return { message: messageView(earlier, await people()), thread: await detailOf(thread.id) };
  }

  async function deliver(user: UserRow, thread: ThreadRow, channel: SendChannel, key: string, body: string, templateName: string | null, send: () => Promise<{ messageId: string; simulated: boolean }>) {
    const result = await send().catch(refused);
    const at = iso();
    let stored: MessageRow;
    try {
      const [recorded] = await store.recordMessages([
        {
          id: result.messageId,
          phone: thread.phone,
          direction: 'outbound',
          channel: channel === 'auto' ? 'auto' : channel,
          status: result.simulated ? 'SIMULATED' : 'QUEUED',
          statusAt: at,
          body,
          templateName: templateName ?? 'FREE_TEXT_SYS_TEMPLATE',
          createdAt: at,
          source: 'reply',
          sentBy: user.id,
          clientRequestId: key,
        },
      ]);
      if (!recorded) throw new Error('The reply was not stored.');
      stored = recorded.message;
    } catch (err) {
      // A second request with the same id got here first. Its message is the answer.
      if (!(err instanceof DuplicateError)) throw err;
      const winner = await store.findByRequestId(key);
      if (!winner) throw err;
      stored = winner;
    }
    await store.markRead(thread.id, at);
    return { message: messageView(stored, await people()), thread: await detailOf(thread.id) };
  }

  function listChannel(value: string | null | undefined): string | undefined {
    return value && LIST_CHANNELS.includes(value) ? value : undefined;
  }

  return {
    async list(user, params) {
      await syncer.ensureFresh().catch(() => undefined);
      const filter = FILTERS.includes(params.filter as ThreadFilter) ? (params.filter as ThreadFilter) : 'open';
      const limit = Math.min(100, Math.max(1, params.limit ?? 40));
      const [page, counts, who, lastSyncAt] = await Promise.all([
        store.listThreads({ filter, userId: user.id, q: params.q ?? undefined, channel: listChannel(params.channel), limit, cursor: params.cursor ?? undefined }),
        store.threadCounts(user.id),
        people(),
        syncer.lastSyncAt(),
      ]);
      const at = now();
      return { threads: page.threads.map((thread) => threadSummary(thread, who, at)), nextCursor: page.nextCursor, counts, lastSyncAt };
    },

    detail: (_user, id, before) => detailOf(id, before),

    async setLabel(id, label) {
      await threadOrThrow(id);
      const clean = label === null || label === undefined ? null : typeof label === 'string' ? label.trim().replace(/\s+/g, ' ') : undefined;
      if (clean === undefined || (clean !== null && clean.length > MAX_LABEL_CHARS)) throw new ApiError(400, `The label must be text of up to ${MAX_LABEL_CHARS} characters, or null.`, { code: 'invalid_label' });
      await store.setLabel(id, clean === '' ? null : clean);
      return detailOf(id);
    },

    async markRead(id) {
      const thread = await store.markRead(id, iso());
      if (!thread) throw notFound();
      return threadSummary(thread, await people(), now());
    },

    async markUnread(id) {
      const thread = await store.markUnread(id);
      if (!thread) throw notFound();
      return threadSummary(thread, await people(), now());
    },

    async assign(user, id, input) {
      const thread = await threadOrThrow(id);
      const target = input.assignTo;
      if (target !== null && typeof target !== 'string') throw new ApiError(400, 'assignTo must be a user id, or null to release the thread.', { code: 'invalid_assignee' });
      const expected = input.expectedAssignee === undefined ? thread.assignedTo : (input.expectedAssignee as string | null);
      if (expected !== null && typeof expected !== 'string') throw new ApiError(400, 'expectedAssignee must be a user id or null.', { code: 'invalid_assignee' });
      if (target !== null) {
        const person = await store.getUser(target);
        if (!person?.active) throw new ApiError(400, 'That person does not exist or is no longer active.', { code: 'unknown_user' });
      }
      // The person acted on what their screen showed. When the thread has changed hands since, that is the answer, whatever they may do now.
      if (expected !== thread.assignedTo) throw new ApiError(409, 'The thread changed hands. Open it again.', { code: 'assignee_changed' });
      // An agent takes a free thread, or lets go of or hands over one they hold. An admin may do any of it.
      const takes = thread.assignedTo === null && target === user.id;
      const holds = thread.assignedTo === user.id;
      if (user.role !== 'admin' && !takes && !holds) throw new ApiError(403, 'Only the person who holds a thread, or an admin, can hand it to someone else.', { code: 'not_allowed' });
      if (!(await store.setAssignee(id, expected, target))) throw new ApiError(409, 'The thread changed hands. Open it again.', { code: 'assignee_changed' });
      return detailOf(id);
    },

    async setStatus(id, status) {
      if (status !== 'open' && status !== 'done') throw new ApiError(400, 'The status must be open or done.', { code: 'invalid_status' });
      await threadOrThrow(id);
      await store.setThreadStatus(id, status, iso());
      return detailOf(id);
    },

    async dismissBlocked(id) {
      if (!(await store.dismissBlocked(id))) throw notFound();
      return detailOf(id);
    },

    async refresh(id) {
      let thread = await threadOrThrow(id);
      if (!thread.contactId || !thread.customerId) {
        await syncer.run({ maxPages: 1 }).catch(refused);
        thread = await threadOrThrow(id);
      }
      if (!thread.contactId || !thread.customerId) {
        throw new ApiError(409, 'Sent has not told this app the contact of this thread yet. Read the conversations first with Refresh from Sent.', { code: 'unknown_contact' });
      }
      const conversation = conversationIdFor(thread.customerId, thread.contactId);
      if (!conversation) throw new ApiError(409, 'The contact id of this thread is not a UUID.', { code: 'unknown_contact' });
      const page = await sent.listConversation(conversation, 1, 100).catch(refused);
      await store.recordMessages(page.messages.filter((message) => message.phone === thread.phone).map((message) => recordFromSent(message)));
      const contact = await sent.getContact(thread.contactId).catch(refused);
      await store.attachContact(thread.id, { contactId: contact.id, customerId: thread.customerId, region: contact.region, phoneInternational: contact.phoneInternational }, { value: contact.optOut, at: iso() });
      return detailOf(id);
    },

    async reply(user, id, input) {
      const key = requestId(input.requestId);
      const channel = sendChannel(input.channel);
      const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
      if (text === '' || text.length > config.maxReplyChars) throw new ApiError(400, `Write a reply of 1 to ${config.maxReplyChars} characters.`, { code: 'invalid_text' });
      const thread = await threadOrThrow(id);
      const earlier = await replay(key, thread);
      if (earlier) return earlier;
      const gate = gateFor(channel, thread, now());
      if (gate.mode === 'unavailable') throw new ApiError(409, gate.detail, { code: 'opted_out', extra: { gate } });
      if (gate.mode === 'template_only') throw new ApiError(409, gate.detail, { code: 'template_required', extra: { gate } });
      await claim(user, thread, input.takeOver === true);
      return deliver(user, thread, channel, key, text, null, () => sent.sendText({ to: thread.phone, text, channel, idempotencyKey: key }));
    },

    async replyTemplate(user, id, input) {
      const key = requestId(input.requestId);
      const channel = sendChannel(input.channel);
      const thread = await threadOrThrow(id);
      const earlier = await replay(key, thread);
      if (earlier) return earlier;
      const gate: ChannelGate = gateFor(channel, thread, now());
      if (gate.reason === 'opted_out') throw new ApiError(409, gate.detail, { code: 'opted_out', extra: { gate } });
      const template = (await listTemplates()).find((candidate) => candidate.id === input.templateId);
      if (!template) throw new ApiError(400, 'That template is not an approved template of this account.', { code: 'unknown_template' });
      const target = channel === 'auto' ? null : channel;
      if (target && !template.channels.includes(target)) throw new ApiError(400, `The template ${template.name} is not available on ${target}.`, { code: 'unknown_template' });
      const raw = typeof input.parameters === 'object' && input.parameters !== null && !Array.isArray(input.parameters) ? (input.parameters as Record<string, unknown>) : {};
      const parameters: Record<string, string> = {};
      for (const name of template.variables) {
        const value = raw[name];
        if (typeof value !== 'string' || value.trim() === '') throw new ApiError(400, `Fill in ${name}.`, { code: 'missing_variable', extra: { variable: name } });
        // Sent refuses a variable value with a line break, a tab or more than four spaces in a row (VALIDATION_008).
        if (value.length > MAX_VARIABLE_CHARS || /[\n\r\t]| {5}/.test(value)) {
          throw new ApiError(400, `${name} must be one line of up to ${MAX_VARIABLE_CHARS} characters, without tabs.`, { code: 'invalid_variable', extra: { variable: name } });
        }
        parameters[name] = value.trim();
      }
      await claim(user, thread, input.takeOver === true);
      const preview = template.previews[target ?? thread.lastInboundChannel ?? 'sms'] ?? Object.values(template.previews)[0] ?? template.name;
      const body = preview.replace(/\{([^{}]+)\}/g, (match, name: string) => parameters[name] ?? match);
      return deliver(user, thread, channel, key, body, template.name, () => sent.sendTemplate({ to: thread.phone, templateId: template.id, parameters, channel, idempotencyKey: key }));
    },

    async addNote(user, id, body) {
      await threadOrThrow(id);
      const text = typeof body === 'string' ? body.replace(/\r\n?/g, '\n').trim() : '';
      if (text === '' || text.length > MAX_NOTE_CHARS) throw new ApiError(400, `Write a note of 1 to ${MAX_NOTE_CHARS} characters.`, { code: 'invalid_note' });
      await store.addNote({ id: randomUUID(), threadId: id, authorId: user.id, body: text, now: iso() });
      return detailOf(id);
    },

    async deleteNote(user, id, noteId) {
      await threadOrThrow(id);
      const note = await store.getNote(noteId);
      if (!note || note.threadId !== id) throw new ApiError(404, 'Note not found.', { code: 'note_not_found' });
      if (note.authorId !== user.id && user.role !== 'admin') throw new ApiError(403, 'Only the author of a note, or an admin, can delete it.', { code: 'not_allowed' });
      await store.deleteNote(noteId);
      return detailOf(id);
    },

    async templates(channel) {
      const all = await listTemplates();
      const wanted = channel && channel !== 'auto' ? channel : null;
      return {
        templates: all
          .filter((template) => !wanted || template.channels.includes(wanted))
          .map((template) => ({ id: template.id, name: template.name, category: template.category, channels: template.channels, variables: template.variables, previews: template.previews })),
      };
    },

    async sync() {
      return syncer.run().catch((err: unknown) => refused(err instanceof Error ? err : new Error(errorMessage(err))));
    },
  };

  async function listTemplates(): Promise<SentTemplate[]> {
    if (templateCache && now() - templateCache.at < TEMPLATE_CACHE_MS) return templateCache.templates;
    const templates = await sent.listTemplates().catch(refused);
    templateCache = { at: now(), templates };
    return templates;
  }
}
