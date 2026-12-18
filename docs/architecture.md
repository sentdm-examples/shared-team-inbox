# Architecture

This page says which part of the app decides what, how the data is shaped, and where each rule is enforced. The file names are real: every statement here can be checked in the code.

<p align="center">
  <img src="flow.svg" alt="A contact texts on SMS, WhatsApp or RCS. Sent applies conversation rules and opt out. Signed webhooks reach the webhooks endpoint, which verifies the signature over the raw bytes, checks a five minute window, dedupes on the webhook id and records the message. A sync module lists conversations from Sent on first load, on Refresh and lazily. Both write to one store holding threads, messages, notes and users. The staff browser uses the api to sign in, read threads, reply, assign and add notes. A reply passes a gate and goes to Sent as free text or as a template." width="100%">
</p>

## One account, one thread per phone number

The inbox serves one Sent account: the organization the API key belongs to, or one sender profile when `SENT_PROFILE_ID` is set. With a profile every request carries `x-profile-id`, and only that profile's events are applied. There is no tenant model.

A thread is one row in `threads` with a unique E.164 phone number. SMS, MMS, WhatsApp and RCS messages with the same number land in the same thread, because that is how the person experiences it. When Sent has told the app the `contact_id` and `customer_id` (they come on every message of `GET /v3/conversations`), the thread stores them and `src/conversation-id.ts` derives the conversation id Sent uses for `GET /v3/conversations/{id}`.

## Which file decides what

| File | Decides |
| --- | --- |
| `src/sent.ts` | The only file that imports `@sentdm/sentdm`. Turns Sent's responses into this app's types (`normalizeMessage`, `templatePreviews`), cleans text from contacts (`cleanText`), and makes the six reads and two sends the app uses. |
| `src/store.ts` | The `Store` and `StoreOps` interfaces, the row types, and `advanceStatus`, the forward only status rule. |
| `src/sql-store.ts` | Every query, for SQLite and Postgres alike: the schema, `recordMessages`, how a thread is recomputed, the blocked indicator, assignment compare and set, `claimEvent`. |
| `src/sqlite-store.ts`, `src/postgres-store.ts` | Only the connection and the transaction wrapper of each database. Postgres creates its schema under a transaction scoped advisory lock. |
| `src/ingest.ts` | Turns a message from a read of Sent and a webhook body into one `RecordMessage`. Knows which webhook events the app uses. |
| `src/sync.ts` | Reads `GET /v3/conversations` pages into the store, and decides when to read again. |
| `src/webhook.ts` | `POST /webhooks/sent`: signature, account check, dedupe claim, apply. |
| `src/signature.ts` | The Standard Webhooks signature and the 5 minute replay window. |
| `src/windows.ts` | The send gate: whether free text is offered on a channel, and the WhatsApp window. Pure functions. |
| `src/inbox.ts` | What a person can do with a thread: list, read, assign, reply with text or a template, notes, refresh. |
| `src/api.ts` | The route table with an access level per route, the dispatcher, CSRF checks and the sign in limits. |
| `src/sessions.ts`, `src/users.ts`, `src/passwords.ts` | The signed cookie, accounts and roles, scrypt hashing. |
| `src/errors.ts` | Sent's error classes turned into sentences, and `REASON_HELP`, the advice for each reason code the app knows. |
| `src/views.ts` | The JSON shapes the browser gets, including the blocked indicator and the gates. |
| `src/account.ts`, `src/setup.ts` | Which account the events must belong to, and the checks behind the `/setup` page. |
| `src/config.ts`, `src/bootstrap.ts`, `src/runtime.ts` | Reading the environment, wiring everything together once per process. |

## The data model

| Table | Holds |
| --- | --- |
| `threads` | One row per phone number: contact ids, label, status (`open` or `done`), assignee, opt out state and time, the channels used, the last message and a preview, the facts the gate needs (`last_whatsapp_inbound_at`, `last_reply_at`, `last_template_at`), the read position and unread count, and the blocked indicator columns. |
| `messages` | One row per Sent message id: direction, channel, status and when it was set, text, template name, `reason_code` and `reason`, who in the team sent it, the request id of a reply, and where the app learned it (`sync`, `webhook` or `reply`). |
| `notes` | Internal notes on a thread. They are never sent to Sent. |
| `users` | Staff accounts: user name, display name, role (`admin` or `agent`), `active`, scrypt hash and a token version. |
| `seen_events` | The `webhook-id` of every event applied, with the time. Pruned after 30 days. |
| `unattributed_events` | The last 500 events that did not belong to this account, for the setup page. Not applied. |
| `meta` | Small facts: when the last read of Sent started and finished, its last error. |

## Two inputs, one function

New messages and status changes reach the store two ways:

1. A read of `GET /v3/conversations` (`src/sync.ts`). That endpoint is a flat list of every message of the account, newest first, 100 at most per page.
2. A signed webhook (`src/webhook.ts`): `message.received`, the outbound status events, and `contact.opt_out` and `contact.opt_in`.

Both are turned into `RecordMessage` objects (`src/ingest.ts`) and written by `recordMessages` in `src/sql-store.ts`. A reply the app sends itself takes the same route. For each phone number in a batch, the function takes a lock on the number, creates the thread if needed, inserts the messages it has not seen, moves the ones it has, and then recomputes the thread from its messages. Because the thread is recomputed rather than patched, the result does not depend on the order in which the two inputs delivered things.

