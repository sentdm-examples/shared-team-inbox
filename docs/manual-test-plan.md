# How do I test the shared team inbox by hand?

A numbered plan with the expected result of each step. Part A runs on the offline demo and needs no account. Part B is the live test with your own phone, in [try-it-live](try-it-live.md). Part C checks the deploy options. Write down the step number of anything that differs.

The offline demo is fictional: Maple Street Dental, patients with names and numbers in the range `+1 212 555 0100` to `+1 212 555 0199`, and staff Ana, Ben and Chen. Nothing is sent.

## What the browser suite already covers

`npm run e2e` drives the offline demo through Chrome (Chromium) on the desktop and at 390 pixels with touch, with Playwright. It runs in CI. Firefox and WebKit run a smoke subset in a separate CI job (`e2e/tests/engines.smoke.spec.ts`). A person does not need to repeat the steps below that it covers, and only needs to look at what it cannot judge. The table says which part of Part A each spec file runs.

| Part | Spec files in `e2e/tests/` | What is still for a person |
| --- | --- | --- |
| A1 Sign in | `auth.spec.ts`, `authz.spec.ts` | Nothing |
| A2 The thread list | `inbox.spec.ts`, `many.exclusive.spec.ts` (300 threads, Load more, polling cost) | Whether the order and the previews read well |
| A3 Threads and messages | `seeded.spec.ts`, `xss.spec.ts` | Nothing |
| A4 Take, release, hand over | `threads.spec.ts`, `race.spec.ts` (two browsers at once) | Nothing |
| A5 Replying | `reply.spec.ts`, `blocked.spec.ts`, `faults.exclusive.spec.ts` | Whether the wording of an error helps someone who is not a developer |
| A6 Notes, labels, status, read state | `threads.spec.ts` | Nothing |
| A7 A live message and refresh | `webhooks.spec.ts` (including `npm run simulate`) | Nothing |
| A8 People | `team.spec.ts`, `variants.exclusive.spec.ts` (the last admin) | Nothing |
| A9 Sign in limits and sessions | `auth.spec.ts`, `variants.exclusive.spec.ts` (a session that expired, made with a known secret) | Waiting out 12 hours is not done |
| A10 Phone width and appearance | `phone.phone.spec.ts`, `a11y.spec.ts` (light and dark) | A real phone, the on screen keyboard, whether the dark theme looks right, zoom to 200 percent |
| A11 Keyboard use and accessibility | `a11y.spec.ts`, `phone.phone.spec.ts` (axe, accessible names, the accessibility tree of the thread view) | A screen reader reading the live region in NVDA and TalkBack. The maintainer reported checking VoiceOver on a Mac on 2026-12-22 (sign in page and an open thread, no problems, no log) |
| Setup checks in each state | `setup.exclusive.spec.ts`, `variants.exclusive.spec.ts` | Nothing |

Parts B and C are not covered by the browser suite and stay as written: they need a real Sent account, your own phone and a host. The copy button of the setup page depends on the clipboard permission of the browser and is not run either.

## Part A. The offline demo

Run `npm run demo`, wait for the banner, and open the inbox address it prints. Every password in the demo is `inbox-demo-passphrase` and every user name is lowercase: `admin`, `ana`, `ben`, `chen`.

### A1. Sign in

1. Open `/sign-in` and sign in as `ana`. Expected: the inbox opens with the thread list. The top bar shows Ana.
2. Sign out with the Sign out button. Expected: you are back on `/sign-in`, and `/inbox` redirects there.
3. Sign in as `admin`. Expected: the Team and Setup pages are in the top bar. As `ana` they are not offered for editing: Team is read only and `/setup` is for admins.
4. Open `/inbox` while signed out in a private window. Expected: a redirect to `/sign-in?next=%2Finbox`, and after signing in you land on the inbox.

### A2. The thread list and its filters

