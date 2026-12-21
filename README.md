<p align="center">
  <img src="docs/banner.svg" alt="Shared team inbox for SMS, WhatsApp and RCS: one thread per contact, human replies, a WhatsApp 24 hour window indicator and template replies, on the Sent API" width="100%">
</p>

# Shared Team Inbox

**An open source example of a shared team inbox for SMS, WhatsApp and RCS, on [Sent](https://sent.dm), in TypeScript and Next.js.** Every contact is one thread, whichever channel they write on. Teammates take a thread, reply as a person, leave internal notes and see the WhatsApp 24 hour window as a countdown. When the window is closed the reply form becomes an approved template form, and when Sent blocks or refuses a message the thread shows Sent's own reason. Conversations are read from `GET /v3/conversations` and kept fresh by signed `message.received`, status and `message.blocked` webhooks, with a replay window and deduplication. It runs offline with `npm run demo`, on SQLite or Postgres, and on Render, Vercel or Docker.

<p>
  <a href="https://github.com/sentdm-examples/shared-team-inbox/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/sentdm-examples/shared-team-inbox/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node 22" src="https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white">
  <img alt="SQLite or Postgres" src="https://img.shields.io/badge/SQLite%20%7C%20Postgres-database-336791?logo=postgresql&logoColor=white">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-green.svg">
</p>

**Who it is for.** You send texts and WhatsApp messages through Sent, customers reply, and the replies need to land where a small team can see them, answer them and hand them over. If you were about to wire up Twilio Flex or buy a hosted helpdesk for that, [the comparison](docs/shared-inbox-or-hosted-helpdesk.md) lists what each one documents, with the page and the date it was read, and says when a hosted tool is the better choice. This example is the inbox sibling of [two-way-support-bot](https://github.com/sentdm-examples/two-way-support-bot), which answers texts with a keyword bot and hands over to a person. It has no bot, no routing rules, no reports and no email; [limitations](docs/limitations.md) is the full list, including what was not run against a real Sent account.

Looking for: a shared inbox for SMS and WhatsApp in Next.js, a team inbox on a messaging API, one conversation per contact across channels, human replies to WhatsApp messages, a WhatsApp 24 hour window indicator, replying with a template when the window is closed, showing why a message was blocked, assigning a conversation to a teammate, internal notes on a customer thread, a `message.received` webhook handler with signature verification and deduplication, and a reader for `GET /v3/conversations`. Start with [How do I browse Sent conversations in an inbox?](docs/how-do-i-browse-sent-conversations-in-an-inbox.md), [How does the WhatsApp 24 hour window work in a shared inbox?](docs/whatsapp-24-hour-window.md), [How do I reply when a WhatsApp window is closed?](docs/how-do-i-reply-when-a-whatsapp-window-is-closed.md) and [How do I show why a message was blocked?](docs/how-do-i-show-why-a-message-was-blocked.md), then the [FAQ](docs/faq.md).

Key Sent integration files:

- [`src/sent.ts`](src/sent.ts) is the only code that calls the Sent SDK. It lists messages with `GET /v3/conversations`, reads one conversation, one contact and the approved templates, sends free text or a template with `POST /v3/messages`, and honours `SENT_SANDBOX` and `x-profile-id`.
- [`src/webhook.ts`](src/webhook.ts) verifies, attributes (by `payload.account_id`), deduplicates and applies the events, and [`src/ingest.ts`](src/ingest.ts) reads the payloads of `message.received`, the `message.*` status events (including `message.blocked`) and `contact.opt_out` and `contact.opt_in`.
- [`src/sync.ts`](src/sync.ts) reads the flat, newest first message list of `GET /v3/conversations` into the store, and stops at the first page with nothing new.
- [`src/windows.ts`](src/windows.ts) holds the reply rules: Meta's 24 hour window for WhatsApp, and Sent's rule (the contact has replied, or an approved template went out in the last 7 days) for SMS, RCS and auto-detect.
- [`src/inbox.ts`](src/inbox.ts) does the replies, templates, take and release, notes and read state.
- [`src/sql-store.ts`](src/sql-store.ts) holds one thread per number, forward only message status and the derived blocked state, for SQLite and Postgres.
- [`src/signature.ts`](src/signature.ts) verifies Standard Webhooks signatures over the raw bytes.

More detail is in [architecture](docs/architecture.md), [features](docs/features.md), [security](docs/security.md), [going live](docs/going-live.md), [limitations](docs/limitations.md) and the [FAQ](docs/faq.md).

## Demo

```bash
git clone https://github.com/sentdm-examples/shared-team-inbox.git
cd shared-team-inbox
npm install
npm run demo
```

Requires Node.js 22.13 or later. `npm run demo` needs no account, no key and no `.env` file, and it sends nothing to Sent. It starts an offline stand in for Sent with 15 fictional conversations for a dental practice, starts the app with a temporary database, adds three teammates through the app's own API, imports the conversations, and lets the teammates take threads and leave notes. This is the output of a run on 2026-12-18, shortened:

```text
  Inbox        http://127.0.0.1:3000/sign-in
  Setup page   http://127.0.0.1:3000/setup  (admin only)

  Sign in as
    Admin    admin  user name admin, password inbox-demo-passphrase
    Ana      agent  user name ana, password inbox-demo-passphrase

  Threads (15), and where each one stands
    Daniel Okafor    sms+whatsapp  open, taken by Ana, unread, WhatsApp window open
    Maria Lopez      sms           open, unassigned, unread
    Luis Herrera     rcs+sms       open, taken by Ben, read
    Grace Chen       sms           open, taken by Ana, read, opted out, blocked (BUSINESS_004)
    Priya Raman      whatsapp      open, unassigned, read, blocked (WHATSAPP_TEMPLATE_REQUIRED), WhatsApp window closed
    Tom Becker       sms           open, unassigned, read, blocked (CONVERSATION_TEMPLATE_REQUIRED)
    Ken Watanabe     sms           done, unassigned, read

  Webhook
    The mock posted 1 signed event to the app: 1 answered 2xx, 0 failed.
```

Sign in as Ana and open Priya Raman: her last WhatsApp message is more than 24 hours old, so the form asks for a template and the thread shows the reason Sent gave. Open Daniel Okafor: the window is open and free text is allowed. A text from a new number arrives through the mock with `SENT_BASE_URL=http://127.0.0.1:4010 npm run simulate -- inbound +12125550123 'Hello, are you open Saturday?'`. Ctrl+C stops the demo and deletes the temporary files.

The mock plays Sent for the routes the app calls (`/v3/me`, `/v3/conversations`, `/v3/contacts`, `/v3/templates`, `/v3/webhooks`, `POST /v3/messages`) and posts signed webhooks. It applies the conversation rules the Sent docs state, and nothing else. [Where the mock differs from real Sent](docs/features.md#where-the-mock-differs-from-real-sent) lists the gaps. The app runs in development mode, so a page compiles the first time it opens. `npm run demo:production` builds first, and `npm run demo -- --verbose` shows the output of the app and the mock. `DEMO_APP_PORT` and `DEMO_MOCK_PORT` choose the ports, and a chosen port is never searched past. The mock also has control routes for tests, listed at the top of `scripts/mock-sent.ts`: faults at the Sent API, forced outcomes for a send, and the webhook settings that `GET /v3/webhooks` reports.

### Real setup

```bash
npm install
export SENT_DM_API_KEY=your_organization_key   # or leave it out and edit .env afterwards
npm run init -- --public-url https://your-public-url
npm run dev
```

`npm run init` writes `.env` with generated secrets and sandbox mode on. It refuses to overwrite an existing `.env` (use `-- --force`) and never prints secrets, so read the generated admin password from `.env`. Sign in as `admin`, open `/setup`, then register the webhook:

```bash
npm run setup:webhook -- https://your-public-url --write-env
```

[Going live](docs/going-live.md) has the steps from configuration to a first real message, and [How do I try the shared team inbox with my own phone?](docs/try-it-live.md) is a guided test with a checker script.

## What was checked and what was not

This is a young example. The table says what was observed and what was not, on 2026-12-18 (read only calls) and on 2026-12-21 (a live run with one real handset, below the table).

| Area | Observed | Not observed |
| --- | --- | --- |
| Reading Sent | Read only calls with a demo account: `GET /v3/me`, `GET /v3/conversations` (197 messages of 27 contacts over 2 pages), `GET /v3/conversations/{id}` (the derived id returned exactly that contact's 5 messages), `GET /v3/contacts/{id}`, `GET /v3/templates` (61) and `GET /v3/webhooks`. The shapes in the code and the mock come from these reads | A read from a Sent account with RCS configured, or with more than 100 messages in one page of results |
| Sending | Request shapes are pinned in `tests/sent.test.ts` from Sent's SDK types and docs. Live on 2026-12-21, SMS: a free text reply and the approved template `support_follow_up` were accepted, went SENT then DELIVERED and arrived on a real Indian mobile handset from the account's number. Live on 2026-12-21, WhatsApp: the template `support_follow_up` went QUEUED, PROCESSED, ROUTED, SENT, DELIVERED on the channel whatsapp to one guarded handset, so WhatsApp outbound works. Sandbox mode against real Sent (2026-12-21): 202 `QUEUED`, shown as SIMULATED, and the message count stayed at 217 ([details](docs/limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs)) | WhatsApp inbound (Sent did not record the owner's WhatsApp texts to the number, reason unknown, see below), an RCS send (the account has no RCS agent), the `message.blocked` that follows a blocked send in a run with a log (`CONVERSATION_TEMPLATE_REQUIRED` stays a finding of the mock and the documentation) |
| Webhooks | Signed deliveries from the offline mock, over real HTTP, through the real SDK client. Live on 2026-12-21: real signed `message.received` (signature valid, the app answered 200), `message.queued`, `message.routed`, `message.sent`, `message.delivered`, `contact.opt_out` and `contact.opt_in` from Sent | Retries by Sent of a failed delivery, the account being turned off after an hour of failures, the other events of Sent |
| 24 hour window | The rule is implemented from Sent's guide and tested at 23 h 59 min and 24 h 1 min. Against the offline mock, `e2e/tests/reply.spec.ts` and `e2e/tests/seeded.spec.ts` cover a closed window and the template reply | The window against Meta's real window. The live run of 2026-12-21 used SMS only, so a closed window and the template only reply on WhatsApp were not seen on real Sent |
| Databases | SQLite, and Postgres 17 on a local throwaway cluster | Neon, Render Postgres |
| Hosting | Docker image built and run locally ([details](#docker)), and built and run on an amd64 runner by the `docker (amd64)` CI job | A Render or Vercel deploy of this repository in a run with a log |
| Browser | The offline demo through the Playwright suite in Chrome (Chromium), on the desktop and at 390 pixels with touch, axe in light and dark | Firefox and Safari (not tested, by the owner's decision), a screen reader. The pages were not driven on a phone, but a real handset was used for the live message run below |
| Hand test, reported by the maintainer, not recorded in this repo | On 2026-12-21 (no log kept): a closed WhatsApp window with a template only reply, a real blocked send, the Vercel and Render deploy buttons, a screen reader, iOS Safari and Firefox. All worked, as reported | Details of those tests were not seen and are not described here. The automated suite is still Chrome only |

### What the live run of 2026-12-21 showed

On 2026-12-21 a guided Playwright run (a Chrome window, the app on a local machine behind a tunnel, the Sent test account, `SENT_SANDBOX=false`, and a local guard that allowed sends to exactly one handset, a real Indian mobile handset) exercised the app against real Sent. 31 checks passed, 0 failed and 2 could not be verified. What was seen:

- The webhook was registered with `npm run setup:webhook`, which created one webhook for the address of the run. The app answered `/healthz` through the tunnel, and the setup page showed "Webhook at Sent: Active, subscribed to message and contact events".
- An SMS from the handset to the account's US 10DLC number appeared in the inbox without pressing Refresh, through a real signed `message.received` webhook (signature valid, the app answered 200). The thread was unread, and `GET /v3/conversations` held the same message.
- A reply typed in the inbox went out. The real status webhooks arrived in order: `message.queued`, `message.routed`, `message.sent`, `message.delivered`. The thread moved SENT then DELIVERED, and the person confirmed the text arrived on the handset from the same number.
- STOP from the handset: Sent delivered `message.received` and `contact.opt_out` (the only opt out event name the app reads). The opted out banner showed and the composer was off. Sent's own text, "You have been unsubscribed and will no longer receive messages", was delivered to the handset. START: `contact.opt_in` arrived, the banner went away, the composer came back, and Sent's re-subscribe text was delivered. The contact was opted in at the end.
- The approved template `support_follow_up` was sent from the inbox (SENT then DELIVERED), and the person confirmed it arrived, by SMS.
- Cost: about 0.063 USD per SMS segment in each direction through Sent for an Indian handset. The 7 messages of the run (3 inbound, 4 outbound) cost 0.441 USD. Inbound texts are billed too.

Not verified in that run: a closed WhatsApp 24 hour window and the template only reply, a blocked send from real Sent, and RCS. WhatsApp outbound was seen later the same day (a template delivered over WhatsApp), but WhatsApp inbound was not: the owner replied in that chat and texted the number on WhatsApp, and about four minutes after the reply `GET /v3/conversations` still listed no inbound WhatsApp message. The reason is unknown. Inference, not confirmed: the WhatsApp sender's business name on the account is "Sent", so it may be a shared Sent sender whose inbound is not routed to this account. To be confirmed with Sent. Until Sent records inbound WhatsApp, the closed window and the template reply are covered offline by `e2e/tests/reply.spec.ts` and `e2e/tests/seeded.spec.ts` and by the maintainer's hand test report. Later the same day `npm run live:checklist` was run live with its own webhook and one handset: exit code 0, 8 of 11 passed, 0 failed, 3 skipped (the two WhatsApp steps and the blocked send, by the script's own reasons). Sandbox mode, a sender profile and the polling cost were run without sending, see [limitations](docs/limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs).

## Deploy

<p>
  <a href="https://render.com/deploy?repo=https://github.com/sentdm-examples/shared-team-inbox"><img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render"></a>
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Fshared-team-inbox&env=SENT_DM_API_KEY%2CADMIN_PASSWORD%2CSESSION_SECRET%2CSENT_SANDBOX&envDescription=The%20Sent%20API%20key%2C%20a%20password%20of%2010%20or%20more%20characters%20for%20the%20first%20admin%2C%20a%20random%20secret%20of%2032%20or%20more%20characters%20%28openssl%20rand%20-base64%2048%29%20and%20true%20or%20false%20for%20sandbox%20mode.&envLink=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Fshared-team-inbox%2Fblob%2Fmain%2Fdocs%2Fgoing-live.md%23vercel&project-name=shared-team-inbox&repository-name=shared-team-inbox&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%7D%5D"><img src="https://vercel.com/button" alt="Deploy with Vercel"></a>
</p>

**`SENT_SANDBOX` is `true` in the Render blueprint, so a first deploy delivers nothing: a reply is checked by Sent and shown as simulated. Reads of `GET /v3/conversations` are always real reads. On Vercel the button asks you to choose it, because the app default is `false`.**

- Render gives you an always on Docker service and a managed Postgres database, $13 a month at the prices on Render's pricing page on 2026-12-18: $7 for the `0.5c-512mb` web service and $6 for the `0.1c-256mb` database. A free web service sleeps after 15 minutes and a free database expires after 30 days, and this database holds the notes, owners and read marks that Sent cannot give back, so the blueprint uses paid plans. [`render.yaml`](render.yaml) explains the choice.
- Vercel runs the app as functions with a Neon Postgres database added through the Vercel integration. What it costs depends on your Vercel and Neon plans, which were not checked. [`vercel.json`](vercel.json) holds the region.
- Docker runs anywhere: one container, with Postgres or a volume for SQLite.

The buttons clone this repository, so they work once this code is on the default branch. **Not observed:** nobody has clicked either button, and no Render or Vercel deploy of this repository was seen. The blueprint passes Render's published schema with 0 errors, and `tests/deploy.test.ts` pins both buttons. The Vercel settings are those the sibling [multi-tenant-voice-starter](https://github.com/sentdm-examples/multi-tenant-voice-starter) found with a real throwaway deploy on 2026-12-16.

### The webhook comes second

Sent shows a webhook's signing secret once, when the webhook is created, and the webhook needs the public address, which a host gives you only after the first deploy. So every host takes two steps:

1. Deploy. The inbox works and fills from `GET /v3/conversations`, but `POST /webhooks/sent` answers `503` until the secret is set.
2. From a machine that has the key, register the webhook for the address and save the secret: `npm run setup:webhook -- https://your-address --write-env`. Put `SENT_DM_WEBHOOK_SECRET` from the printed output, or from `.env`, into the host and redeploy. On Render the variable is in the blueprint, so replace its placeholder.

Open `/setup` as the admin: every item should read done.

### Docker

```bash
docker build -t shared-team-inbox .
docker run -p 3000:3000 --env-file .env -v inbox-data:/app/data shared-team-inbox
```

The volume keeps the SQLite file in `/app/data`. Leave it out and set `DATABASE_URL` to use Postgres, which is required for more than one instance. The image runs as the `node` user, makes everything under `/app` readable even when the checkout has files only their owner can read, and checks `/healthz` every 30 seconds. Sent has to reach the app on a public https address, so set `PUBLIC_BASE_URL` to it.

Checked on 2026-12-18 on an arm64 machine, against the offline mock of Sent: an image built from a copy of the repository in which every file had mode 600 served `/sign-in` and the font, reported healthy, imported the 15 demo conversations, showed a text posted by the mock as an unread thread, and kept that thread after a restart with a volume. Not checked: that the process runs as `node`, which the entrypoint does as in the sibling repository, and an amd64 image, which is what Render builds.

## Screenshots

<table width="100%">
  <tr><td width="50%"><img src="docs/screenshots/inbox-overview.png" alt="Shared inbox with the thread list and counts on the left and the thread of Daniel Okafor on the right, with the WhatsApp window open for 23 hours 58 minutes" width="100%"><br><sub>The list, one thread, and the WhatsApp window as a countdown.</sub></td><td width="50%"><img src="docs/screenshots/thread-two-channels.png" alt="One thread of Aisha Bello with text messages and WhatsApp messages in the same conversation, each with its channel label" width="100%"><br><sub>One thread per contact, with SMS and WhatsApp in the same conversation.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/window-closed-template.png" alt="Thread of Priya Raman with a failed WhatsApp message, the closed window banner, and a template form with the reopen conversation template and its two variables filled in" width="100%"><br><sub>Window closed: the reply form asks for an approved template.</sub></td><td width="50%"><img src="docs/screenshots/blocked-reason.png" alt="Thread of Tom Becker whose last message was blocked, with the code CONVERSATION_TEMPLATE_REQUIRED, Sent's reason and what to do next" width="100%"><br><sub>A blocked message shows Sent's code and reason, and what to do.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/opted-out.png" alt="Thread of Grace Chen who sent STOP: the opted out banner and a reply box that is switched off" width="100%"><br><sub>An opted out contact: the composer is off on every channel.</sub></td><td width="50%"><img src="docs/screenshots/notes-and-owner.png" alt="Thread of Marcus Reed held by Chen, with the internal notes panel open and one note" width="100%"><br><sub>A thread has one owner, and internal notes the contact never sees.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/filter-blocked.png" alt="Inbox filtered to the three blocked threads, with Tom Becker open" width="100%"><br><sub>The Blocked filter lists every thread whose last send did not go out.</sub></td><td width="50%"><img src="docs/screenshots/setup-checks.png" alt="Setup page with six checks done: the API key, the account, the webhook secret, the public address, the webhook at Sent and reading conversations" width="100%"><br><sub>Setup checks that Sent can reach the app and the app can reach Sent.</sub></td></tr>
</table>

The screenshots are from `npm run demo` on 2026-12-18, so they show the offline mock and fictional patients, not a real Sent account. Each one is a 1440 by 900 view at twice the pixel density.

## How it works

One Next.js app serves the pages, the JSON API and the webhook endpoint. Threads, messages, notes, people and processed event ids live in SQLite, or in Postgres when `DATABASE_URL` is set.

<p align="center">
  <img src="docs/flow.svg" alt="A contact writes on SMS, WhatsApp or RCS. Sent applies its conversation rules and posts signed webhooks to the app, which verifies the signature, checks the replay window, deduplicates on the webhook id and records the message. The app also reads GET /v3/conversations on the first load, on Refresh and lazily. Both inputs feed one store. Staff sign in, open threads and reply through the API. A gate checks the WhatsApp 24 hour window and the SMS and RCS rule, and the reply goes to Sent as free text or as a template through POST /v3/messages." width="100%">
</p>

1. A contact writes. Sent posts `message.received` to `/webhooks/sent`. The app verifies the signature over the raw bytes, checks that the timestamp is within five minutes, claims the `webhook-id` and writes the message in one transaction, so a failed write releases the claim and Sent's retry is applied. An event whose `payload.account_id` is another account's is kept in a short list and not applied.
2. The same message can also arrive from `GET /v3/conversations`, which the app reads on the first load, when someone presses Refresh from Sent, and at most every minute when the thread list is read. Both routes end in one function, so a message is one row, and its status only moves forward.
3. The message lands in the thread of that phone number. The thread shows its channels, the last message, unread messages, the owner, the opt out and the WhatsApp window.
4. A teammate takes the thread. Take, release and hand over compare the current owner, so two people cannot both win. A reply to a thread someone else holds needs an explicit take over.
5. The teammate replies. The gate in `src/windows.ts` says what is allowed: free text on WhatsApp inside 24 hours of the last WhatsApp message from the contact, free text on SMS and RCS once the contact has replied or within 7 days of an approved template, and nothing at all after an opt out. Outside the rules the form offers an approved template. A request id makes a double click send once.
6. Sent accepts the send with `202` and reports the outcome later. `message.delivered`, `message.failed` and `message.blocked` update the message, and a blocked or failed last message turns the thread's blocked indicator on, with Sent's `reason_code` and `reason`, until a later send goes out or someone presses Mark handled.

## Configuration

All settings are environment variables, usually kept in `.env`. [`.env.example`](.env.example) lists each one with a comment. Invalid values stop the app at startup with one message that lists every problem.

| Variable | Default | Description |
| --- | --- | --- |
| `SENT_DM_API_KEY` | required | Sent API key. It stays on the server |
| `SENT_SANDBOX` | `false` in code, `true` in `.env.example` | Only the text `true` turns it on. Sent then validates each send and delivers nothing, and the inbox shows the reply as simulated. Reads are real reads |
| `SENT_DM_WEBHOOK_SECRET` | empty | Signing secret of the webhook. Several can be listed, separated by commas, during a rotation. Without it the webhook answers 503 and startup warns |
| `SENT_PROFILE_ID` | empty | A sender profile (UUID). Every request then carries `x-profile-id` and only that profile's events are applied |
| `ADMIN_USERNAME` | `admin` | User name of the first admin, created only when no user exists |
| `ADMIN_PASSWORD` | required | Password of the first admin. At least 10 characters, a warning under 12. Values that start with `change-me` are refused |
| `SESSION_SECRET` | required | Signs the session cookies. At least 32 characters. Values that start with `change-me` are refused |
| `INBOX_NAME` | `Maple Street Dental` | Name shown in the pages, up to 60 characters |
| `PUBLIC_BASE_URL` | empty | Public address of the app, `https://` (plain `http://` only for localhost). When empty it is read from `VERCEL_PROJECT_PRODUCTION_URL` on Vercel and from `RENDER_EXTERNAL_URL` on Render. The webhook is expected at `<address>/webhooks/sent` |
| `SYNC_INTERVAL_SECONDS` | `60` | The thread list starts a read of `GET /v3/conversations` at most this often, 5 to 86400 |
| `SYNC_MAX_PAGES` | `5` | Pages of 100 messages one read may fetch, 1 to 100 |
| `MAX_REPLY_CHARS` | `1000` | The longest free text reply, 1 to 4000. It is this app's limit, not Sent's |
| `PORT` | `3000` | HTTP port, 1 to 65535 |
| `TRUST_PROXY` | empty | Number of reverse proxies in front of the app, a positive whole number. The client address is the entry that many places from the right of `X-Forwarded-For`. Unset, the address is unknown and only the per user name and overall sign in limits apply |
| `DATABASE_PATH` | `./data/inbox.db` | SQLite file, used when no database URL is set |
| `DATABASE_URL` | empty | Postgres connection string. When set, Postgres is used instead of SQLite. `POSTGRES_URL` is read when `DATABASE_URL` is empty. A remote database that requires TLS needs `?sslmode=require` |
| `DATABASE_POOL_MAX` | `5`, `3` on Vercel | Connections one process keeps to Postgres, 1 to 50 |

On Vercel the app refuses to start without a Postgres URL. The Sent SDK also reads `SENT_BASE_URL`, which the offline demo uses to point the app at the mock.

## HTTP API

The JSON routes answer `Cache-Control: no-store`. A `POST`, `PATCH` or `DELETE` under `/api/` must be `application/json`. When it carries an `Origin` header, that host must be the request host, otherwise the answer is 403. Request bodies are limited to 100 KB. An error has the shape `{ "error": "...", "code"?: "...", "fix"?: "..." }`. The JSON types are in [`lib/client/types.ts`](lib/client/types.ts), and the route table with each route's access level is in [`src/api.ts`](src/api.ts).

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/healthz` | none | Liveness check. It does not read the database or call Sent |
| `POST` | `/webhooks/sent` | signature | Sent's `message.*` and `contact.*` events. 200 for any signed event it applied, already had or ignores, 400 without signature headers, 401 for a bad signature or a timestamp outside five minutes, 503 without a configured secret, 500 only when the event could not be stored |
| `GET` | `/api/config` | none | Public settings: the name, the sandbox flag, the webhook address, the sync interval and the reply limit |
| `GET` | `/api/session` | none | Says whether the caller is signed in, and as whom |
| `POST` | `/api/session/login` | none | Signs in with `{ "username": "...", "password": "..." }` and sets `inbox_session`. Locked after 5 failures in 5 minutes for a user name, 10 for an address |
| `POST` | `/api/session/logout` | none | Clears the cookie |
| `POST` | `/api/session/password` | staff | Changes the signed in person's password, which ends their other sessions |
| `GET` | `/api/threads` | staff | The thread list with counts. `filter` is `open`, `mine`, `unassigned`, `unread`, `blocked`, `done` or `all`, `q` searches names, numbers and text, `channel` and `cursor` narrow and page it. It starts a read of Sent when the data is older than the interval |
| `GET` | `/api/threads/:id` | staff | One thread with its messages (the newest 200, `before` pages older ones), notes, the reply gate of each channel and the conversation id |
| `PATCH` | `/api/threads/:id` | staff | Sets or clears the label |
| `POST` | `/api/threads/:id/read`, `/unread` | staff | Read state |
| `POST` | `/api/threads/:id/assign` | staff | Take, release or hand over with `{ "assignTo": id or null, "expectedAssignee"?: id or null }`. 409 `assignee_changed`, 403 `not_allowed` |
| `POST` | `/api/threads/:id/status` | staff | `open` or `done` |
| `POST` | `/api/threads/:id/dismiss-blocked` | staff | Mark handled: hides the current blocked indicator |
| `POST` | `/api/threads/:id/refresh` | staff | Reads the contact's conversation and opt out from Sent |
| `POST` | `/api/threads/:id/reply` | staff | Free text with `{ text, channel, requestId, takeOver? }`. 409 `template_required`, `assigned_to_other` or `opted_out`, 502 when Sent refuses |
| `POST` | `/api/threads/:id/reply-template` | staff | An approved template with `{ templateId, parameters, channel, requestId, takeOver? }` |
| `POST`, `DELETE` | `/api/threads/:id/notes`, `/notes/:noteId` | staff | Internal notes. A note is deleted by its author or an admin |
| `GET` | `/api/templates` | staff | Approved templates, cached for 5 minutes |
| `POST` | `/api/sync` | staff | Reads `GET /v3/conversations` now |
| `GET` | `/api/team` | staff | The people |
| `POST`, `PATCH` | `/api/team`, `/api/team/:id` | admin | Adds a person, changes a name, role, password or active state. The last active admin cannot be removed |
| `GET`, `POST` | `/api/setup`, `/api/setup/refresh` | admin | The setup checks. The webhook is read from Sent and cached for 60 seconds |

## Project layout

```text
shared-team-inbox/
├── .github/                    CI, CodeQL, dependency review and Dependabot settings
├── app/
│   ├── inbox/                  The list and thread pages
│   ├── team/, setup/, sign-in/ People, setup checks and sign in
│   ├── api/[...path]/route.ts  Every /api route, handled by src/api.ts
│   ├── webhooks/sent/route.ts  The webhook endpoint
│   ├── healthz/route.ts        Liveness check
│   └── error.tsx, not-found.tsx, layout.tsx, page.tsx, globals.css
├── components/                 React components for the pages
├── docs/                       Guides, diagrams and the screenshots
├── lib/client/                 Browser helpers: types, fetch, formatters, form checks
├── public/                     The Inter font and its license
├── scripts/                    Demo runner, mock Sent and its data, init, webhook setup, simulator, live checklist, prose check
├── src/
│   ├── sent.ts, errors.ts                  The only code that calls the Sent SDK, and readable messages for its errors
│   ├── webhook.ts, ingest.ts, sync.ts      Signed events and reads of GET /v3/conversations into the store
│   ├── windows.ts, inbox.ts, views.ts      The reply rules, the actions of a teammate, and what the browser gets
│   ├── api.ts, http.ts, rate-limiter.ts    The route table, CSRF checks and body limits, sign in limiter
│   ├── users.ts, sessions.ts, passwords.ts People, signed cookies, scrypt
│   ├── signature.ts, conversation-id.ts    Signature verification, and the id Sent derives for a conversation
│   ├── account.ts, setup.ts                Which account events belong to, and the setup checks
│   ├── bootstrap.ts, config.ts, runtime.ts, next-handler.ts, next-auth.ts   Startup, validated environment, one runtime per process
│   └── store.ts, sql-store.ts, sqlite-store.ts, postgres-store.ts   Storage interface, the SQL shared by both stores, the two connections
├── tests/                      The test suite, the fake Sent client and the full stack helper
├── e2e/                        The Playwright browser suite, its helpers and the config that starts the demo
├── .env.example                Every setting with its default and a comment
├── AGENTS.md, CONTRIBUTING.md, SECURITY.md, LICENSE
├── Dockerfile, docker-entrypoint.sh
├── render.yaml                 Render Blueprint: a Docker web service and a Postgres database
├── vercel.json, .vercelignore  The Vercel region, and what an upload leaves out
├── instrumentation.ts          Starts the runtime and prints the startup notices
└── package.json, biome.json, next.config.ts, tsconfig.json
```

## Testing

```bash
npm test
```

`npm test` runs `tsx --test --test-concurrency=1 tests/*.test.ts` against in-memory SQLite. It uses a fake Sent client, a stub of the Sent SDK that records every parameter, and the offline mock over real HTTP, so it never calls the Sent API. On 2026-12-21 `npm run check` reported 493 tests: 490 passed, 0 failed and 3 skipped on SQLite (the three Postgres only tests), and `npm run build` passed. CI runs the same suite on Postgres 17, where all 493 run. On 2026-12-18 all 475 tests of that day passed on Postgres 17 on a local throwaway cluster.

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/inbox_test npm test
```

With `TEST_DATABASE_URL` set, each test app gets a schema of its own in that database, and the two instance races in `tests/postgres.test.ts` run as well. `npm run check` adds the typecheck for the app, the scripts and the tests, Biome, the prose check and `npm audit`. CI runs the suite on SQLite and on Postgres, builds the app and runs the browser suite in two jobs.

### Browser tests

```bash
npx playwright install chromium
npm run e2e
```

`npm run e2e` builds the app, starts `npm run demo:production` on ports 3711 and 4711 with a clean temporary database, and drives it through real browsers with Playwright (`e2e/`). Nothing is sent and no secret is used. The browser tests run on Chrome (Chromium) only, by the owner's decision; Firefox and Safari are not tested. A desktop project runs every test and a phone project runs Chromium at 390 by 844 with touch. A second group starts after them or in its own job: tests that change what every other test sees (faults at Sent, the setup checks in each state, 500 threads) and tests that start an app of their own (no webhook secret, a key Sent does not know, no Sent, a session that expired).

The suite signs in, replies with Ctrl+Enter, sends templates, shows blocked sends with their reasons, takes and releases threads (two browsers racing for one), writes notes as two people, follows unread and read, marks done and reopens, shows the same webhook twice once and a status that arrives late, injects faults at Sent (429, 503, a slow answer, a rejected key) and checks that nothing is lost or sent twice, runs the people page (add, role, deactivate, reset, own password), asks every route of the API as nobody and as an agent, sends writes from another origin, puts markup in every text, runs axe on every page in light and dark, tabs through the page, and measures what an open inbox costs with 500 threads. On 2026-12-21 the browser suite on CI (run 50739015736) ran 189 tests in two jobs and all passed, with no retries and no skipped test. `e2e (browsers)`, 3.0 minutes: 150 in the desktop project and 5 in the phone project, plus 4 sign in steps that make the sessions. `e2e (exclusive)`, 2.7 minutes: faults at Sent 9, the setup checks 7, 500 threads 5 and the variant apps 5, plus the same 4 sign in steps. `npm run e2e:headed` plays Chromium slowly in a window, and `npm run e2e:report` opens the report. [AGENTS.md](AGENTS.md) says how to add a test, and the [manual test plan](docs/manual-test-plan.md) says what stays for a person.

The tests cover the signature check including a published Standard Webhooks vector, the replay window, deduplication on `webhook-id` with the claim released when a write fails, out of order status events, events of another account, the 24 hour window to the minute, the 7 day rule, opt out and its newest signal rule, take and release races, a request id that sends once, template variable checks, text from contacts stored and rendered as text (including a render test with hostile markup), an anonymous request to every route of the route table, CSRF, the sign in limits, sessions that end when a person is switched off or changes their password, the full stack over real HTTP against the mock, and the offline demo.

## Security

Details are in [docs/security.md](docs/security.md). [SECURITY.md](SECURITY.md) says how to report a problem.

- Webhooks are verified over the raw bytes with a constant time comparison and a five minute replay window, and each event id is applied once.
- Every route has an access level in one table, checked before any handler runs, and a test sends an anonymous request to each route.
- Passwords are hashed with scrypt. Sessions are HMAC signed cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on https, 12 hours) that end when the person is switched off or changes their password. Sign in is limited per user name, per address and overall, and counted before the password is checked.
- Writes under `/api/` need `application/json` and a matching `Origin` when one is sent.
- Text from contacts is stored as typed and shown as text. Control characters, zero width characters and bidirectional overrides are removed.
- Not covered: two factor sign in, a Content Security Policy, an audit trail, per instance rate limits, and revoking a stolen cookie before it expires.

## FAQ

**Can I build a shared inbox for SMS and WhatsApp with Sent?**

Yes. Read `GET /v3/conversations` for history, subscribe a webhook to `message` and `contact` events for new messages and outcomes, and send replies with `POST /v3/messages`. This repository does all three. See [How do I browse Sent conversations in an inbox?](docs/how-do-i-browse-sent-conversations-in-an-inbox.md).

**Does `GET /v3/conversations` return conversations?**

No. On 2026-12-18 it returned a flat list of messages, newest first, up to 100 per page. A conversation id is derived from the account's customer id and the contact id, and the endpoint `GET /v3/conversations/{id}` returns one contact's messages. The app groups messages into threads by phone number and computes the id.

**Why can I not send free text on WhatsApp?**

WhatsApp only allows free text within 24 hours of the contact's last WhatsApp message. A template does not open the window, only a new message from the contact does. The thread shows the countdown, and the form switches to templates when it is closed. See [How does the WhatsApp 24 hour window work in a shared inbox?](docs/whatsapp-24-hour-window.md).

**What do SMS and RCS need?**

By Sent's own rule, free text is allowed once the contact has replied on any channel, or within 7 days of an approved template. Without either, Sent records the send as blocked with `CONVERSATION_TEMPLATE_REQUIRED`. A STOP does not count as a reply.

**Why did my message not go out?**

Sent accepts the request with `202` and decides later. The outcome arrives as `message.blocked`, `message.failed` or `message.filtered` with a `reason_code` and a `reason`, and the thread shows them. See [How do I show why a message was blocked?](docs/how-do-i-show-why-a-message-was-blocked.md).

**Can two people reply to the same customer?**

One person holds a thread. Replying to a thread someone else holds asks for a take over first, and two people taking a free thread at once get one winner.

**How do I test without a Sent account?**

`npm run demo`. For a real account, `SENT_SANDBOX=true` has Sent validate each send and deliver nothing.

**Does it include AI replies, routing rules or reports?**

No. It is a human inbox. [two-way-support-bot](https://github.com/sentdm-examples/two-way-support-bot) shows a keyword bot with a handover to a person.

More answers are in the [FAQ](docs/faq.md): SQLite or Postgres, opt out, one account or a sender profile, Twilio Flex and hosted helpdesks.

## Limitations

- Only reads were observed against real Sent, on 2026-12-18 with a demo account. No real message was sent and no real webhook arrived, so the send path, Sent's real signature and event ids, and the window against Meta's real window are verified against the docs and the mock only.
- One Sent account, or one sender profile with `SENT_PROFILE_ID`. No tenants.
- A thread starts when a contact writes or a message to them exists at Sent. There is no form to start a conversation with a new number.
- Inbound media is flagged, not shown. No attachments can be sent.
- Read state is shared, not per person. The browser polls every few seconds, there is no push.
- Only Sent's default keywords are known to the opt out and window rules. A custom keyword shows up after a contact event or Refresh this thread.
- A message Sent reroutes after a carrier failure keeps its FAILED status here, as the status rule in Sent's docs says.
- A read of `GET /v3/conversations` fetches at most `SYNC_MAX_PAGES` pages of 100 messages, and statuses of older messages are not refreshed.
- With SQLite, run one instance.

The full list is in [limitations](docs/limitations.md).

## Related examples

- [two-way-support-bot](https://github.com/sentdm-examples/two-way-support-bot): two way messaging with a keyword bot and a human handoff.
- [webhook-receivers](https://github.com/sentdm-examples/webhook-receivers): signed webhook receivers in Express, FastAPI and Gin.
- [multi-tenant-messaging-starter](https://github.com/sentdm-examples/multi-tenant-messaging-starter): one Sent sender profile per customer for texts.
- [multi-tenant-voice-starter](https://github.com/sentdm-examples/multi-tenant-voice-starter): the same tenant model for voice, and the source of this repository's deploy files and test conventions.
- [ai-voice-receptionist](https://github.com/sentdm-examples/ai-voice-receptionist): a voice agent that answers a number.
- [mid-call-messaging](https://github.com/sentdm-examples/mid-call-messaging): send a text during a call.
- [missed-call-text-back](https://github.com/sentdm-examples/missed-call-text-back): a missed call webhook that sends a text.

## License

[MIT](LICENSE), copyright Sent.
