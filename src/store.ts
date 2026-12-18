import type { Counts, Direction, Role, ThreadFilter, ThreadStatus } from '../lib/client/types';
import type { Config } from './config';

export class DuplicateError extends Error {
  constructor(readonly field: 'username' | 'request') {
    super(`duplicate ${field}`);
  }
}

export interface UserRow {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  passwordHash: string;
  // Raised when the password changes or the account is turned off, which ends every session of the person.
  tokenVersion: number;
  createdAt: string;
}

export interface NewUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  now: string;
}

export type UserPatch = Partial<Pick<UserRow, 'displayName' | 'role' | 'active' | 'passwordHash'>> & { bumpToken?: boolean };

export interface ThreadRow {
  id: string;
  // E.164. One thread per number, whatever the channel.
  phone: string;
  contactId: string | null;
  customerId: string | null;
  region: string | null;
  phoneInternational: string | null;
  label: string | null;
  status: ThreadStatus;
  statusAt: string;
  assignedTo: string | null;
  optedOut: boolean;
  optOutAt: string | null;
  // Channels that carried a message, in order of first use. The pseudo channel `auto` is not listed.
  channels: string[];
  lastChannel: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string;
  lastDirection: Direction | null;
  lastInboundChannel: string | null;
  lastInboundAt: string | null;
  // The last inbound WhatsApp message that was not an opt-out keyword. It opens Meta's 24 hour window.
  lastWhatsAppInboundAt: string | null;
  // The last inbound message of any channel that was not an opt-out keyword. Sent's rule for SMS and RCS asks for one.
  lastReplyAt: string | null;
  // The last outbound approved template that was not refused.
  lastTemplateAt: string | null;
  unreadCount: number;
  readAt: string | null;
  blockedMessageId: string | null;
  blockedStatus: 'BLOCKED' | 'FAILED' | 'FILTERED' | null;
  blockedCode: string | null;
  blockedReason: string | null;
  blockedAt: string | null;
  blockedDismissedId: string | null;
  sortAt: string;
  createdAt: string;
  updatedAt: string;
}

export type MessageSource = 'sync' | 'webhook' | 'reply';

export interface MessageRow {
  id: string;
  threadId: string;
  direction: Direction;
  channel: string;
  status: string;
  statusAt: string;
  body: string;
  header: string | null;
  footer: string | null;
  buttons: string[];
  hasMedia: boolean;
  templateId: string | null;
  templateName: string | null;
  reasonCode: string | null;
  reason: string | null;
  sentBy: string | null;
  clientRequestId: string | null;
  source: MessageSource;
  createdAt: string;
  updatedAt: string;
}

export interface NoteRow {
  id: string;
  threadId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export interface ContactFacts {
  contactId: string;
  customerId: string | null;
  region: string | null;
  phoneInternational: string | null;
}

// One message as the app learned it, from a read of GET /v3/conversations, from a webhook or from a reply it sent itself.
export interface RecordMessage {
  id: string;
  phone: string;
  direction: Direction;
  channel: string;
  status: string;
  // When the status was set. A webhook carries `updated_at`; a read from Sent has nothing better than the creation time.
  statusAt: string;
  body: string | null;
  header?: string | null;
  footer?: string | null;
  buttons?: string[];
  hasMedia?: boolean;
  templateId?: string | null;
  templateName?: string | null;
  reasonCode?: string | null;
  reason?: string | null;
  createdAt: string;
  source: MessageSource;
  sentBy?: string | null;
  clientRequestId?: string | null;
  contact?: ContactFacts;
  // The read position a thread gets when this call creates it. Null leaves its inbound messages unread. A first import of old messages passes the import time.
  newThreadReadAt?: string | null;
}

export interface RecordResult {
  message: MessageRow;
  thread: ThreadRow;
  created: boolean;
  // False when the message was already stored and nothing in it moved forward.
  changed: boolean;
  threadCreated: boolean;
}

export interface ThreadQuery {
  filter: ThreadFilter;
  // The signed in user, for `mine`.
  userId: string;
  q?: string;
  channel?: string;
  limit: number;
  cursor?: string;
}

export interface ThreadPage {
  threads: ThreadRow[];
  nextCursor: string | null;
}

export interface OptOutInput {
  phone: string;
  optedOut: boolean;
  // When Sent says it happened. An older signal never overwrites a newer one.
  at: string;
  contact?: ContactFacts;
}

export interface UnattributedEvent {
  eventId: string;
  accountId: string | null;
  event: string;
  receivedAt: string;
  reason: string;
  body: string;
}

export interface StoreOps {
  countUsers(): Promise<number>;
  createUser(user: NewUser): Promise<UserRow>;
  getUser(id: string): Promise<UserRow | null>;
  getUserByUsername(username: string): Promise<UserRow | null>;
  listUsers(): Promise<UserRow[]>;
  updateUser(id: string, patch: UserPatch): Promise<UserRow | null>;
  countActiveAdmins(): Promise<number>;