1. Sign in as `ana`. Press Open. Expected: every thread that is not done, 14 of the 15 imported, newest message first. Ken Watanabe is done and absent.
2. Press Mine. Expected: Daniel Okafor and Grace Chen, the two threads Ana took. Chen and Ben see their own under Mine.
3. Press Unassigned. Expected: threads with no owner, with Maria Lopez among them.
4. Press Unread. Expected: Maria Lopez, Daniel Okafor, Noah Adams, Sofia Rossi, Marcus Reed and Chloe Martin carry an unread count, and the list shows them. Luis Herrera and Hannah Berg were marked read.
5. Press Blocked. Expected: Priya Raman (failed, `WHATSAPP_TEMPLATE_REQUIRED`) and Tom Becker (blocked, `CONVERSATION_TEMPLATE_REQUIRED`) are listed, and Grace Chen too, whose message was filtered because she opted out.
6. Press Done. Expected: Ken Watanabe only. Press All. Expected: all 15.
7. Choose a channel in the channel filter, one at a time: WhatsApp, SMS, RCS. Expected: only threads that carried that channel. Aisha Bello appears under both SMS and WhatsApp.
8. Search for `thursday`, then `0107`, then `Priya`. Expected: the search matches text, the end of a number and a name. A search with no match says that no threads match.
9. Press Load more if it is shown. Expected: more threads load. With 15 threads it may not be shown.

### A3. Threads and messages

1. Open Maria Lopez. Expected: the SMS conversation, newest message at the bottom, day headings, and the unread mark goes away after you open it.
2. Open Aisha Bello. Expected: messages from SMS and WhatsApp in one thread, each tagged with its channel.
3. Open Sofia Rossi. Expected: the message with `<b>this</b>` and `<script>` shows as plain text. No alert appears.
4. Open Noah Adams. Expected: the last message has no text and shows as a media message, not as an empty bubble.
5. Open Elena Petrova. Expected: the multi line message keeps its line breaks.

### A4. Take, release and hand over

1. As `ana`, open Maria Lopez and press Take. Expected: the owner shows Ana, and the thread moves to Ana's Mine.
2. Sign in as `ben` in a private window and open the same thread. Expected: it shows Ana as the owner. Press Take on a thread held by someone else: Ben, as an agent, cannot take it, and a message says why.
3. As `ana`, press Release. Expected: the owner is empty and the thread returns to Unassigned. Reload as Ben: the same.
4. As `admin`, assign a thread held by Chen to Ben using Assign to. Expected: an admin may do it. An agent may only take an unassigned thread, or release or hand over their own.
5. In two windows, take the same unassigned thread as Ana and Ben at once. Expected: one wins, the other sees a message that someone else took it a moment ago.

### A5. Replying

1. As `ana`, open Daniel Okafor (WhatsApp window open, held by Ana). Expected: the window indicator says the window is open and when it closes. The composer is a free text box on WhatsApp.
2. Write `Parking is behind the building.` and press Send. Expected: the message appears as an outbound bubble with Ana's name, and its status moves from QUEUED toward DELIVERED within a few seconds, as the mock posts events.
3. Press Ctrl+Enter or Cmd+Enter in the box. Expected: it sends the same way as the button.
4. As `ben`, open Daniel Okafor and write a reply. Expected: the composer says Ana holds the thread and offers Take it and send. Sending then makes Ben the owner.
5. Open Priya Raman (WhatsApp window closed). Expected: the indicator says the window is closed, the composer offers a template, and free text is offered only as a choice that explains why it is not available. Choose a template, fill its variables, check the preview and press Send template. Expected: the template message appears and is delivered.
6. Open Tom Becker (SMS, never replied). Expected: the last blocked send shows its reason, `CONVERSATION_TEMPLATE_REQUIRED`, in a banner with advice. Press Mark handled. Expected: the banner goes away and the thread leaves the Blocked filter until another send fails.
7. Open Grace Chen (opted out). Expected: the composer is disabled with the line that replies are off because the contact opted out. Templates are disabled too.
8. Open Luis Herrera (RCS). Reply in free text on RCS. Expected: it sends. The RCS channel is selected under Reply on.

### A6. Notes, labels, status and read state

1. Open Priya Raman. Expected: the note by Ana, `Offered a reschedule by phone, waiting for a reply`, is shown with the line that it is not visible to the contact.
2. Add a note `Test note` as `ben`. Press Delete note on it and confirm. Expected: the note is removed. A note written by someone else cannot be deleted by an agent, and an admin can.
3. Press Edit label on a thread, type a name and save. Expected: the title changes. Clear it and save. Expected: the number is the title again.
4. Open Ken Watanabe (done) and press Reopen. Expected: it joins Open. Press Mark done. Expected: it leaves Open.
5. Press Mark unread on a thread you have read. Expected: its unread mark returns. Open it again and the mark goes.

