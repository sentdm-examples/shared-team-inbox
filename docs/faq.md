# FAQ

Questions in the words developers type. [Limitations](limitations.md) lists what the app leaves out and what was not observed against real Sent.

## Building the inbox

**Can I build a shared inbox for SMS and WhatsApp with Sent?**

Yes, and RCS too. This repository is one: a Next.js and TypeScript app where a team reads and replies to messages on one thread per phone number. It reads `GET /v3/conversations`, receives `message.received` and the status events by webhook, and sends replies with `POST /v3/messages`. On 2026-12-21 it sent and received real SMS and sent a WhatsApp template against a Sent test account with one handset, and it has not been run with a real RCS agent ([going live](going-live.md#what-was-checked)).

**How do threads work across channels?**

One thread per E.164 phone number. An SMS, a WhatsApp message and an RCS message with the same number are in the same thread, with a badge per channel. That is how the person on the other end sees it. When Sent has given the app a `contact_id` and `customer_id`, the thread also knows its Sent conversation id. See [Architecture](architecture.md#one-account-one-thread-per-phone-number).

**How do I get conversations? `GET /v3/conversations` returns messages, not conversations.**

Correct: it returns a flat list of messages, newest first, with a page size of at most 100. You group them yourself by phone number or `contact_id`. To read one contact's history, compute the conversation id (a version 5 UUID of `customer_id:contact_id`) and call `GET /v3/conversations/{id}`. [How do I browse Sent conversations in an inbox?](how-do-i-browse-sent-conversations-in-an-inbox.md) has the fields, the namespace and a short example. `src/sync.ts` is the code.

**How do I receive replies? Is it `message.received`?**

Yes. Register a webhook for message events. Sent posts `message.received` with `message_id`, `inbound_number` (the contact), `outbound_number` (your number), `text`, `channel` and `received_at`. The status of your own sends comes as `message.queued`, `sent`, `delivered`, `read`, `failed`, `blocked` and `filtered`, where `outbound_number` is the recipient. `src/ingest.ts` reads them and `src/webhook.ts` verifies and applies them.

**Why did my reply not send? What is `message.blocked`?**

`POST /v3/messages` answers `202` even when the send will be refused. The refusal arrives later as `message.blocked`, `message.failed` or `message.filtered`, with a `reason_code` and a `reason`. In this inbox it appears as a red banner on the thread with Sent's reason and a line of advice. [How do I show why a message was blocked?](how-do-i-show-why-a-message-was-blocked.md) lists the codes it explains.

**Can two people reply at once?**

Not by accident. A thread has one holder. Taking a thread is a compare and set, so if two people press Take together, one wins and the other is told to reopen it. A reply to a thread someone else holds asks for an explicit take over first. Each reply carries a request id, so a double click does not send twice.

**How do I test it without a Sent account?**

Run `npm run demo`. It starts `scripts/mock-sent.ts`, a stand in for Sent that serves the response shapes read from a real account, enforces the documented conversation rules and posts signed webhooks, and the app with fictional data for Maple Street Dental. Nothing is sent. [Features](features.md#where-the-mock-differs-from-real-sent) says where the mock differs from Sent. `npm run simulate` posts an inbound message, a status or a STOP to a running app.

**SQLite or Postgres?**

Both, through one `Store` interface over `src/sql-store.ts`. SQLite (the default, in `data/inbox.db`) suits one instance on a machine with a disk. Postgres is required on Vercel, and suits any host where the disk does not last. Set `DATABASE_URL` to choose it.

**Does it include AI replies?**

No. People write the replies. There is no bot, no suggested reply and no model call. For an assistant that answers texts and hands over to a person, see the sibling example `ai-support-agent`.

**Is it multi tenant?**

No. One deployment serves one Sent account: the organization of the API key, or one sender profile when `SENT_PROFILE_ID` is set. Events for another account are stored aside and never applied. For one deployment per customer on one Sent organization, see the sibling example `multi-tenant-voice-starter`, which is about voice.

**Why do my WhatsApp replies not show up in the inbox?**

The number that receives them probably belongs to a child sender profile. Sent records an inbound message inside the profile that owns the number, so a read at organization level does not list it, and an organization webhook gets the event only when it is inheritable. Set `SENT_PROFILE_ID` and register the webhook with `--inheritable`. [The full answer](why-do-my-whatsapp-replies-not-show-up-in-the-inbox.md) has the steps and what the setup page shows.

**How many contacts can it hold?**

I have no measured limit. Threads and messages are rows in SQLite or Postgres, indexed for the list and the thread view, and the list is paged (40 at a time). The thread list and the filter counts are queries over the threads table. The demo has 15 contacts. I did not test it with thousands of threads, so I give no number. What bounds a read of Sent is `SYNC_MAX_PAGES` (5 pages of 100 messages by default).

## WhatsApp, windows and opt out

**What is the WhatsApp 24 hour window?**

Free text on WhatsApp is allowed only within 24 hours of the contact's last WhatsApp message. Outside it, only an approved template can be sent. The thread shows whether the window is open and when it closes. [How does the WhatsApp 24 hour window work in a shared inbox?](whatsapp-24-hour-window.md) has Sent's rule, Meta's rule and how the indicator is computed.

**How do I reopen the window? Does a template open it?**

No, a template does not open it. Only a new inbound WhatsApp message from the contact does. A template is how you reach the contact while it is closed, in the hope that they answer. [How do I reply when a WhatsApp window is closed?](how-do-i-reply-when-a-whatsapp-window-is-closed.md) walks the template path: list approved templates, fill the variables, send.

**What happens on STOP?**

Sent processes the opt out and, from then on, does not deliver messages to that contact on any channel. This inbox learns of it from the `contact.opt_out` event, or from a `message.filtered` with `BUSINESS_004`, or from a thread Refresh that reads the contact's `opt_out`. The thread then shows an opted out banner and offers no reply on any channel. A STOP message itself is not treated as a reply by the window rule. START lifts it, once Sent sends the event. Custom opt-out keywords set in your Sent dashboard are not known to the window rule here.

**Why can I send free text on SMS but not on WhatsApp to the same person?**

They follow different rules. SMS, RCS and auto-detect follow Sent's rule: free text is allowed once the contact has ever replied, or for 7 days after an approved template. WhatsApp follows Meta's 24 hour window. A person who texted you last month can be answered on SMS today, and not on WhatsApp.

## Alternatives

**Is there an open source shared inbox for SMS and WhatsApp?**

Yes, this one is: a Next.js and TypeScript example on the Sent API where teammates share threads, take and release them, leave internal notes and see the WhatsApp 24 hour window as a countdown. Others exist. [Should I build a shared inbox on Sent or use a hosted helpdesk?](shared-inbox-or-hosted-helpdesk.md) lists what I read about wacrm, Kapso's inbox, `zavudev/zavu-inbox` and Chatwoot.

**Can several people answer customers from one number?**

Yes, one at a time per thread. [How do I stop two teammates answering the same customer?](how-do-i-stop-two-teammates-answering-the-same-customer.md) explains the holder rule.

**Is this an alternative to Twilio Flex?**

It covers one small part of what Flex is: a team replying to SMS, WhatsApp and RCS threads. It has no routing, queues, voice or reports. [The comparison](shared-inbox-or-hosted-helpdesk.md) says what each documents and when a hosted tool is the better choice.

**Should I use Twilio Flex or a hosted helpdesk instead?**

It depends on what you need. If you need routing, reporting, SLAs, macros or other channels, a hosted tool does more than this example. If you use Sent and want a small, readable inbox you can change, this is a place to start. [Should I build a shared inbox on Sent or use a hosted helpdesk?](shared-inbox-or-hosted-helpdesk.md) compares Twilio Flex, Front, respond.io, wacrm and Kapso's inbox using only what I read on 2026-12-18.

## Setup and security

**Do I need a public URL?**

For webhooks, yes. Sent posts to a public address, so a laptop needs a tunnel. Without the webhook the inbox still fills from reads of `GET /v3/conversations`, at most once per `SYNC_INTERVAL_SECONDS` while someone has the list open, which is slower and shows status changes late.

**Why register the webhook after the first deploy?**

Sent shows the signing secret once, when the webhook is created, and the webhook needs the address of the running app. Deploy, register, put the secret in the environment, redeploy. [Going live](going-live.md#3-register-the-webhook-second) has the commands.

**Is the Sent API key exposed to the browser?**

No. It stays on the server, in `src/sent.ts`. [Security](security.md) lists what the app protects and what it does not.

**Can everyone who signs in see every thread?**

Yes. There are two roles, admin and agent, and no per thread permissions.

**Where do I report a problem?**

Privately, through the repository's Security tab, for a security problem ([SECURITY.md](../SECURITY.md)). Otherwise open an issue, without phone numbers or keys in it.
