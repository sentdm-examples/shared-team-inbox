import type { Counts, ThreadFilter, ThreadStatus } from '../lib/client/types';
import { OPT_IN_KEYWORDS, OPT_OUT_KEYWORDS } from './windows';
import {
  advanceStatus,
  DuplicateError,
  type MessageRow,
  type NewUser,
  type NoteRow,
  type OptOutInput,
  type RecordMessage,
  type RecordResult,
  type Store,
  type StoreOps,
  type ThreadPage,
  type ThreadQuery,
  type ThreadRow,
  type UnattributedEvent,
  type UserPatch,
  type UserRow,
  type ContactFacts,
} from './store';

// One implementation of the Store interface for both databases. The SQL is the common subset of SQLite and Postgres, written with `?`
// placeholders. Each backend only supplies the connection, the transaction handling and the schema, so the two cannot drift apart.

export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  // Returns the number of rows changed.
  run(sql: string, params?: unknown[]): Promise<number>;
}

export interface Tx extends Db {
  // Serializes transactions that name the same key until this one ends. SQLite runs transactions one at a time already.
  lock(key: string): Promise<void>;
}

export interface Backend extends Db {
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export const EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const UNATTRIBUTED_KEEP = 500;
export const UNATTRIBUTED_BODY_CHARS = 20_000;
const PREVIEW_CHARS = 140;
const FREE_TEXT_TEMPLATE = 'FREE_TEXT_SYS_TEMPLATE';
const BLOCKING_STATUSES = ['BLOCKED', 'FAILED', 'FILTERED'];
const NOT_A_TEMPLATE_SEND = ['FAILED', 'BLOCKED', 'FILTERED', 'CANCELLED', 'SIMULATED'];

export type Dialect = 'sqlite' | 'postgres';

export function schemaStatements(dialect: Dialect): string[] {
  const pg = dialect === 'postgres';
  // Byte order comparison keeps ISO timestamps and ids sorting the same way on both databases.
  const text = pg ? 'TEXT COLLATE "C"' : 'TEXT';
  return [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      password_hash TEXT NOT NULL,
      token_version INTEGER NOT NULL DEFAULT 0,
      created_at ${text} NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL UNIQUE,
      contact_id TEXT,
      customer_id TEXT,
      region TEXT,
      phone_international TEXT,
      label TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      status_at ${text} NOT NULL,
      assigned_to TEXT REFERENCES users (id),
      opted_out INTEGER NOT NULL DEFAULT 0,
      opt_out_at ${text},
      channels TEXT NOT NULL DEFAULT '',
      last_channel TEXT,
      last_message_at ${text},
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_direction TEXT,
      last_inbound_channel TEXT,
      last_inbound_at ${text},
      last_whatsapp_inbound_at ${text},
      last_reply_at ${text},
      last_template_at ${text},
      unread_count INTEGER NOT NULL DEFAULT 0,
      read_at ${text},
      blocked_message_id TEXT,
      blocked_status TEXT,
      blocked_code TEXT,
      blocked_reason TEXT,
      blocked_at ${text},
      blocked_dismissed_id TEXT,
      sort_at ${text} NOT NULL,
      created_at ${text} NOT NULL,
      updated_at ${text} NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS threads_list ON threads (status, sort_at DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS threads_assignee ON threads (assigned_to)',
    `CREATE TABLE IF NOT EXISTS messages (
      id ${text} PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads (id),
      direction TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      status_at ${text} NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      header TEXT,
      footer TEXT,
      buttons TEXT NOT NULL DEFAULT '[]',
      has_media INTEGER NOT NULL DEFAULT 0,
      template_id TEXT,
      template_name TEXT,
      reason_code TEXT,
      reason TEXT,
      sent_by TEXT REFERENCES users (id),
      client_request_id TEXT UNIQUE,
      source TEXT NOT NULL,
      created_at ${text} NOT NULL,
      updated_at ${text} NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread_id, created_at DESC, id DESC)',
    `CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES threads (id),
      author_id TEXT NOT NULL REFERENCES users (id),
      body TEXT NOT NULL,
      created_at ${text} NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS notes_thread ON notes (thread_id, created_at, id)',
    'CREATE TABLE IF NOT EXISTS seen_events (event_id TEXT PRIMARY KEY, seen_at TEXT NOT NULL)',
    `CREATE TABLE IF NOT EXISTS unattributed_events (
      id ${pg ? 'BIGSERIAL' : 'INTEGER'} PRIMARY KEY${pg ? '' : ' AUTOINCREMENT'},
      event_id TEXT NOT NULL,
      account_id TEXT,
      event TEXT NOT NULL,
      received_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      body TEXT NOT NULL
    )`,
    'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  ];
}

export const TABLES = ['notes', 'messages', 'threads', 'users', 'seen_events', 'unattributed_events', 'meta'];

export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown; errcode?: unknown };
  return e?.code === '23505' || e?.errcode === 2067 || e?.errcode === 1555 || (typeof e?.message === 'string' && /UNIQUE constraint failed/i.test(e.message));
}

interface UserDb {
  id: string;
  username: string;
  display_name: string;
  role: UserRow['role'];
  active: number | boolean;
  password_hash: string;
  token_version: number | string;
  created_at: string;
}

const userOf = (r: UserDb): UserRow => ({
  id: r.id,
  username: r.username,
  displayName: r.display_name,
  role: r.role,
  active: Number(r.active) === 1 || r.active === true,
  passwordHash: r.password_hash,
  tokenVersion: Number(r.token_version),
  createdAt: r.created_at,
});

interface ThreadDb {
  id: string;
  phone: string;
  contact_id: string | null;
  customer_id: string | null;
  region: string | null;
  phone_international: string | null;
  label: string | null;
  status: ThreadStatus;
  status_at: string;
  assigned_to: string | null;
  opted_out: number | boolean;
  opt_out_at: string | null;
  channels: string;
  last_channel: string | null;
  last_message_at: string | null;
  last_message_preview: string;
  last_direction: ThreadRow['lastDirection'];
  last_inbound_channel: string | null;
  last_inbound_at: string | null;
  last_whatsapp_inbound_at: string | null;
  last_reply_at: string | null;
  last_template_at: string | null;
  unread_count: number | string;
  read_at: string | null;
  blocked_message_id: string | null;
  blocked_status: ThreadRow['blockedStatus'];
  blocked_code: string | null;
  blocked_reason: string | null;
  blocked_at: string | null;
  blocked_dismissed_id: string | null;
  sort_at: string;
  created_at: string;
  updated_at: string;
}

const threadOf = (r: ThreadDb): ThreadRow => ({
  id: r.id,
  phone: r.phone,
  contactId: r.contact_id,
  customerId: r.customer_id,
  region: r.region,
  phoneInternational: r.phone_international,
  label: r.label,
  status: r.status,
  statusAt: r.status_at,
  assignedTo: r.assigned_to,
  optedOut: Number(r.opted_out) === 1 || r.opted_out === true,
  optOutAt: r.opt_out_at,
  channels: r.channels === '' ? [] : r.channels.split(','),
  lastChannel: r.last_channel,
  lastMessageAt: r.last_message_at,
  lastMessagePreview: r.last_message_preview,
  lastDirection: r.last_direction,
  lastInboundChannel: r.last_inbound_channel,
  lastInboundAt: r.last_inbound_at,
  lastWhatsAppInboundAt: r.last_whatsapp_inbound_at,
  lastReplyAt: r.last_reply_at,
  lastTemplateAt: r.last_template_at,
  unreadCount: Number(r.unread_count),
  readAt: r.read_at,
  blockedMessageId: r.blocked_message_id,
  blockedStatus: r.blocked_status,
  blockedCode: r.blocked_code,
  blockedReason: r.blocked_reason,
  blockedAt: r.blocked_at,
  blockedDismissedId: r.blocked_dismissed_id,
  sortAt: r.sort_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

interface MessageDb {
  id: string;
  thread_id: string;
  direction: MessageRow['direction'];
  channel: string;
  status: string;
  status_at: string;
  body: string;
  header: string | null;
  footer: string | null;
  buttons: string;
  has_media: number | boolean;
  template_id: string | null;
  template_name: string | null;
  reason_code: string | null;
  reason: string | null;
  sent_by: string | null;
  client_request_id: string | null;
  source: MessageRow['source'];
  created_at: string;
  updated_at: string;
}

function parseButtons(text: string): string[] {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

const messageOf = (r: MessageDb): MessageRow => ({
  id: r.id,
  threadId: r.thread_id,
  direction: r.direction,
  channel: r.channel,
  status: r.status,
  statusAt: r.status_at,
  body: r.body,
  header: r.header,
  footer: r.footer,
  buttons: parseButtons(r.buttons),
  hasMedia: Number(r.has_media) === 1 || r.has_media === true,
  templateId: r.template_id,
  templateName: r.template_name,
  reasonCode: r.reason_code,
  reason: r.reason,
  sentBy: r.sent_by,
  clientRequestId: r.client_request_id,
  source: r.source,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const preview = (body: string): string => {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS - 1)}…` : flat;
};

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
// The key a thread is listed by: the time of its last message to the second, then the id. A webhook gives the time of a message to the second and
// a read of GET /v3/conversations gives it more exactly and replaces it, so a key with fractions would move a thread by less than a second in the
// middle of a person paging down the list, and a row would repeat or be skipped.
const sortKey = (iso: string) => iso.slice(0, 19);

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const isoNow = () => new Date().toISOString();
const KEYWORD_LIST = placeholders(OPT_OUT_KEYWORDS.length);
const CONSENT_KEYWORDS = [...OPT_OUT_KEYWORDS, ...OPT_IN_KEYWORDS];

export class SqlOps implements StoreOps {
  constructor(
    protected readonly db: Db,
    protected readonly backend: Backend | null,
  ) {}

  // Runs `work` in a transaction. Inside one already, it runs directly.
  protected inTx<T>(work: (ops: SqlOps) => Promise<T>): Promise<T> {
    if (!this.backend) return work(this);
    return this.backend.transaction((tx) => work(new SqlOps(tx, null)));
  }

  private async lock(key: string): Promise<void> {
    const tx = this.db as Partial<Tx>;
    if (tx.lock) await tx.lock(key);
  }

  private async one<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.db.query<T>(sql, params))[0] ?? null;
  }

  // Users

  async countUsers(): Promise<number> {
    return Number((await this.one<{ n: number | string }>('SELECT COUNT(*) AS n FROM users'))?.n ?? 0);
  }

  async createUser(user: NewUser): Promise<UserRow> {
    try {
      await this.db.run('INSERT INTO users (id, username, display_name, role, active, password_hash, token_version, created_at) VALUES (?, ?, ?, ?, 1, ?, 0, ?)', [
        user.id,
        user.username,
        user.displayName,
        user.role,
        user.passwordHash,
        user.now,
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) throw new DuplicateError('username');
      throw err;
    }
    return (await this.getUser(user.id)) as UserRow;
  }

  async getUser(id: string): Promise<UserRow | null> {
    const row = await this.one<UserDb>('SELECT * FROM users WHERE id = ?', [id]);
    return row && userOf(row);
  }

  async getUserByUsername(username: string): Promise<UserRow | null> {
    const row = await this.one<UserDb>('SELECT * FROM users WHERE username = ?', [username]);
    return row && userOf(row);
  }

  async listUsers(): Promise<UserRow[]> {
    return (await this.db.query<UserDb>('SELECT * FROM users ORDER BY active DESC, display_name, id')).map(userOf);
  }

  async updateUser(id: string, patch: UserPatch): Promise<UserRow | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.displayName !== undefined) {
      sets.push('display_name = ?');
      params.push(patch.displayName);
    }
    if (patch.role !== undefined) {
      sets.push('role = ?');
      params.push(patch.role);
    }
    if (patch.active !== undefined) {
      sets.push('active = ?');
      params.push(patch.active ? 1 : 0);
    }
    if (patch.passwordHash !== undefined) {
      sets.push('password_hash = ?');
      params.push(patch.passwordHash);
    }
    if (patch.bumpToken || patch.passwordHash !== undefined || patch.active === false) sets.push('token_version = token_version + 1');
    if (sets.length > 0) await this.db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    return this.getUser(id);
  }

  async countActiveAdmins(): Promise<number> {
    return Number((await this.one<{ n: number | string }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1"))?.n ?? 0);
  }

  // Threads

  async getThread(id: string): Promise<ThreadRow | null> {
    const row = await this.one<ThreadDb>('SELECT * FROM threads WHERE id = ?', [id]);
    return row && threadOf(row);
  }

  async getThreadByPhone(phone: string): Promise<ThreadRow | null> {
    const row = await this.one<ThreadDb>('SELECT * FROM threads WHERE phone = ?', [phone]);
    return row && threadOf(row);
  }

  private filterSql(filter: ThreadFilter, userId: string): { where: string; params: unknown[] } {
    switch (filter) {
      case 'open':
        return { where: "status = 'open'", params: [] };
      case 'mine':
        return { where: "status = 'open' AND assigned_to = ?", params: [userId] };
      case 'unassigned':
        return { where: "status = 'open' AND assigned_to IS NULL", params: [] };
      case 'unread':
        return { where: "status = 'open' AND unread_count > 0", params: [] };
      case 'blocked':
        return { where: "status = 'open' AND blocked_message_id IS NOT NULL", params: [] };
      case 'done':
        return { where: "status = 'done'", params: [] };
      default:
        return { where: '1 = 1', params: [] };
    }
  }

  async listThreads(query: ThreadQuery): Promise<ThreadPage> {
    const { where, params } = this.filterSql(query.filter, query.userId);
    const clauses = [where];
    const args = [...params];
    const q = (query.q ?? '').trim().slice(0, 100);
    if (q !== '') {
      const like = `%${escapeLike(q.toLowerCase())}%`;
      const digits = q.replace(/\D/g, '');
      const parts = ["LOWER(COALESCE(label, '')) LIKE ? ESCAPE '\\'", "LOWER(last_message_preview) LIKE ? ESCAPE '\\'", "EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = threads.id AND LOWER(m.body) LIKE ? ESCAPE '\\')"];
      args.push(like, like, like);
      // A number is looked for in the phone numbers only when the search itself looks like a number, so the words "order 137" do not match every
      // number that has 137 in it.
      if (digits.length >= 3 && /^[\d\s+().-]+$/.test(q)) {
        parts.push("phone LIKE ? ESCAPE '\\'");
        args.push(`%${digits}%`);
      }
      clauses.push(`(${parts.join(' OR ')})`);
    }
    if (query.channel) {
      clauses.push("(',' || channels || ',') LIKE ?");
      args.push(`%,${query.channel},%`);
    }
    if (query.cursor) {
      const [at, id] = query.cursor.split('|');
      if (at && id) {
        clauses.push('(sort_at < ? OR (sort_at = ? AND id < ?))');
        args.push(at, at, id);
      }
    }
    const rows = await this.db.query<ThreadDb>(`SELECT * FROM threads WHERE ${clauses.join(' AND ')} ORDER BY sort_at DESC, id DESC LIMIT ?`, [...args, query.limit + 1]);
    const threads = rows.slice(0, query.limit).map(threadOf);
    const last = threads[threads.length - 1];
    return { threads, nextCursor: rows.length > query.limit && last ? `${last.sortAt}|${last.id}` : null };
  }

  async threadCounts(userId: string): Promise<Counts> {
    const row = await this.one<Record<string, number | string | null>>(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count,
        SUM(CASE WHEN status = 'open' AND assigned_to = ? THEN 1 ELSE 0 END) AS mine,
        SUM(CASE WHEN status = 'open' AND assigned_to IS NULL THEN 1 ELSE 0 END) AS unassigned,
        SUM(CASE WHEN status = 'open' AND unread_count > 0 THEN 1 ELSE 0 END) AS unread,
        SUM(CASE WHEN status = 'open' AND blocked_message_id IS NOT NULL THEN 1 ELSE 0 END) AS blocked,
        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_count
      FROM threads`,
      [userId],
    );
    const n = (key: string) => Number(row?.[key] ?? 0);
    return { all: n('total'), open: n('open_count'), mine: n('mine'), unassigned: n('unassigned'), unread: n('unread'), blocked: n('blocked'), done: n('done_count') };
  }

  private async createThread(phone: string, at: string, readAt: string | null, contact?: ContactFacts): Promise<boolean> {
    const now = isoNow();
    const changed = await this.db.run(
      `INSERT INTO threads (id, phone, contact_id, customer_id, region, phone_international, status, status_at, read_at, sort_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?) ON CONFLICT (phone) DO NOTHING`,
      [crypto.randomUUID(), phone, contact?.contactId ?? null, contact?.customerId ?? null, contact?.region ?? null, contact?.phoneInternational ?? null, at, readAt, sortKey(at), now, now],
    );
    return changed > 0;
  }

  async recordMessages(inputs: RecordMessage[]): Promise<RecordResult[]> {
    if (inputs.length === 0) return [];
    return this.inTx((ops) => ops.recordInTransaction(inputs));
  }

  private async recordInTransaction(inputs: RecordMessage[]): Promise<RecordResult[]> {
    const groups = new Map<string, RecordMessage[]>();
    for (const input of inputs) groups.set(input.phone, [...(groups.get(input.phone) ?? []), input]);
    const results = new Map<string, RecordResult>();

    for (const [phone, group] of groups) {
      await this.lock(`thread:${phone}`);
      const firstAt = [...group.map((item) => item.createdAt)].sort()[0] as string;
      const contact = [...group].reverse().find((item) => item.contact)?.contact;
      const creator = group.find((item) => item.newThreadReadAt !== undefined);
      const threadCreated = await this.createThread(phone, firstAt, creator?.newThreadReadAt ?? null, contact);
      const thread = (await this.getThreadByPhone(phone)) as ThreadRow;

      const known = await this.messagesByIds(group.map((item) => item.id));
      const inserted = new Set<string>();

      const created: RecordMessage[] = [];
      const outcomes: Array<{ input: RecordMessage; created: boolean; changed: boolean }> = [];
      for (const input of group) {
        let existing = known.get(input.id);
        if (!existing && inserted.has(input.id)) existing = (await this.getMessage(input.id)) ?? undefined;
        if (!existing) {
          await this.insertMessage(thread.id, input);
          inserted.add(input.id);
          created.push(input);
          outcomes.push({ input, created: true, changed: true });
        } else {
          outcomes.push({ input, created: false, changed: await this.updateMessage(existing, input) });
        }
      }

      if (contact) await this.attachContactFacts(thread, contact);
      await this.refreshThread(thread.id);
      const refreshed = (await this.getThread(thread.id)) as ThreadRow;
      // A webhook gives the time of a message to the second, so a reply in the second a thread was marked done can carry a time before it.
      // Comparing from the start of that second reopens it, and reopening is the safe mistake: a person marks it done again.
      const doneSecond = refreshed.statusAt.slice(0, 19);
      const reopened = created.some((item) => item.direction === 'inbound' && item.createdAt >= doneSecond) && refreshed.status === 'done';
      if (reopened) await this.db.run("UPDATE threads SET status = 'open', status_at = ? WHERE id = ?", [isoNow(), thread.id]);
      const final = (await this.getThread(thread.id)) as ThreadRow;

      const stored = await this.messagesByIds(group.map((item) => item.id));
      for (const outcome of outcomes) {
        const message = stored.get(outcome.input.id) as MessageRow;
        results.set(outcome.input.id, { message, thread: final, created: outcome.created, changed: outcome.changed, threadCreated: threadCreated && created[0] === outcome.input });
      }
    }
    return inputs.map((input) => results.get(input.id) as RecordResult);
  }

  private async messagesByIds(ids: string[]): Promise<Map<string, MessageRow>> {
    const found = new Map<string, MessageRow>();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      for (const row of await this.db.query<MessageDb>(`SELECT * FROM messages WHERE id IN (${placeholders(chunk.length)})`, chunk)) found.set(row.id, messageOf(row));
    }
    return found;
  }

  private async insertMessage(threadId: string, m: RecordMessage): Promise<void> {
    const now = isoNow();
    try {
      await this.db.run(
        `INSERT INTO messages (id, thread_id, direction, channel, status, status_at, body, header, footer, buttons, has_media, template_id, template_name, reason_code, reason, sent_by, client_request_id, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          m.id,
          threadId,
          m.direction,
          m.channel,
          m.status,
          m.statusAt,
          m.body ?? '',
          m.header ?? null,
          m.footer ?? null,
          JSON.stringify(m.buttons ?? []),
          m.hasMedia ? 1 : 0,
          m.templateId ?? null,
          m.templateName ?? null,
          m.reasonCode ?? null,
          m.reason ?? null,
          m.sentBy ?? null,
          m.clientRequestId ?? null,
          m.source,
          m.createdAt,
          now,
        ],
      );
    } catch (err) {
      if (isUniqueViolation(err) && m.clientRequestId) throw new DuplicateError('request');
      throw err;
    }
  }

  // Moves a stored message forward. Returns whether anything changed.
  private async updateMessage(current: MessageRow, m: RecordMessage): Promise<boolean> {
    const sets: string[] = [];
    const params: unknown[] = [];
    const set = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      params.push(value);
    };
    if (advanceStatus(current.status, m.status)) {
      set('status', m.status);
      set('status_at', m.statusAt);
      if (m.reasonCode) set('reason_code', m.reasonCode);
      if (m.reason) set('reason', m.reason);
    } else if (current.status === m.status) {
      if (m.reasonCode && !current.reasonCode) set('reason_code', m.reasonCode);
      if (m.reason && !current.reason) set('reason', m.reason);
    }
    if (current.body === '' && m.body) set('body', m.body);
    if (!current.header && m.header) set('header', m.header);
    if (!current.footer && m.footer) set('footer', m.footer);
    if (current.buttons.length === 0 && m.buttons && m.buttons.length > 0) set('buttons', JSON.stringify(m.buttons));
    if (!current.hasMedia && m.hasMedia) set('has_media', 1);
    if (!current.templateName && m.templateName) {
      set('template_name', m.templateName);
      set('template_id', m.templateId ?? null);
    }
    if (current.channel === 'auto' && m.channel !== 'auto') set('channel', m.channel);
    if (!current.sentBy && m.sentBy) set('sent_by', m.sentBy);
    if (!current.clientRequestId && m.clientRequestId) set('client_request_id', m.clientRequestId);
    // A read of the conversation is the only source that states when a message was created.
    if (m.source === 'sync' && current.createdAt !== m.createdAt) set('created_at', m.createdAt);
    if (sets.length === 0) return false;
    await this.db.run(`UPDATE messages SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, [...params, isoNow(), current.id]);
    return true;
  }

  private async attachContactFacts(thread: ThreadRow, contact: ContactFacts): Promise<void> {
    if (thread.contactId === contact.contactId && thread.customerId === contact.customerId && thread.region === contact.region && thread.phoneInternational === contact.phoneInternational) return;
    await this.db.run('UPDATE threads SET contact_id = ?, customer_id = COALESCE(?, customer_id), region = COALESCE(?, region), phone_international = COALESCE(?, phone_international) WHERE id = ?', [
      contact.contactId,
      contact.customerId,
      contact.region,
      contact.phoneInternational,
      thread.id,
    ]);
  }

  // Recomputes everything a thread shows from its messages, so the result does not depend on the order the messages arrived in.
  private async refreshThread(threadId: string): Promise<void> {
    const thread = (await this.getThread(threadId)) as ThreadRow;
    const last = await this.one<{ body: string; direction: string; channel: string; created_at: string }>(
      'SELECT body, direction, channel, created_at FROM messages WHERE thread_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      [threadId],
    );
    const channels = (await this.db.query<{ channel: string }>("SELECT channel FROM messages WHERE thread_id = ? AND channel <> 'auto' GROUP BY channel ORDER BY MIN(created_at), channel", [threadId])).map((r) => r.channel);
    const inbound = await this.one<{ channel: string; created_at: string }>("SELECT channel, created_at FROM messages WHERE thread_id = ? AND direction = 'inbound' ORDER BY created_at DESC, id DESC LIMIT 1", [threadId]);
    const reply = await this.one<{ at: string | null }>(`SELECT MAX(created_at) AS at FROM messages WHERE thread_id = ? AND direction = 'inbound' AND UPPER(TRIM(body)) NOT IN (${KEYWORD_LIST})`, [threadId, ...OPT_OUT_KEYWORDS]);
    const whatsapp = await this.one<{ at: string | null }>(
      `SELECT MAX(created_at) AS at FROM messages WHERE thread_id = ? AND direction = 'inbound' AND channel = 'whatsapp' AND UPPER(TRIM(body)) NOT IN (${KEYWORD_LIST})`,
      [threadId, ...OPT_OUT_KEYWORDS],
    );
    const template = await this.one<{ at: string | null }>(
      `SELECT MAX(created_at) AS at FROM messages WHERE thread_id = ? AND direction = 'outbound' AND template_name IS NOT NULL AND template_name <> ? AND status NOT IN (${placeholders(NOT_A_TEMPLATE_SEND.length)})`,
      [threadId, FREE_TEXT_TEMPLATE, ...NOT_A_TEMPLATE_SEND],
    );
    const unread = await this.one<{ n: number | string }>("SELECT COUNT(*) AS n FROM messages WHERE thread_id = ? AND direction = 'inbound' AND created_at > ?", [threadId, thread.readAt ?? '']);
    const outbound = await this.one<{ id: string; status: string; reason_code: string | null; reason: string | null; status_at: string }>(
      "SELECT id, status, reason_code, reason, status_at FROM messages WHERE thread_id = ? AND direction = 'outbound' ORDER BY created_at DESC, id DESC LIMIT 1",
      [threadId],
    );
    // The last consent keyword the contact sent decides the opt out, unless a contact event or a read from Sent is newer than it. Only Sent's
    // default keywords are known here, so a custom keyword is missed until a contact event or Refresh this thread says so.
    const consent = await this.one<{ body: string; created_at: string }>(
      `SELECT body, created_at FROM messages WHERE thread_id = ? AND direction = 'inbound' AND UPPER(TRIM(body)) IN (${placeholders(CONSENT_KEYWORDS.length)}) ORDER BY created_at DESC, id DESC LIMIT 1`,
      [threadId, ...CONSENT_KEYWORDS],
    );
    if (consent && (!thread.optOutAt || consent.created_at > thread.optOutAt)) {
      await this.db.run('UPDATE threads SET opted_out = ?, opt_out_at = ? WHERE id = ?', [OPT_OUT_KEYWORDS.includes(consent.body.trim().toUpperCase()) ? 1 : 0, consent.created_at, threadId]);
    }
    const blocked = outbound && BLOCKING_STATUSES.includes(outbound.status) && outbound.id !== thread.blockedDismissedId ? outbound : null;

    await this.db.run(
      `UPDATE threads SET channels = ?, last_channel = ?, last_message_at = ?, last_message_preview = ?, last_direction = ?, last_inbound_channel = ?, last_inbound_at = ?,
        last_whatsapp_inbound_at = ?, last_reply_at = ?, last_template_at = ?, unread_count = ?, sort_at = ?,
        blocked_message_id = ?, blocked_status = ?, blocked_code = ?, blocked_reason = ?, blocked_at = ?, updated_at = ? WHERE id = ?`,
      [
        channels.join(','),
        last?.channel ?? null,
        last?.created_at ?? null,
        last ? preview(last.body) : '',
        last?.direction ?? null,
        inbound?.channel ?? null,
        inbound?.created_at ?? null,
        whatsapp?.at ?? null,
        reply?.at ?? null,
        template?.at ?? null,
        Number(unread?.n ?? 0),
        sortKey(last?.created_at ?? thread.createdAt),
        blocked?.id ?? null,
        blocked?.status ?? null,
        blocked?.reason_code ?? null,
        blocked?.reason ?? null,
        blocked?.status_at ?? null,
        isoNow(),
        threadId,
      ],
    );
  }

  async applyOptOut(input: OptOutInput): Promise<ThreadRow | null> {
    return this.inTx(async (ops) => {
      await ops.lock(`thread:${input.phone}`);
      await ops.createThread(input.phone, input.at, input.at, input.contact);
      const thread = (await ops.getThreadByPhone(input.phone)) as ThreadRow;
      if (thread.optOutAt && input.at < thread.optOutAt) return thread;
      await ops.db.run('UPDATE threads SET opted_out = ?, opt_out_at = ?, updated_at = ? WHERE id = ?', [input.optedOut ? 1 : 0, input.at, isoNow(), thread.id]);
      if (input.contact) await ops.attachContactFacts(thread, input.contact);
      return ops.getThread(thread.id);
    });
  }

  async attachContact(threadId: string, contact: ContactFacts, optedOut?: { value: boolean; at: string }): Promise<ThreadRow | null> {
    const thread = await this.getThread(threadId);
    if (!thread) return null;
    await this.attachContactFacts(thread, contact);
    if (optedOut) await this.db.run('UPDATE threads SET opted_out = ?, opt_out_at = ?, updated_at = ? WHERE id = ?', [optedOut.value ? 1 : 0, optedOut.at, isoNow(), threadId]);
    return this.getThread(threadId);
  }

  async markRead(threadId: string, at: string): Promise<ThreadRow | null> {
    return this.inTx(async (ops) => {
      if (!(await ops.getThread(threadId))) return null;
      await ops.db.run('UPDATE threads SET read_at = ? WHERE id = ?', [at, threadId]);
      await ops.refreshThread(threadId);
      return ops.getThread(threadId);
    });
  }

  async markUnread(threadId: string): Promise<ThreadRow | null> {
    return this.inTx(async (ops) => {
      const thread = await ops.getThread(threadId);
      if (!thread) return null;
      const readAt = thread.lastInboundAt ? new Date(Date.parse(thread.lastInboundAt) - 1).toISOString() : null;
      await ops.db.run('UPDATE threads SET read_at = ? WHERE id = ?', [readAt, threadId]);
      await ops.refreshThread(threadId);
      return ops.getThread(threadId);
    });
  }

  async setAssignee(threadId: string, expected: string | null, next: string | null): Promise<ThreadRow | null> {
    const changed =
      expected === null
        ? await this.db.run('UPDATE threads SET assigned_to = ?, updated_at = ? WHERE id = ? AND assigned_to IS NULL', [next, isoNow(), threadId])
        : await this.db.run('UPDATE threads SET assigned_to = ?, updated_at = ? WHERE id = ? AND assigned_to = ?', [next, isoNow(), threadId, expected]);
    return changed > 0 ? this.getThread(threadId) : null;
  }

  async setThreadStatus(threadId: string, status: ThreadStatus, at: string): Promise<ThreadRow | null> {
    await this.db.run('UPDATE threads SET status = ?, status_at = ?, updated_at = ? WHERE id = ?', [status, at, isoNow(), threadId]);
    return this.getThread(threadId);
  }

  async setLabel(threadId: string, label: string | null): Promise<ThreadRow | null> {
    await this.db.run('UPDATE threads SET label = ?, updated_at = ? WHERE id = ?', [label, isoNow(), threadId]);
    return this.getThread(threadId);
  }

  async dismissBlocked(threadId: string): Promise<ThreadRow | null> {
    return this.inTx(async (ops) => {
      const thread = await ops.getThread(threadId);
      if (!thread) return null;
      if (thread.blockedMessageId) await ops.db.run('UPDATE threads SET blocked_dismissed_id = ? WHERE id = ?', [thread.blockedMessageId, threadId]);
      await ops.refreshThread(threadId);
      return ops.getThread(threadId);
    });
  }

  // Messages

  async listMessages(threadId: string, limit: number, beforeId?: string): Promise<{ messages: MessageRow[]; hasOlder: boolean }> {
    const clauses = ['thread_id = ?'];
    const params: unknown[] = [threadId];
    if (beforeId) {
      const anchor = await this.one<{ created_at: string }>('SELECT created_at FROM messages WHERE id = ? AND thread_id = ?', [beforeId, threadId]);
      if (anchor) {
        clauses.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(anchor.created_at, anchor.created_at, beforeId);
      }
    }
    const rows = await this.db.query<MessageDb>(`SELECT * FROM messages WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`, [...params, limit + 1]);
    return { messages: rows.slice(0, limit).map(messageOf).reverse(), hasOlder: rows.length > limit };
  }

  async getMessage(id: string): Promise<MessageRow | null> {
    const row = await this.one<MessageDb>('SELECT * FROM messages WHERE id = ?', [id]);
    return row && messageOf(row);
  }

  async findByRequestId(requestId: string): Promise<MessageRow | null> {
    const row = await this.one<MessageDb>('SELECT * FROM messages WHERE client_request_id = ?', [requestId]);
    return row && messageOf(row);
  }

  // Notes

  async addNote(note: { id: string; threadId: string; authorId: string; body: string; now: string }): Promise<NoteRow> {
    await this.db.run('INSERT INTO notes (id, thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [note.id, note.threadId, note.authorId, note.body, note.now]);
    return { id: note.id, threadId: note.threadId, authorId: note.authorId, body: note.body, createdAt: note.now };
  }

  private static noteOf = (r: { id: string; thread_id: string; author_id: string; body: string; created_at: string }): NoteRow => ({
    id: r.id,
    threadId: r.thread_id,
    authorId: r.author_id,
    body: r.body,
    createdAt: r.created_at,
  });

  async listNotes(threadId: string): Promise<NoteRow[]> {
    const rows = await this.db.query<{ id: string; thread_id: string; author_id: string; body: string; created_at: string }>('SELECT * FROM notes WHERE thread_id = ? ORDER BY created_at, id', [threadId]);
    return rows.map(SqlOps.noteOf);
  }

  async getNote(id: string): Promise<NoteRow | null> {
    const row = await this.one<{ id: string; thread_id: string; author_id: string; body: string; created_at: string }>('SELECT * FROM notes WHERE id = ?', [id]);
    return row && SqlOps.noteOf(row);
  }

  async deleteNote(id: string): Promise<void> {
    await this.db.run('DELETE FROM notes WHERE id = ?', [id]);
  }

  // Events and settings

  async claimEvent(eventId: string, at: string): Promise<boolean> {
    return (await this.db.run('INSERT INTO seen_events (event_id, seen_at) VALUES (?, ?) ON CONFLICT (event_id) DO NOTHING', [eventId, at])) > 0;
  }

  async recordUnattributed(event: UnattributedEvent): Promise<void> {
    await this.db.run('INSERT INTO unattributed_events (event_id, account_id, event, received_at, reason, body) VALUES (?, ?, ?, ?, ?, ?)', [
      event.eventId,
      event.accountId,
      event.event,
      event.receivedAt,
      event.reason,
      event.body.slice(0, UNATTRIBUTED_BODY_CHARS),
    ]);
    await this.db.run(`DELETE FROM unattributed_events WHERE id NOT IN (SELECT id FROM unattributed_events ORDER BY id DESC LIMIT ${UNATTRIBUTED_KEEP})`);
  }

  async listUnattributed(limit: number): Promise<UnattributedEvent[]> {
    const rows = await this.db.query<{ event_id: string; account_id: string | null; event: string; received_at: string; reason: string; body: string }>('SELECT * FROM unattributed_events ORDER BY id DESC LIMIT ?', [limit]);
    return rows.map((r) => ({ eventId: r.event_id, accountId: r.account_id, event: r.event, receivedAt: r.received_at, reason: r.reason, body: r.body }));
  }

  async getMeta(key: string): Promise<string | null> {
    return (await this.one<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]))?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }

  async pruneEvents(before: Date): Promise<void> {
    await this.db.run('DELETE FROM seen_events WHERE seen_at < ?', [before.toISOString()]);
  }
}

export class SqlStore extends SqlOps implements Store {
  constructor(readonly backend: Backend) {
    super(backend, backend);
  }

  atomically<T>(work: (ops: StoreOps) => Promise<T>): Promise<T> {
    return this.backend.transaction((tx) => work(new SqlOps(tx, null)));
  }

  close(): Promise<void> {
    return this.backend.close();
  }
}
