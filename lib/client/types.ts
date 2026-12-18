// The JSON the HTTP API returns, shared by the server (src/views.ts, src/api.ts) and the browser. Dates are ISO 8601 strings in UTC.

export type Role = 'admin' | 'agent';

// The channel of one message. `auto` is the pseudo channel Sent reports (`sent` or `auto`) for a send that was stopped before a channel was picked.
export type Channel = 'sms' | 'mms' | 'whatsapp' | 'rcs' | 'auto';

export type Direction = 'inbound' | 'outbound';

// Sent's message statuses, plus SIMULATED for a reply sent while SENT_SANDBOX is on (nothing was sent).
export type MessageStatus =
  | 'RECEIVED'
  | 'QUEUED'
  | 'ROUTED'
  | 'SCHEDULED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'BLOCKED'
  | 'FILTERED'
  | 'CANCELLED'
  | 'SIMULATED';

export type ThreadStatus = 'open' | 'done';

export type ThreadFilter = 'open' | 'mine' | 'unassigned' | 'unread' | 'blocked' | 'done' | 'all';

export interface ApiErrorBody {
  error: string;
  code?: string;
  fix?: string;
}

export interface UserView {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  createdAt: string;
}

export interface PersonRef {
  id: string;
  displayName: string;
}

export interface SessionView {
  signedIn: boolean;
  user?: UserView;
}

export interface PublicConfig {
  inboxName: string;
  sandbox: boolean;
  webhookUrl: string | null;
  syncIntervalSeconds: number;
  maxReplyChars: number;
}

// Why the last send to a contact did not go out, as Sent reported it on message.blocked, message.failed or message.filtered.
export interface BlockedView {
  messageId: string;
  status: 'BLOCKED' | 'FAILED' | 'FILTERED';
  code: string | null;
  reason: string | null;
  // A sentence of this app for the codes it knows, with what to do next. Null for any other code.
  help: string | null;
  at: string;
}

// The WhatsApp customer service window of one contact, from the last inbound WhatsApp message. Null in a thread that never used WhatsApp.
export interface WhatsAppWindow {
  open: boolean;
  lastInboundAt: string;
  // lastInboundAt plus 24 hours.
  closesAt: string;
}

export interface ThreadSummary {
  id: string;
  phone: string;
  phoneDisplay: string;
  label: string | null;
  // The label, or the number when there is none.
  title: string;
  region: string | null;
  status: ThreadStatus;
  assignedTo: PersonRef | null;
  // Channels that have carried a message in this thread, in the order they first appeared.
  channels: Channel[];
  lastChannel: Channel | null;
  lastMessageAt: string | null;
  lastMessagePreview: string;
  lastDirection: Direction | null;
  unread: number;
  optedOut: boolean;
  blocked: BlockedView | null;
  whatsapp: WhatsAppWindow | null;
}

export interface Counts {
  open: number;
  mine: number;
  unassigned: number;
  unread: number;
  blocked: number;
  done: number;
  all: number;
}

export interface ThreadList {
  threads: ThreadSummary[];
  nextCursor: string | null;
  counts: Counts;
  // When the last read of GET /v3/conversations finished. Null before the first one.
  lastSyncAt: string | null;
}

export type GateMode = 'free_form' | 'template_only' | 'unavailable';
export type GateReason = 'window_open' | 'window_closed' | 'replied' | 'template_recent' | 'no_conversation' | 'opted_out';

// What a reply on one channel may be right now, by the rules in Sent's two way conversations guide. Computed from the messages this app holds.
export interface ChannelGate {
  channel: 'sms' | 'whatsapp' | 'rcs' | 'auto';
  mode: GateMode;
  reason: GateReason;
  // For a WhatsApp window that is open, when it closes. For an SMS, RCS or auto conversation held open by a template only, when that ends.
  until: string | null;
  // One sentence for the person writing the reply.
  detail: string;
}

export interface MessageView {
  id: string;
  direction: Direction;
  channel: Channel;
  status: MessageStatus;
  // Plain text. The browser renders it as text and never as HTML.
  body: string;
  header: string | null;
  footer: string | null;
  buttons: string[];
  hasMedia: boolean;
  templateName: string | null;
  reasonCode: string | null;
  reason: string | null;
  sentBy: PersonRef | null;
  // How the app learned of the message: a signed webhook, a read of GET /v3/conversations, or a reply written in this inbox.
  source: 'webhook' | 'sync' | 'reply';
  createdAt: string;
}

export interface NoteView {
  id: string;
  author: PersonRef;
  body: string;
  createdAt: string;
}

export interface ThreadDetail extends ThreadSummary {
  contactId: string | null;
  // The conversation id Sent derives from the customer id and the contact id. Null until a message has told this app both.
  conversationId: string | null;
  messages: MessageView[];
  // True when older messages are stored than the ones returned.
  hasOlder: boolean;
  notes: NoteView[];
  gates: ChannelGate[];
  // The channel a reply goes out on unless the person picks another: the one the contact wrote on last.
  replyChannel: 'sms' | 'whatsapp' | 'rcs' | 'auto';
}

export interface TemplateView {
  id: string;
  name: string;
  category: string | null;
  channels: string[];
  // Variable names the sender must fill, in order.
  variables: string[];
  // The text per channel with `{{n:variable}}` placeholders replaced by `{name}`.
  previews: Record<string, string>;
}

export interface TemplateList {
  templates: TemplateView[];
}

export interface TeamList {
  users: UserView[];
}

export interface SyncResult {
  fetched: number;
  added: number;
  updated: number;
  pages: number;
  at: string;
}

export type SetupState = 'done' | 'todo' | 'warn';

export interface SetupItem {
  id: 'api_key' | 'account' | 'webhook_secret' | 'webhook' | 'sync' | 'public_url';
  label: string;
  state: SetupState;
  detail: string;
  fix?: string;
}

export interface SetupView {
  items: SetupItem[];
  sandbox: boolean;
  accountId: string | null;
  webhookUrl: string | null;
  lastSyncAt: string | null;
  // Signed events this app received for another account and did not apply, newest first.
  ignoredEvents: Array<{ at: string; event: string; accountId: string | null; reason: string }>;
}
