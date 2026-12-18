import type {
  BlockedView,
  Channel,
  ChannelGate,
  MessageStatus,
  MessageView,
  NoteView,
  PersonRef,
  ThreadDetail,
  ThreadSummary,
  UserView,
  WhatsAppWindow,
} from '../lib/client/types';
import { conversationIdFor } from './conversation-id';
import { reasonHelp } from './errors';
import type { MessageRow, NoteRow, ThreadRow, UserRow } from './store';
import { displayPhone } from './phone';
import { gatesFor, whatsappWindow } from './windows';

export const NO_TEXT_PREVIEW = 'No text in this message';

const CHANNELS = ['sms', 'mms', 'whatsapp', 'rcs', 'auto'];
const STATUSES = ['RECEIVED', 'QUEUED', 'ROUTED', 'SCHEDULED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'BLOCKED', 'FILTERED', 'CANCELLED', 'SIMULATED'];

const channelOf = (value: string): Channel => (CHANNELS.includes(value) ? (value as Channel) : 'auto');

export type People = ReadonlyMap<string, Pick<UserRow, 'id' | 'displayName'>>;

const person = (people: People, id: string | null): PersonRef | null => {
  if (!id) return null;
  const found = people.get(id);
  return found ? { id: found.id, displayName: found.displayName } : { id, displayName: 'Former team member' };
};

export const userView = (user: UserRow): UserView => ({
  id: user.id,
  username: user.username,
  displayName: user.displayName,
  role: user.role,
  active: user.active,
  createdAt: user.createdAt,
});

function blockedView(thread: ThreadRow): BlockedView | null {
  if (!thread.blockedMessageId || !thread.blockedStatus || !thread.blockedAt) return null;
  return {
    messageId: thread.blockedMessageId,
    status: thread.blockedStatus,
    code: thread.blockedCode,
    reason: thread.blockedReason,
    help: reasonHelp(thread.blockedCode),
    at: thread.blockedAt,
  };
}

function windowView(thread: ThreadRow, now: number): WhatsAppWindow | null {
  const window = whatsappWindow(thread, now);
  return window && thread.lastWhatsAppInboundAt ? { open: window.open, lastInboundAt: thread.lastWhatsAppInboundAt, closesAt: window.closesAt } : null;
}

export function threadSummary(thread: ThreadRow, people: People, now: number): ThreadSummary {
  const phoneDisplay = thread.phoneInternational ?? displayPhone(thread.phone);
  return {
    id: thread.id,
    phone: thread.phone,
    phoneDisplay,
    label: thread.label,
    title: thread.label ?? phoneDisplay,
    region: thread.region,
    status: thread.status,
    assignedTo: person(people, thread.assignedTo),
    channels: thread.channels.map(channelOf),
    lastChannel: thread.lastChannel ? channelOf(thread.lastChannel) : null,
    lastMessageAt: thread.lastMessageAt,
    lastMessagePreview: thread.lastMessagePreview === '' && thread.lastDirection ? NO_TEXT_PREVIEW : thread.lastMessagePreview,
    lastDirection: thread.lastDirection,
    unread: thread.unreadCount,
    optedOut: thread.optedOut,
    blocked: blockedView(thread),
    whatsapp: windowView(thread, now),
  };
}

export function messageView(message: MessageRow, people: People): MessageView {
  return {
    id: message.id,
    direction: message.direction,
    channel: channelOf(message.channel),
    status: (STATUSES.includes(message.status) ? message.status : 'QUEUED') as MessageStatus,
    body: message.body,
    header: message.header,
    footer: message.footer,
    buttons: message.buttons,
    hasMedia: message.hasMedia,
    templateName: message.templateName === 'FREE_TEXT_SYS_TEMPLATE' ? null : message.templateName,
    reasonCode: message.reasonCode,
    reason: message.reason,
    sentBy: person(people, message.sentBy),
    source: message.source,
    createdAt: message.createdAt,
  };
}

export function noteView(note: NoteRow, people: People): NoteView {
  return { id: note.id, author: person(people, note.authorId) ?? { id: note.authorId, displayName: 'Former team member' }, body: note.body, createdAt: note.createdAt };
}

export function gatesOf(thread: ThreadRow, now: number): ChannelGate[] {
  return gatesFor(thread.channels, thread, now);
}

export function threadDetail(thread: ThreadRow, parts: { messages: MessageRow[]; hasOlder: boolean; notes: NoteRow[]; people: People; now: number }): ThreadDetail {
  const gates = gatesOf(thread, parts.now);
  const inbound = thread.lastInboundChannel === 'mms' ? 'sms' : thread.lastInboundChannel;
  const replyChannel = gates.find((gate) => gate.channel === inbound)?.channel ?? gates.find((gate) => gate.channel !== 'auto')?.channel ?? 'auto';
  return {
    ...threadSummary(thread, parts.people, parts.now),
    contactId: thread.contactId,
    conversationId: thread.contactId && thread.customerId ? conversationIdFor(thread.customerId, thread.contactId) : null,
    messages: parts.messages.map((message) => messageView(message, parts.people)),
    hasOlder: parts.hasOlder,
    notes: parts.notes.map((note) => noteView(note, parts.people)),
    gates,
    replyChannel,
  };
}
