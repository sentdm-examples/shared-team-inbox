# How do I test the shared team inbox by hand?

A numbered plan with the expected result of each step. Part A runs on the offline demo and needs no account. Part B is the live test with your own phone, in [try-it-live](try-it-live.md). Part C checks the deploy options. Write down the step number of anything that differs.

The offline demo is fictional: Maple Street Dental, patients with names and numbers in the range `+1 212 555 0100` to `+1 212 555 0199`, and staff Ana, Ben and Chen. Nothing is sent.

## What the browser suite already covers

`npm run e2e` drives the offline demo through Chrome (Chromium) on the desktop and at 390 pixels with touch, with Playwright. It runs in CI. Firefox and Safari are not tested, by the owner's decision. A person does not need to repeat the steps below that it covers, and only needs to look at what it cannot judge. The table says which part of Part A each spec file runs.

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
| A11 Keyboard use | `a11y.spec.ts` | A screen reader reading the live region, in VoiceOver, NVDA and TalkBack |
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

Still for a person: a closed WhatsApp window and the template only reply (it needs a contact whose last WhatsApp message is older than 24 hours), WhatsApp at all, a blocked send from real Sent, RCS, `npm run live:checklist`, and the polling cost against real Sent at scale. Each SMS segment costs about 0.063 USD in each direction for an Indian handset, and inbound texts are billed too.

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

The deploy buttons were not clicked by the maintainers. Treat all of Part C as not observed until you have run it.