Status moves forward only. `advanceStatus` in `src/store.ts` follows Sent's delivery model: QUEUED and SCHEDULED rank 0, ROUTED 1, SENT 2, DELIVERED, FAILED, BLOCKED, FILTERED and CANCELLED 3, READ 4. A status replaces the stored one only with a higher rank, and READ, FAILED, BLOCKED, FILTERED and CANCELLED never change. A late `message.sent` after `message.delivered` changes nothing. A message that Sent reroutes after a failure keeps FAILED here.

## What the webhook does, in order

1. A method other than POST gets 405. No configured secret gets 503, so Sent retries until one is set.
2. The body is read as bytes, at most 100,000 of them, and never decoded before the signature is checked.
3. The headers must be Sent's Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`), or the older `X-Webhook-*` set. Missing headers get 400.
4. `verifySignature` computes HMAC-SHA256 over `id.timestamp.body` with the decoded secret and compares in constant time. A timestamp more than 300 seconds from the clock fails, so a captured request cannot be replayed later. Several secrets are accepted at once, for rotation. A bad signature gets 401.
5. The body is parsed. An event the app does not use, or one it cannot place in a thread, is answered `200` with `ignored`, because an error status would only make Sent retry.
6. Account attribution: `payload.account_id` must equal the account of this inbox (the profile id, or the organization id learned once from `GET /v3/me`). Otherwise the event is stored in `unattributed_events` and not applied. An inheritable webhook also delivers the events of the organization's profiles, which is why this check exists.
7. In one transaction, `claimEvent` inserts the `webhook-id` into `seen_events` and the event is applied. A repeated id returns `duplicate`. If the write fails, the transaction rolls back and the claim goes with it, so Sent's next retry is applied instead of being skipped. Only that case answers `500`.

## Read and unread

Read state is one position per thread, shared by the team, not one per person. The unread count is the number of inbound messages newer than the thread's `read_at`. Opening a thread and sending a reply move the position; Mark unread clears it. The first read of an empty store marks everything it imports as read, so a new install does not open with every thread unread. An inbound message on a thread marked Done reopens it.

## Freshness: webhooks first, polling second

When the thread list is read, `ensureFresh` in `src/sync.ts` starts a read of Sent if the last attempt is older than `SYNC_INTERVAL_SECONDS` (60 by default). It waits for that read only when the store has never been read. A read fetches page after page and stops when a page held nothing new, when Sent has no more pages, or after `SYNC_MAX_PAGES` pages (5 by default). The Refresh from Sent button runs a read now. The browser polls the app, not Sent: the list every 8 seconds and an open thread every 5 seconds, only while the tab is visible. There is no push.

## How blocked is derived

Nothing is stored as "blocked" by hand. When a thread is recomputed, the latest outbound message is looked at. If its status is BLOCKED, FAILED or FILTERED and it is not the message the person pressed Mark handled on, its id, status, `reason_code` and `reason` are copied to the thread's blocked columns. `views.ts` adds `REASON_HELP` advice for the code. The indicator clears by itself when a later outbound message is not in a blocking status, or when someone presses Mark handled, which remembers that message id. A BUSINESS_004 on a filtered message also marks the contact as opted out.

The opt out flag has four sources, and the newest signal wins. A `contact.opt_out` or `contact.opt_in` event, a `message.filtered` with BUSINESS_004, a read of the contact's `opt_out` by Refresh this thread, and the last consent keyword among the contact's messages (`STOP`, `CANCEL`, `UNSUBSCRIBE`, `QUIT` and `END` opt out, `START`, `UNSTOP` and `SUBSCRIBE` opt back in, the whole trimmed text, case aside). The last one is an inference from Sent's default keyword list, so a first import already shows an opt out that is in the history. Custom keywords are not known.

## The gate

`src/windows.ts` computes what to offer on each channel the thread used, plus `auto`, from facts stored on the thread:

- Opted out: nothing, on any channel.
- WhatsApp: free text only if the last inbound WhatsApp message that was not an opt-out keyword is less than 24 hours old.
- SMS, RCS and auto: free text if the contact ever replied with something that was not an opt-out keyword, or an approved template went out in the last 7 days.

`inbox.reply` refuses free text when the gate says template only (409 `template_required`) or unavailable (409 `opted_out`). `inbox.replyTemplate` refuses only an opted out contact, because a template is how a closed window is handled. The gate is advice from stored messages. Sent decides in the end, and its answer comes back as an event and shows up in the blocked indicator.

## Who may do what

`src/api.ts` holds one table of routes. Each names an access level (`public`, `staff` or `admin`), and the dispatcher checks it before any handler runs, after the CSRF checks for anything that is not a GET. A thread has at most one assignee, changed by compare and set: the request says who it expects to hold the thread, and a mismatch answers 409. A reply to a thread someone else holds needs an explicit take over. Replies carry a `requestId`, sent to Sent as the `Idempotency-Key` and stored on the message, so a double click answers with the first message instead of sending twice. [Security](security.md) has the rest.
