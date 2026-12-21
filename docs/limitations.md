# Limitations

What was checked against real Sent, what was not, and what the app leaves out. Read this before you rely on the inbox for real customers.

## What was observed against real Sent

On 2026-12-18 I ran read only requests against a Sent demo account with an organization key. Nothing was written at Sent and no message was sent.

| Request | What was seen |
| --- | --- |
| `GET /v3/me` | The account object: its id, name, and the configured channels. The app uses the id to attribute webhook events. |
| `GET /v3/conversations` | A flat list of messages, newest first, not conversations: 197 messages from 27 contacts in 2 pages of up to 100, with the message fields listed in [How do I browse Sent conversations in an inbox?](how-do-i-browse-sent-conversations-in-an-inbox.md). Channels seen: `sms`, `whatsapp` and `auto`. |
| `GET /v3/conversations/{id}` | The id derived as documented (version 5 UUID of customer id and contact id) returned the same 5 messages that one contact had in the flat list. |
| `GET /v3/contacts/{id}` | `opt_out`, `available_channels`, `default_channel`, `region_code` and the number formats. |
| `GET /v3/templates` | 61 templates with `status`, `channels`, `variables` and a definition per channel. |
| `GET /v3/webhooks` | The webhook list, with `endpoint_url`, `is_active`, `event_types` and `consecutive_failures`. |

The response shapes in `scripts/mock-sent.ts` and the types in `src/sent.ts` come from these reads and from Sent's docs.

## What was not observed

- Sending any message through this app, in sandbox mode or live.
- Receiving a webhook from Sent, so the signature of a real delivery has not been checked. The signature code follows Sent's documented Standard Webhooks scheme and is tested against the published vector and against the mock, which signs with the same code.
- A template send, and a real template variable validation error.
- The WhatsApp window computed here against a real window.
- A real blocked send. The reason texts in [the blocked page](how-do-i-show-why-a-message-was-blocked.md) are from history that already existed at Sent.
- Retries of a webhook by Sent, and the account being turned off after an hour of failures.
- A deploy of this repository to Render or Vercel. The Docker image was not run for amd64.
- RCS and MMS at all. The account I read had neither.
- Anything with a sender profile (`SENT_PROFILE_ID`) against real Sent.
- Firefox on the maintainer's Mac: Playwright's Firefox build does not start there (`Could not find profile folder`), so the Firefox runs of the browser suite happen in CI only. Safari on an iPhone, a screen reader and a real phone were not used.

[Going live](going-live.md) lists the checks that close these gaps and the order to run them in.

## Product limits

- It cannot start a new conversation with a number Sent has no message for. A thread exists only because a message with that number was read or delivered. Sending a first message to an unknown contact would need contact creation and the consent rules, which this app does not handle.
- No media upload or display. An inbound message with media is flagged "Media attached" and its caption, if any, is shown.
- Read state is per thread, shared by the team, not per person.
- The browser polls the app every 5 to 8 seconds while the tab is visible. There is no push. A new message shows up within one poll of the webhook arriving, or within one sync interval when the webhook is not working.
- What an open tab costs, measured on 2026-12-21 against the offline demo on a developer machine (`e2e/tests/many.exclusive.spec.ts`, Chromium, the list and one thread open for 45 seconds): 21 requests a minute (the thread every 5 seconds, the list every 8) and about 125 KB a minute. One poll of the list is the first page of 40 threads: 11.6 KB with 23 threads in the inbox and 16.2 KB with 524, answered in 3 ms (the median of 10 reads; the first read took 18 ms). The cost of a poll does not grow with the number of threads, only with the 40 rows of the page, and it grows with the number of open tabs. Every poll sends the whole page. There is no ETag or 304, because a version number would have to leave out what changes with the clock (the WhatsApp countdown and the time of the last read), and about 2 KB a second per tab is small.
- Threads are listed newest first by the second of their last message, and threads of the same second by their id. A webhook gives the time of a message to the second and a read of Sent gives it exactly and replaces it, and a key with fractions moved a thread in the middle of a person paging down the list. Two threads that wrote in the same second can therefore appear in either order.
- Custom opt-out keywords set in the Sent dashboard are not known to the window rule or to the opt out the app infers from the history of messages (the last of Sent's default consent keywords, unless a newer contact event or read says otherwise). The default five are (`STOP`, `CANCEL`, `UNSUBSCRIBE`, `QUIT`, `END`).
- A message that Sent reroutes after a failure keeps the status FAILED here, because status only moves forward and FAILED is final.
- Text on a status event is cut at 3072 characters by Sent. A message first seen through a status event can have a shortened body until a read of `GET /v3/conversations` fills it in.
- One read of `GET /v3/conversations` fetches at most `SYNC_MAX_PAGES` pages of 100 messages (500 by default, at most 10,000). The status of an old message that is outside that window is not refreshed. A webhook still updates it.
- The thread's contact name at Sent is not read. A person names a thread with a label.
- One account or one sender profile per deployment. There is no view across profiles and no tenant model.
- With SQLite, run one instance. The sign in limits and the sync lock are kept per process, and a second instance would not share them. Postgres allows more than one instance, with the per process limits still counted separately.
- Staff accounts have two roles. There is no per thread permission, so every signed in person can read every thread.
- The app does not do routing rules, SLAs, reporting, macros, canned replies, bots or AI replies, voice, email or a customer profile. [Shared inbox or hosted helpdesk?](shared-inbox-or-hosted-helpdesk.md) says when a hosted tool is the better choice.

## Things that follow from Sent

- `202` from `POST /v3/messages` means accepted, not delivered. A refusal arrives as an event.
- Sent can refuse a message this app offers, and accept one it refuses to offer. The gate is advice from stored messages.
- A webhook endpoint that keeps failing is turned off by Sent after an hour. The setup page shows whether the webhook is active.
- Sent shows the signing secret of a webhook once, when it is created.
- Meta can change the WhatsApp window and Sent can change its API. Field names here come from the documentation as read on 2026-12-18.
