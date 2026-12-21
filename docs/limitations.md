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

## What was observed live with a real handset

On 2026-12-21 a guided Playwright run (a Chrome window, the app on a local machine behind a tunnel, the Sent test account, `SENT_SANDBOX=false`, and a local guard that allowed sends to exactly one handset, a real Indian mobile handset) exercised the app against real Sent. 31 checks passed, 0 failed and 2 could not be verified.

| Step | What was seen |
| --- | --- |
| Registering the webhook | `npm run setup:webhook` created one webhook for the address of the run. The app answered `/healthz` through the tunnel, and the setup page showed "Webhook at Sent: Active, subscribed to message and contact events". |
| An SMS from the handset to the account's US 10DLC number | It appeared in the inbox without pressing Refresh, through a real signed `message.received` webhook: the signature was valid and the app answered 200. The thread was unread, and `GET /v3/conversations` held the same message. |
| A reply typed in the inbox | It went out. The status webhooks arrived in the order `message.queued`, `message.routed`, `message.sent`, `message.delivered`, and the thread moved SENT then DELIVERED. The person confirmed it arrived on the handset from the same number. |
| STOP from the handset | Sent delivered `message.received` and `contact.opt_out`, the only opt out event name the app reads. The opted out banner showed and the composer was off. Sent's own text, "You have been unsubscribed and will no longer receive messages", reached the handset. |
| START from the handset | `contact.opt_in` arrived, the banner went away and the composer came back. Sent's re-subscribe text reached the handset. The contact was opted in at the end. |
| The approved template `support_follow_up` from the inbox | It went SENT then DELIVERED, and the person confirmed it arrived, by SMS. |
| Cost | About 0.063 USD per SMS segment in each direction through Sent for an Indian handset. The 7 messages of the run (3 inbound, 4 outbound) cost 0.441 USD. Inbound texts are billed too. |

This closes a real send, a real webhook delivery with its signature, real delivery receipts, STOP and START on a carrier path, and a staff reply arriving on a handset, for SMS and one handset.

## What was observed on 2026-12-21 against real Sent in the sandbox, profile, polling and checklist runs

The sandbox, sender profile and polling runs used the production build of the app on a local machine, the Sent test account (217 messages of 27 contacts, which is a small account) and `SENT_SANDBOX=true`. Every request of the app went through a local counting proxy that refused anything except GET and a sandbox send to the one allowed handset. No webhook was registered or changed, and no text was sent or received in those runs. The second `npm run live:checklist` row is a different run: sandbox off, with its own webhook and one handset.