### A7. A live message and refresh

1. Keep the inbox open. In a terminal run: `SENT_BASE_URL=http://127.0.0.1:4010 npm run simulate -- inbound +12125550102 'Thursday at 2:30 works' --channel sms` (use the mock port the banner printed).
2. Expected: within a few seconds, without a reload, Maria Lopez moves to the top with the new message and an unread mark.
3. Run `npm run simulate -- optout +12125550116`. Expected: Chloe Martin shows opted out and the composer is disabled. Then `npm run simulate -- optin +12125550116`. Expected: replies are enabled again.
4. Run `npm run simulate -- inbound +12125550123 'Is Saturday open?'`. Expected: a new thread for a number that was not in the demo appears.
5. Press Refresh from Sent. Expected: it reads the conversations again, shows that it did, and changes nothing that is already stored.

### A8. People

1. As `admin`, open Team and add a person with a user name, a name, the role agent and a password of 10 or more characters. Expected: the person is listed, and can sign in.
2. Reset that person's password and deactivate them. Expected: they cannot sign in, and a session they had open ends with Sign in again to continue on its next action.
3. Deactivate the only admin. Expected: it is refused, because there must be at least one active admin.
4. As `ana`, open Team. Expected: the list is read only.
5. As any person, open your account and change your password. Expected: you stay signed in here, and a session in another browser ends.

### A9. Sign in limits and sessions

1. Enter a wrong password for `ana` repeatedly. Expected: after a few attempts the message says there were too many failed sign-in attempts and to wait. A correct password during the lockout is refused too. Use another user name to confirm the limit is per name, and per address.
2. Open the inbox, then clear the `inbox_session` cookie in the browser tools and press a button. Expected: the page asks you to sign in again. A session lasts 12 hours, which this plan does not wait out.
3. Open `/setup` as `admin`. Expected: the checks are done for the mock account, and the webhook item shows how the demo is connected.

### A10. Phone width and appearance

1. Open the browser tools and set the width to 390 px. Expected: `/inbox` shows only the list. Opening a thread shows the thread alone with a way back. Nothing scrolls sideways. The composer stays reachable above the keyboard area.
2. At 390 px open Team and Setup. Expected: they are readable without sideways scrolling.
3. Switch the operating system to dark mode. Expected: the page follows it, text keeps its contrast, and the unread and blocked marks are still visible. Switch back.
4. Zoom to 200 percent at desktop width. Expected: the layout still works.

### A11. Keyboard use

1. Press Tab from the top of the page. Expected: focus moves through the top bar, the filters, the search box, the thread rows and the thread actions in order, with a visible focus ring.
2. Open a thread row with Enter. Expected: it opens like a click.
3. In the composer and the note box use Ctrl+Enter or Cmd+Enter. Expected: it sends or saves.
4. Open the delete note dialog. Expected: focus is inside it, Escape closes it, and focus returns to the button that opened it.
5. Check that status changes (sending, sent, the new message) are read by a screen reader, if you use one.

## Part B. Live test

Follow [try-it-live](try-it-live.md) with your own phone, then run `npm run live:checklist`. Note what differs.

On 2026-12-21 the maintainers ran a guided Playwright session of this part against real Sent: a Chrome window, the app on a local machine behind a tunnel, the Sent test account, `SENT_SANDBOX=false`, and a local guard that allowed sends to exactly one handset, a real Indian mobile handset. 31 checks passed, 0 failed and 2 could not be verified. It closed these lines for SMS and that one handset:

- `npm run setup:webhook` created one webhook for the address of the run, and the setup page showed it active and subscribed to message and contact events.
- A text from the handset appears in the inbox without a refresh, through a signed `message.received` webhook, unread.
- A reply from the inbox goes SENT then DELIVERED (`message.queued`, `message.routed`, `message.sent`, `message.delivered` in that order) and arrives on the handset from the same number.
- STOP shows `contact.opt_out`, the opted out banner and a disabled composer, and Sent's unsubscribe text reaches the handset. START shows `contact.opt_in`, the composer comes back, and Sent's re-subscribe text arrives.
- The approved template `support_follow_up` goes SENT then DELIVERED and arrives.