  getThread(id: string): Promise<ThreadRow | null>;
  getThreadByPhone(phone: string): Promise<ThreadRow | null>;
  listThreads(query: ThreadQuery): Promise<ThreadPage>;
  threadCounts(userId: string): Promise<Counts>;
  // Stores messages and brings the thread of each number up to date, in one transaction. Messages already stored only move forward.
  recordMessages(inputs: RecordMessage[]): Promise<RecordResult[]>;
  applyOptOut(input: OptOutInput): Promise<ThreadRow | null>;
  attachContact(threadId: string, contact: ContactFacts, optedOut?: { value: boolean; at: string }): Promise<ThreadRow | null>;
  markRead(threadId: string, at: string): Promise<ThreadRow | null>;
  markUnread(threadId: string): Promise<ThreadRow | null>;
  // Compare and set: returns null when the assignee is no longer `expected`.
  setAssignee(threadId: string, expected: string | null, next: string | null): Promise<ThreadRow | null>;
  setThreadStatus(threadId: string, status: ThreadStatus, at: string): Promise<ThreadRow | null>;
  setLabel(threadId: string, label: string | null): Promise<ThreadRow | null>;
  dismissBlocked(threadId: string): Promise<ThreadRow | null>;

  // The newest `limit` messages of the thread, or the ones before `beforeId`, returned oldest first.
  listMessages(threadId: string, limit: number, beforeId?: string): Promise<{ messages: MessageRow[]; hasOlder: boolean }>;
  getMessage(id: string): Promise<MessageRow | null>;
  findByRequestId(requestId: string): Promise<MessageRow | null>;

  addNote(note: { id: string; threadId: string; authorId: string; body: string; now: string }): Promise<NoteRow>;
  listNotes(threadId: string): Promise<NoteRow[]>;
  getNote(id: string): Promise<NoteRow | null>;
  deleteNote(id: string): Promise<void>;

  // True the first time an event id is seen. Called in the same transaction as the writes the event causes, so a failed write releases the claim.
  claimEvent(eventId: string, at: string): Promise<boolean>;
  recordUnattributed(event: UnattributedEvent): Promise<void>;
  listUnattributed(limit: number): Promise<UnattributedEvent[]>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  pruneEvents(before: Date): Promise<void>;
}

export interface Store extends StoreOps {
  atomically<T>(work: (ops: StoreOps) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Each store loads on demand: a Postgres deployment never needs node:sqlite, and a SQLite one never loads pg.
export async function openStore(config: Pick<Config, 'databaseUrl' | 'databasePath' | 'databasePoolMax'>): Promise<Store> {
  if (config.databaseUrl) {
    const { PostgresStore } = await import('./postgres-store');
    return PostgresStore.connect(config.databaseUrl, config.databasePoolMax);
  }
  const { SqliteStore } = await import('./sqlite-store');
  return new SqliteStore(config.databasePath);
}

export const EMPTY_COUNTS: Counts = { open: 0, mine: 0, unassigned: 0, unread: 0, blocked: 0, done: 0, all: 0 };

const RANK: Record<string, number> = { QUEUED: 0, SCHEDULED: 0, ROUTED: 1, SENT: 2, DELIVERED: 3, FAILED: 3, BLOCKED: 3, FILTERED: 3, CANCELLED: 3, READ: 4 };
const LOCKED = new Set(['READ', 'FAILED', 'BLOCKED', 'FILTERED', 'CANCELLED']);

// Sent's forward only rule for message status (https://docs.sent.dm/build/status-tracking): a status replaces the stored one only when
// its rank is higher, and READ, FAILED and the states that stop a message for good are locked. RECEIVED and SIMULATED never move.
export function advanceStatus(current: string, next: string): boolean {
  if (current === next) return false;
  const from = RANK[current];
  const to = RANK[next];
  if (from === undefined || to === undefined) return false;
  if (LOCKED.has(current)) return false;
  return to > from;
}
