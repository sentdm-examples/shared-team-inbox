# Testing record

The dated record of what was run, with the counts of each run, moved out of the README so the README can stay short. [Limitations](limitations.md) lists what was not observed, and [the manual test plan](manual-test-plan.md) has the steps and the runs before the pull request.

## What was checked and what was not

This is a young example. The table says what was observed and what was not, on 2026-12-18 (read only calls) and on 2026-12-21 (a live run with one real handset, below the table).

| Area | Observed | Not observed |
| --- | --- | --- |
| Reading Sent | Read only calls with a demo account: `GET /v3/me`, `GET /v3/conversations` (197 messages of 27 contacts over 2 pages), `GET /v3/conversations/{id}` (the derived id returned exactly that contact's 5 messages), `GET /v3/contacts/{id}`, `GET /v3/templates` (61) and `GET /v3/webhooks`. The shapes in the code and the mock come from these reads | A read from a Sent account with RCS configured, or with more than 100 messages in one page of results |
| Sending | Request shapes are pinned in `tests/sent.test.ts` from Sent's SDK types and docs. Live on 2026-12-21, SMS: a free text reply and the approved template `support_follow_up` were accepted, went SENT then DELIVERED and arrived on a real Indian mobile handset from the account's number. Live on 2026-12-21, WhatsApp: the template `support_follow_up` went QUEUED, PROCESSED, ROUTED, SENT, DELIVERED on the channel whatsapp to one guarded handset, so WhatsApp outbound works. Sandbox mode against real Sent (2026-12-21): 202 `QUEUED`, shown as SIMULATED, and the message count stayed at 217 ([details](limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs)) | WhatsApp inbound (Sent did not record the owner's WhatsApp texts to the number, reason unknown, see below), an RCS send (the account has no RCS agent), the `message.blocked` that follows a blocked send in a run with a log (`CONVERSATION_TEMPLATE_REQUIRED` stays a finding of the mock and the documentation) |
| Webhooks | Signed deliveries from the offline mock, over real HTTP, through the real SDK client. Live on 2026-12-21: real signed `message.received` (signature valid, the app answered 200), `message.queued`, `message.routed`, `message.sent`, `message.delivered`, `contact.opt_out` and `contact.opt_in` from Sent | Retries by Sent of a failed delivery, the account being turned off after an hour of failures, the other events of Sent |
| 24 hour window | The rule is implemented from Sent's guide and tested at 23 h 59 min and 24 h 1 min. Against the offline mock, `e2e/tests/reply.spec.ts` and `e2e/tests/seeded.spec.ts` cover a closed window and the template reply | The window against Meta's real window. The live run of 2026-12-21 used SMS only, so a closed window and the template only reply on WhatsApp were not seen on real Sent |
| Databases | SQLite, and Postgres 17 on a local throwaway cluster | Neon, Render Postgres |
| Hosting | Docker image built and run locally ([details](../README.md#docker)), and built and run on an amd64 runner by the `docker (amd64)` CI job | A Render or Vercel deploy of this repository in a run with a log |
| Browser | The offline demo through the Playwright suite in Chrome (Chromium), on the desktop and at 390 pixels with touch, axe in light and dark | Firefox and Safari (not tested, by the owner's decision), a screen reader. The pages were not driven on a phone, but a real handset was used for the live message run below |
| Browser walkthroughs | Walkthroughs a person would do by hand were run with Playwright in a visible Chrome window, not by a person: against the offline demo on 2026-12-20 (14 of 14 checks) and against real Sent on 2026-12-21 (31 passed, 0 failed, 2 not verifiable, see below) | Not tested: the Vercel and Render buttons clicked from the README (they work only after merge), a screen reader, iOS Safari, Firefox (the suite is Chrome only), RCS, a real blocked send to a number with no open conversation, WhatsApp inbound |

### What the live run of 2026-12-21 showed

On 2026-12-21 a guided Playwright run (a Chrome window, the app on a local machine behind a tunnel, the Sent test account, `SENT_SANDBOX=false`, and a local guard that allowed sends to exactly one handset, a real Indian mobile handset) exercised the app against real Sent. 31 checks passed, 0 failed and 2 could not be verified. What was seen:

- The webhook was registered with `npm run setup:webhook`, which created one webhook for the address of the run. The app answered `/healthz` through the tunnel, and the setup page showed "Webhook at Sent: Active, subscribed to message and contact events".
- An SMS from the handset to the account's US 10DLC number appeared in the inbox without pressing Refresh, through a real signed `message.received` webhook (signature valid, the app answered 200). The thread was unread, and `GET /v3/conversations` held the same message.
- A reply typed in the inbox went out. The real status webhooks arrived in order: `message.queued`, `message.routed`, `message.sent`, `message.delivered`. The thread moved SENT then DELIVERED, and the person confirmed the text arrived on the handset from the same number.
- STOP from the handset: Sent delivered `message.received` and `contact.opt_out` (the only opt out event name the app reads). The opted out banner showed and the composer was off. Sent's own text, "You have been unsubscribed and will no longer receive messages", was delivered to the handset. START: `contact.opt_in` arrived, the banner went away, the composer came back, and Sent's re-subscribe text was delivered. The contact was opted in at the end.
- The approved template `support_follow_up` was sent from the inbox (SENT then DELIVERED), and the person confirmed it arrived, by SMS.
- Cost: about 0.063 USD per SMS segment in each direction through Sent for an Indian handset. The 7 messages of the run (3 inbound, 4 outbound) cost 0.441 USD. Inbound texts are billed too.

Not verified in that run: a closed WhatsApp 24 hour window and the template only reply, a blocked send from real Sent, and RCS. WhatsApp outbound was seen later the same day (a template delivered over WhatsApp), but WhatsApp inbound was not: the owner replied in that chat and texted the number on WhatsApp, and about four minutes after the reply `GET /v3/conversations` still listed no inbound WhatsApp message. The reason is unknown. Inference, not confirmed: the WhatsApp sender's business name on the account is "Sent", so it may be a shared Sent sender whose inbound is not routed to this account. To be confirmed with Sent. Until Sent records inbound WhatsApp, the closed window and the template reply are covered offline by `e2e/tests/reply.spec.ts` and `e2e/tests/seeded.spec.ts`, and the display of a blocked send's reason by `e2e/tests/blocked.spec.ts`. Those run against the mock, not against real Sent. Later the same day `npm run live:checklist` was run live with its own webhook and one handset: exit code 0, 8 of 11 passed, 0 failed, 3 skipped (the two WhatsApp steps and the blocked send, by the script's own reasons). Sandbox mode, a sender profile and the polling cost were run without sending, see [limitations](limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs).

## How the suites run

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

The suite signs in, replies with Ctrl+Enter, sends templates, shows blocked sends with their reasons, takes and releases threads (two browsers racing for one), writes notes as two people, follows unread and read, marks done and reopens, shows the same webhook twice once and a status that arrives late, injects faults at Sent (429, 503, a slow answer, a rejected key) and checks that nothing is lost or sent twice, runs the people page (add, role, deactivate, reset, own password), asks every route of the API as nobody and as an agent, sends writes from another origin, puts markup in every text, runs axe on every page in light and dark, tabs through the page, and measures what an open inbox costs with 500 threads. On 2026-12-21 the browser suite on CI (run 50739015736) ran 189 tests in two jobs and all passed, with no retries and no skipped test. `e2e (browsers)`, 3.0 minutes: 150 in the desktop project and 5 in the phone project, plus 4 sign in steps that make the sessions. `e2e (exclusive)`, 2.7 minutes: faults at Sent 9, the setup checks 7, 500 threads 5 and the variant apps 5, plus the same 4 sign in steps. `npm run e2e:headed` plays Chromium slowly in a window, and `npm run e2e:report` opens the report. [AGENTS.md](../AGENTS.md) says how to add a test, and the [manual test plan](manual-test-plan.md) says what stays for a person.

The tests cover the signature check including a published Standard Webhooks vector, the replay window, deduplication on `webhook-id` with the claim released when a write fails, out of order status events, events of another account, the 24 hour window to the minute, the 7 day rule, opt out and its newest signal rule, take and release races, a request id that sends once, template variable checks, text from contacts stored and rendered as text (including a render test with hostile markup), an anonymous request to every route of the route table, CSRF, the sign in limits, sessions that end when a person is switched off or changes their password, the full stack over real HTTP against the mock, and the offline demo.