Still for a person: a WhatsApp window that closed, with the template reply, against real Sent (it needs 24 hours after a WhatsApp message), and RCS. WhatsApp inbound and a reply were run live on 2026-12-22 with `SENT_PROFILE_ID` set and an inheritable webhook (a text from the handset arrived by webhook, the reply reached DELIVERED), see [limitations](limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs) and [Why do my WhatsApp replies not show up in the inbox?](why-do-my-whatsapp-replies-not-show-up-in-the-inbox.md). The live `npm run live:checklist` run of 2026-12-21 (own webhook, one handset) exited 0 with 8 of 11 passed, 0 failed and 3 skipped. The 2026-12-22 run passed 5 of 11, failed 3 and skipped 3, because the handset sent no SMS and no STOP in that run. A blocked send was run live on 2026-12-22 by the guided harness (27 checks passed, 0 failed). `e2e/tests/reply.spec.ts` and `e2e/tests/seeded.spec.ts` cover the window offline, and `e2e/tests/blocked.spec.ts` the reasons of blocked sends, all against the mock. Each SMS segment costs about 0.063 USD in each direction for an Indian handset, and inbound texts are billed too.

## Part C. Deploy checks

### C1. Docker

1. `docker build -t shared-team-inbox .` and run it with `-e SENT_DM_API_KEY=... -e ADMIN_PASSWORD=... -e SESSION_SECRET=...` and a volume for `/app/data`, or the variables the README lists. Expected: `/healthz` answers `{"ok":true}` and `/sign-in` loads.
2. Sign in as `admin`, restart the container and sign in again. Expected: the data survived on the volume.
3. Start it without `SESSION_SECRET`. Expected: it stops at start and says which setting is missing.

### C2. Render

1. Use the Render button from the README, or the blueprint `render.yaml`. Expected: a web service and a Postgres database, with `SENT_SANDBOX` true in the blueprint.
2. Open the service address. Expected: `/healthz` answers, and `/setup` shows the public address filled in from `RENDER_EXTERNAL_URL`.
3. Register the webhook for that address (`npm run setup:webhook -- https://your-address --write-env`) and put the secret into Render. Expected: `/setup` shows the webhook done.

### C3. Vercel

1. Use the Vercel button from the README with a Postgres database added. Expected: the build passes.
2. Open the address. Expected: `/healthz` answers. Without `DATABASE_URL` the app says Vercel does not keep files between requests and asks for Postgres.
3. Register the webhook and set the secret as in C2, then redeploy.

No run recorded in this repository clicked the deploy buttons from the README. They work only after the pull request is merged.

## Browser walkthroughs run with Playwright

| Run | When | Against | Result |
| --- | --- | --- | --- |
| A visible Chrome window driven by Playwright, doing what a person does by hand | 2026-12-20 | The offline demo | 14 of 14 checks passed |
| A guided Chrome window driven by Playwright, the owner confirming on the handset | 2026-12-21 | Real Sent, one guarded handset | 31 passed, 0 failed, 2 could not be verified |

No person walked through these steps without Playwright, except the check the maintainer reported on 2026-12-22: the deployed demo on an iPhone in Safari (model and iOS version not recorded) and VoiceOver on a Mac, no problems found, no log. Not tested: NVDA, TalkBack, and RCS.


## Record of runs before the pull request

Moved here from the pull request description so the facts stay in the repository. Counts are those of the pull request at the time; the head's own numbers are in the pull request.

### Offline and read only runs