| Item | What was seen |
| --- | --- |
| Sandbox mode | A reply typed in the inbox for the handset's thread went to `POST /v3/messages` with `sandbox` true and channel `sms`. Sent answered 202 with status `QUEUED` and a message id, and the app showed the message as SIMULATED. `GET /v3/conversations` held 217 messages before and 217 after, with the same newest time, so nothing was created. A direct sandbox request on `sms` and one on `rcs` also answered 202, and the count stayed at 217. |
| Sender profile | With `SENT_PROFILE_ID` set to the account's Default Profile (status approved), every request carried `x-profile-id` and every one answered 200: `GET /v3/conversations` (0 threads in the inbox, and 0 messages when read directly as that profile, against 217 for the organization) and `GET /v3/templates` (3 templates). A send as a profile was not tried. |
| Polling cost, one tab open for 3.00 minutes | 3 requests to Sent, so 1 a minute: one `GET /v3/conversations` of the first page (about 80 KB), answered in a median of 577 ms (p95 586 ms). The app reads Sent at most once every `SYNC_INTERVAL_SECONDS` (60), and a poll with nothing new stops at the first page. At that rate one visible tab costs 1,440 requests and about 115 MB a day from Sent. The browser made 19.3 requests a minute to the app. |
| Polling cost, same tab hidden for 3.00 minutes | 0 requests to Sent and 0 from the browser. The tab was hidden by overriding `document.visibilityState` in headless Chromium, not by a real background tab. |
| Cost at scale | The account is small. The first load read 3 pages of 100 messages in 3 requests, 466 to 610 ms each. The 524 thread measurement of `e2e/tests/many.exclusive.spec.ts` ran against the offline mock. A 5,000 thread inbox was not measured on either. |
| `npm run live:checklist`, first run | Run without a webhook against this app and the handset's thread, it caused 1 `GET /v3/conversations` and 1 `GET /v3/me`. Result: 4 of 11 passed, 4 failed, 3 skipped, exit code 1. The failures described that setup and not the app: no webhook was registered, the reply was SIMULATED because sandbox was on, and no note was added. |
| `npm run live:checklist`, live run | The same day, the app at head 591bdb2 behind a tunnel, the real Sent test account, sandbox off, its own webhook registered with `npm run setup:webhook`, one handset, and a guard that allowed one recipient. Exit code 0, 8 of 11 passed, 0 failed, 3 skipped. Passed: the setup page shows every item done (6 of 6), an inbound SMS arrived through a signed webhook, the conversation read from Sent matches, a free text reply was sent and reached DELIVERED, STOP shows opted out and START clears it (the checklist cannot see the state between them), an internal note exists and was not sent, and take and release changed the assignee. Skipped, with the script's own reasons: the WhatsApp window indicator and the WhatsApp template reply on a closed window (this thread has no inbound WhatsApp message), and a blocked or failed send (no `--blocked-phone` was given, and no second number may be texted). An earlier attempt the same day failed only because the handset text did not arrive within the wait (0 webhook events), which says nothing about the app. The output is kept by the maintainer outside this repository. |
| RCS | `GET /v3/me` says RCS is not configured on this account. A sandbox send on `rcs` is accepted, but that only validates the request. Sent's API has an endpoint to add an RCS agent, and it asks for an order form that goes through carrier review. |
| WhatsApp outbound | On 2026-12-21 the approved template `support_follow_up` was sent over WhatsApp to the owner's handset through the real Sent test account, with a guard that allowed one recipient. Sent returned DELIVERED on the channel whatsapp, with the events QUEUED, PROCESSED, ROUTED, SENT and DELIVERED. So a WhatsApp outbound send works. |
| WhatsApp inbound | Not recorded at Sent. The owner replied in that chat (reported by the owner). About four minutes later `GET /v3/conversations` still listed no inbound WhatsApp message, after two earlier attempts to text the number on WhatsApp. The reason is unknown. Inference, not confirmed: the WhatsApp sender's business name on the account is "Sent", so it may be a shared Sent sender whose inbound is not routed to this account. To be confirmed with Sent. |
| Docker on amd64 | The `docker (amd64)` job of CI builds the image on an `ubuntu-latest` runner, starts a container, waits for it to be healthy, checks that `uname -m` inside it says `x86_64`, that `/healthz` answers and that `/sign-in` answers 200, then stops it. It is green in run 50761770650 on head 2af3a4e. |

## What was not observed

- A closed WhatsApp 24 hour window and the template only reply on real Sent, in a run with a log. It needs an inbound WhatsApp message, and Sent has not recorded one for this account (see the WhatsApp inbound row above). Against the offline mock these are exercised by `e2e/tests/reply.spec.ts` ("a closed WhatsApp window asks for a template, which is filled in and sent" and "free text on a window that is closed is refused by the server, and the form switches to a template") and `e2e/tests/seeded.spec.ts` ("Priya Raman: the window is closed, only a template is offered, and the failed send says why"). The maintainer reports having tested it by hand.
- A real blocked send, in a run with a log. `CONVERSATION_TEMPLATE_REQUIRED` stays a finding of the mock and the documentation. The reason texts in [the blocked page](how-do-i-show-why-a-message-was-blocked.md) are from history that already existed at Sent. Against the mock, `e2e/tests/blocked.spec.ts` covers the reason, the Blocked filter and Mark handled for `CONVERSATION_TEMPLATE_REQUIRED`, `WHATSAPP_TEMPLATE_REQUIRED` and `BUSINESS_004`, and a send that Sent refuses outright.
- A real template variable validation error.
- A send as a sender profile, and a polling measurement on an account larger than 27 contacts.
- The three steps the live checklist run skipped: the WhatsApp window indicator, the WhatsApp template reply on a closed window and a blocked send. The two WhatsApp steps cannot run live until Sent records inbound WhatsApp for this account. To close that, ask Sent to confirm WhatsApp inbound for the sender, or use an own WhatsApp Business sender. The blocked send needs a second number the owner owns, because the guard allows one recipient. The maintainer reports having tested the WhatsApp window and a blocked send by hand (see the README), so they are covered by that hand test and by the offline Playwright tests named above, and skipped by the script.
- Retries of a webhook by Sent, and the account being turned off after an hour of failures.
- A deploy of this repository to Render or Vercel in a run with a log.
- RCS delivery and MMS. The account has no RCS agent, and its 217 messages are SMS and WhatsApp. To close it, register an RCS agent with Sent (carrier review) and run the steps of [try-it-live](try-it-live.md) with an RCS capable handset. The app handles RCS only as documented and as tested offline (`e2e/tests/reply.spec.ts`, "an RCS thread is answered on RCS").
- Browser tests run on Chrome (Chromium) only, by the owner's decision. Firefox and Safari are not tested in the automated suite. A screen reader and Safari on an iPhone were not part of any recorded run.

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
