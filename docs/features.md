# Features

Every feature of the inbox and how it behaves. The code that does each is named, so you can check it.

## Threads

- One thread per phone number, across SMS, MMS, WhatsApp and RCS. The list shows the name you gave the thread (or the number), the channels used as badges, the last message, the time, who holds it, an unread count, and a blocked or opted out badge.
- The filters are Open, Mine, Unassigned, Unread, Blocked, Done and All, each with a count. Search matches the number, the label and the text of messages. A channel filter narrows the list to threads that used SMS, MMS, WhatsApp or RCS.
- A label is a free text name of up to 80 characters that you set by hand. Sent's contact name is not read, so the label is how a team recognises a number.
- Mark done moves a thread out of Open, and Reopen brings it back. A new inbound message on a done thread reopens it too.
- The list is read in pages of 40 (up to 100 on request). The thread view shows the newest 200 messages and loads older ones on request.

## Reading what Sent holds

- The first load, the Refresh from Sent button and a lazy refresh at most every `SYNC_INTERVAL_SECONDS` read `GET /v3/conversations`. See [How do I browse Sent conversations in an inbox?](how-do-i-browse-sent-conversations-in-an-inbox.md).
- The thread's own Refresh reads `GET /v3/conversations/{id}` for that contact and the contact's `opt_out` flag from `GET /v3/contacts/{id}`. It needs the contact id, which arrives with the first read of the list.
- Inbound media is flagged ("Media attached" on the message, and "No text in this message" in the list when there is no text), not downloaded or shown. Buttons, headers and footers of template messages are shown.

## Receiving

`POST /webhooks/sent` applies `message.received`, the outbound status events (`message.queued`, `routed`, `sent`, `delivered`, `read`, `failed`, `scheduled`, `cancelled`, `filtered`, `blocked`) and `contact.opt_out` and `contact.opt_in`. Other events, such as template or voice events, are acknowledged and ignored. The setup page shows the webhooks registered at Sent (a read of `GET /v3/webhooks`), whether one points at this app, and the events that belonged to another account.

## Replying

- Free text on a channel of the thread: SMS, WhatsApp, RCS, or Auto, where Sent picks the channel. The default is the channel of the contact's last inbound message. A reply is 1 to `MAX_REPLY_CHARS` characters (1000 by default).
- A template reply: the person picks an approved template from `GET /v3/templates`, fills one line for each variable and sends. A template can be sent on any channel it is approved for. See [How do I reply when a WhatsApp window is closed?](how-do-i-reply-when-a-whatsapp-window-is-closed.md).
- The composer asks the gate what to offer. When free text is not allowed it shows the template form and says why. When the contact opted out it offers nothing. The server checks the same gate and answers 409 `template_required` or `opted_out`.
- A repeated request id never sends twice. The app answers a second request with the same id with the first message.
- Each message shows its status (Queued, Sent, Delivered, Read, Failed, Blocked, Filtered) and, for a refused message, Sent's code and reason text.
- In sandbox mode (`SENT_SANDBOX=true`) Sent validates the send and delivers nothing. The message appears with the status Simulated, and no webhook follows.

## The two indicators

- The WhatsApp window indicator says whether the contact's last WhatsApp message is less than 24 hours old, with a countdown while it is open. [The 24 hour window](whatsapp-24-hour-window.md) says how it is computed.
- The blocked indicator shows the latest outbound message when Sent blocked, failed or filtered it, with Sent's reason and this app's advice. Mark handled hides it for that message. See [How do I show why a message was blocked?](how-do-i-show-why-a-message-was-blocked.md).

## Team

- Accounts have a user name, a display name, a password of 10 to 200 characters and a role: admin or agent. The first admin is created from `ADMIN_USERNAME` and `ADMIN_PASSWORD` when no user exists. Admins add and edit people on the Team page, deactivate them and reset passwords. The last active admin cannot be demoted or deactivated.
- Take, Release and Assign to set the one person who holds a thread. An agent can take a free thread and release or hand over one they hold. An admin can do any of it. Two people pressing Take at once: one wins and the other gets a message to open the thread again.
- A reply to a thread someone else holds asks "take it over?" first. Replying also claims a free thread.
- Internal notes are visible to the team and never sent. Their author or an admin can delete them.
- Read state is shared: one person reading a thread marks it read for everybody.

## Setup page

Admins see what is configured and what Sent can see: the API key, the account the events must belong to, the signing secret, the public address and the webhook address to register, the webhooks Sent lists and whether the last read of Sent worked. It reads Sent again on demand.

## Offline demo

`npm run demo` starts the mock Sent and the app together with fictional data, and `npm run simulate` posts signed webhooks to a running app: an inbound message (optionally twice, as a retry), a status event, a STOP and a START.

### Where the mock differs from real Sent

`scripts/mock-sent.ts` serves the response shapes that were read from a real account on 2026-12-18, enforces the conversation rules in Sent's two way guide on free-form sends, and posts signed webhooks. That is all it knows. The differences:

- It posts every webhook once and never retries. Real Sent retries a failed delivery 5 times over about 2.6 hours, so the retry and dedupe paths are exercised only by `--duplicate` and the tests.
- A send moves from QUEUED to SENT to DELIVERED after a fixed delay. Real delivery time depends on the carrier.
- It does not model Meta's rate limits, quality ratings, template categories or pricing. Prices are not set.
- It enforces the documented rules (opt out, the 24 hour WhatsApp window, ever replied or a template within 7 days) and nothing else. Real Sent has more reasons to block or fail a send, for example balance, onboarding limits and an unapproved template.
- A send to a number it has never seen creates the contact. Real Sent has its own rules for unknown numbers, which this app does not try to use (see [Limitations](limitations.md)).
- Contact, template and seed message ids, and the conversation id, are derived deterministically from the seed data. The ids of messages created by a send are random, and real ids are assigned by Sent.
- Its state lives in memory and ends with the process.

A passing run against the mock says the app follows the documented rules. It does not say how real Sent behaves. [Limitations](limitations.md) lists what was observed against real Sent and what was not.