- `npm run check` (typecheck of app, scripts and tests, Biome, prose lint, tests, `npm audit`): clean. `npm test`: 475 tests, 472 pass and 3 skip on SQLite (the three Postgres only tests). On Postgres 17 (local throwaway cluster, each test app in its own schema): 475 tests, 475 pass. `npm audit`: 0 vulnerabilities. `npm run build`: passes.
- `render.yaml` validated against Render's published schema (https://render.com/schema/render.yaml.json, fetched 2026-12-18) with 0 errors, and a deliberately wrong plan fails the same check.
- Docker (2026-12-18, arm64): an image built from a copy where every file had mode 600 served `/sign-in` and the font, reported healthy, imported the 15 demo conversations from the mock, showed a text posted by the mock as an unread thread, and kept it after a restart with a volume. The image and the volume were removed afterwards.
- Browser pass on a fresh clone of this branch (README quick start, `npm install` then `npm run demo`), headless Chromium: 41 scripted checks on the 1440 pixel layout (sign in and a wrong password, every filter and its count, search by text, number and channel, a reply with Ctrl+Enter that comes back as Delivered through the mock's webhook, take and release, the template form for a closed window and its delivery, Mark handled, the opted out composer, notes with markup shown as text, mark unread and done, an agent refused on setup, sign out, the admin pages, a missing cookie). 39 passed. The 2 that failed were wrong expectations of my script (the unread count at the start is 6, and I read the wrong message for the markup check), not app faults. Every page was also looked at at 1440 and 390 pixels in light and dark with no console errors; the README renders on github.com in light and dark with all 18 images loading.
- Live reads, read only, 2026-12-18, with the Sent demo account: `GET /v3/me`, `GET /v3/conversations` (197 messages of 27 contacts over 2 pages), `GET /v3/conversations/{id}` (the id derived as the docs describe returned exactly that contact's 5 messages), `GET /v3/contacts/{id}`, `GET /v3/templates` (61) and `GET /v3/webhooks`. The shapes in the code and the mock come from these reads. Findings worth a reviewer's eye: the endpoint returns a flat list of messages, not conversations; `message_body` is an object; `reason_code` and `reason` appear on a few messages although the docs table omits them; a blocked free text send had channel `auto`; a WhatsApp inbound can have empty content.
- Nothing was written at Sent by those reads on 2026-12-18. The live run with one handset on 2026-12-21 is in Part B above.

### Update 2026-12-20: visible browser run

The offline demo (`npm run demo`, 15 fictional conversations, mock Sent) was driven in a real Chrome window by a Playwright script, one step at a time: 14 of 14 checks pass. They cover sign in and a wrong password, the filter counts, a reply with Ctrl+Enter reaching Delivered, the closed WhatsApp window with its blocked reason and a template reply with the values filled in, the opted out banner with replies off, Take and Release, a note containing markup shown as text with nothing executed, search and the Blocked filter, a live inbound message appearing as a thread, sign out, a lockout of one user while another can still sign in, and the admin Setup and Team pages. The run found one defect: `npm run simulate` and `npm run mock:sent` stopped with `node: .env: not found` in a clean clone, fixed in `1518cd4`. This is an offline run: no real Sent send, no real webhook delivery, no handset.


### Browser tests (Playwright)

The full browser suite runs on Chrome (Chromium) only, by the owner's decision. Firefox and WebKit run a smoke subset in CI, as the job `e2e (firefox and webkit smoke)`.

`e2e/` drives the offline demo (`npm run demo:production`, the mock of Sent on its own port, a clean database per run) through Chromium on the desktop and at 390 by 844 with touch. `npm run e2e`, `npm run e2e:headed` (slow motion), `npm run e2e:report`. CI runs it as the `e2e` job in two matrix groups, `browsers` and `exclusive`, in parallel, each with an app of its own. No secret, no call to real Sent.

Results on the head `d6825c4`, CI run 50751344896 (2026-12-21): `build`, `e2e (browsers)` and `e2e (exclusive)` pass, and the `CodeQL` and `Dependency review` runs of the same commit pass. Code scanning shows 0 open alerts. 189 tests passed (159 in `e2e (browsers)`, 30 in `e2e (exclusive)`), and the numbers below are unchanged from the earlier head `52f3d2db50b07c8829deeb8f8370b009d386a7cd`:

| Job and project | Passed |
| --- | ---: |
| browsers: chromium desktop (every test) | 150 |
| browsers: phone (Chromium 390 by 844, touch) | 5 |
| exclusive: faults at Sent | 9 |
| exclusive: setup checks in each state | 7 |
| exclusive: 500 threads | 5 |
| exclusive: variant apps | 5 |

Each job also runs 4 sign in steps that make the sessions. `browsers` takes 3.0 minutes and `exclusive` 2.7, in parallel. Locally `npm run check` passed with 493 tests (490 passed, 3 skipped Postgres only tests) and `npm run build` passed.

#### Bugs found by the suite and fixed

- A take that lost a race answered 403 "only the holder can hand it over". It is now 409 `assignee_changed` (`src/inbox.ts`, `tests/inbox.test.ts`, `race.spec.ts`).
- Right to left text (Hebrew, Arabic) was laid out left to right. `dir="auto"` on messages, notes, titles, previews and the two text boxes (`reply.spec.ts`).
- A reply in the same second as Mark done did not reopen the thread, because webhook times are to the second (`src/sql-store.ts`, `tests/store.test.ts`).
- A send that Sent never answered could take up to 47 seconds (my estimate from the client defaults, not measured) while the route is stopped at 30. One try is 10 seconds with one retry (`src/bootstrap.ts`, `tests/config.test.ts`, `faults.exclusive.spec.ts`).
- **The list paged wrongly when many threads shared a second** (`many.exclusive.spec.ts`, 500 threads in 2 seconds): the key of the list changed after the first read of Sent, because a webhook gives a message time to the second and a read of `GET /v3/conversations` replaces it with the exact time. A thread moved in the middle of paging and rows repeated or were skipped. The key is now the second of the last message, then the id (`src/sql-store.ts`); a unit test pages while the times become exact and failed before the change (`tests/store.test.ts`). The thread order within one second is by id (see `docs/limitations.md`).
- Search was too loose: the digits of any search were matched against phone numbers, so `bulk abc number 137 end` found every number containing 137. Only a search made of digits and number punctuation looks in the numbers now (`src/sql-store.ts`, unit test failed before).
- A new thread arriving after Load more made the last thread of the first page vanish from the list. The extra pages are read again from the new end of the first page (`components/ThreadListPane.tsx`, `many.exclusive.spec.ts`).
- A 200 answer that could not be read was taken as an empty answer and crashed the list in WebKit (`lib/client/api.ts`, `tests/format.test.ts`).
- axe, serious: thread rows failed label in name, the message list could not be scrolled with the keyboard, contrast of the info pill, filter counts, green, amber and red on a selected row, placeholders and the delete button in the dark theme, and the corner marks widened the page by 5 pixels on a phone. Messages now say who wrote them, and the inbox without a thread has a heading.
- The mock answered a wrong key with `AUTH_001`; the error catalog says `AUTH_002`.

- A stack test that moved a sent message to BLOCKED after the send raced with the mock's 30 ms delivery and failed once on the Postgres run of CI, because DELIVERED is final. The mock is now told in advance that the send ends BLOCKED (`tests/stack.test.ts`).

#### What an open tab costs (measured 2026-12-21, offline demo)

One tab with the list and a thread open makes 21 requests a minute and transfers about 130 KB a minute. A poll of the list (first page of 40) is 11.6 KB with 23 threads and 16.9 KB with 524 threads, answered in 5 ms (median of 10; 10 ms with 23). Every poll sends the whole page, and there is no ETag, because what changes with the clock (the WhatsApp countdown, the time of the last read) would have to be left out of the version. Details are in `docs/limitations.md`.

#### Still unverified

- The full suite runs on Chrome only, by the owner's decision, and Firefox and WebKit run a smoke subset (added after this record). The maintainer reported a check on 2026-12-22 on an iPhone in Safari and with VoiceOver on a Mac (no log). The Playwright suite runs against the offline mock only: nothing of it touched real Sent. The live run above was a separate session.

### Decisions for the reviewer

- Per user accounts rather than one operator password: it adds about 300 lines (users, sessions, a team page) and gives honest "mine", notes and take over. Say if you prefer the smaller shape.
- Render plans are the paid ones ($7 web, $6 database, read on https://render.com/pricing on 2026-12-18) because a free database expires after 30 days and this one holds notes and owners. The reasoning is in the file.
- The opt out flag is also inferred from the last default consent keyword in the history (STOP, CANCEL, UNSUBSCRIBE, QUIT, END and the opt in words), unless a newer contact event or a read of the contact says otherwise, so a first import shows an opt out that is already in the messages. Custom keywords are not known. The alternative is to wait for `contact.*` events or one `GET /v3/contacts/{id}` per thread.
- Read state is shared per thread, not per person, and the browser polls instead of using push. Both are listed in limitations.
- The first read of an empty store marks what it imports as read, so a new install does not open with every thread unread.
- Topics and the repository description are not changed here. Suggestions are in the PR comments.
