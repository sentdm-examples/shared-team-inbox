# How do I try the shared team inbox with my own phone?

Run the app on your computer, give Sent a public address for it, and text your Sent number from your own phone. This guide takes you from nothing to a checked result. It counts only the steps, not the wait for a Sent account, a sender registration or a template review.

**The steps of this guide were not followed one by one by the maintainers.** `npm run live:checklist` was run live on 2026-12-21 with its own webhook and one handset: exit code 0, 8 of 11 passed, 0 failed, 3 skipped (the WhatsApp window, the WhatsApp template reply and a blocked send, which the script skips when the thread has no inbound WhatsApp message and no second number is given). [Limitations](limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs) has the detail. What was observed: on 2026-12-18 with a demo account, read only calls (`GET /v3/me`, `GET /v3/conversations`, `GET /v3/conversations/{id}`, `GET /v3/contacts/{id}`, `GET /v3/templates` and `GET /v3/webhooks`), and on 2026-12-21 a guided live run with one real handset that sent and received through the Sent test account (see [what a real run showed](#what-a-real-run-showed)). Whatever that run did not cover, such as a closed WhatsApp window or a blocked send, is written from Sent's documentation and from this repository's tests against the offline mock. Report what differs.

When you finish you will have exchanged real texts in both directions, seen the thread, the delivery status, the WhatsApp window and the note on the page, and run `npm run live:checklist`, which prints PASS, FAIL or SKIP for each step from what the app stored. [Clean up](#clean-up) removes what you created.

## Cost and safety

Every real message counts on your Sent account like any other message: the replies you send from the inbox, the template messages, and the texts you send from your phone to your own number if your carrier charges for them. A WhatsApp template can carry its own fee. Use your own phone and your own number, and do not put real customer data into notes or labels while you test.

With `SENT_SANDBOX=true` Sent checks each reply and delivers nothing. Inbound messages still arrive. The test script below needs `SENT_SANDBOX=false`, because you want the reply on your phone.

## What you need

| You need | Where to get it |
| --- | --- |
| A Sent account and an organization API key | Finish account setup in the Sent dashboard, then create a key under API keys |
| A Sent number that receives texts | Under Channels, an SMS long code or toll free number. An alphanumeric sender cannot receive replies |
| A WhatsApp sender, for the WhatsApp steps only | Under Channels. Skip the WhatsApp steps without one, and the checklist marks them SKIP. The WhatsApp steps also need Sent to record an inbound WhatsApp message from your phone. On the maintainers' test account it did not (see [limitations](limitations.md#what-was-observed-on-2026-12-21-against-real-sent-in-the-sandbox-profile-polling-and-checklist-runs)), so those steps were skipped there |
| An approved template | Under Templates, one with status APPROVED that is available on the channels you test. The inbox lists only approved templates |
| A phone | Your own. Write its number in E.164 form, for example `+14155550142` |
| A second phone number, optional | For the blocked send step. It must already appear in your Sent conversations |
| A public https address for your computer | ngrok (`brew install ngrok`, then `ngrok config add-authtoken ...` once), or a deployment from the Render or Vercel button in the README |
| Node.js 22.13 or newer | The README has the install lines |

A Sent account that is not onboarded can send only to its verified number, and some countries need a registered sender before Sent delivers business texts there. If your phone is in another country than your Sent number, read the first rows of the [troubleshooting table](#troubleshooting) before you start.

## Step 1. Install and write `.env`

```bash
git clone https://github.com/sentdm-examples/shared-team-inbox.git
cd shared-team-inbox
npm install
export SENT_DM_API_KEY=your_organization_key
npm run init
```

`npm run init` writes `.env` with a generated `SESSION_SECRET` and a generated `ADMIN_PASSWORD` of 24 characters, reads the key from your shell, sets `SENT_SANDBOX=true` and prints no secret. It refuses to overwrite an existing `.env`. Open `.env` and change these:

| Field | Set it to |
| --- | --- |
| `SENT_SANDBOX` | `false`, so that a reply reaches your phone. With `true` Sent checks it and delivers nothing |
| `ADMIN_PASSWORD` | Keep the generated one. It is the password of the first admin, whose user name is `admin` |
| `PUBLIC_BASE_URL` | Set in step 3, once you have the address |

A variable that is already set in your shell wins over `.env`. If a setting seems ignored, run `env | grep SENT_` and `unset` it.

Check: `npm run dev` starts, and `http://127.0.0.1:3000/healthz` prints `{"ok":true}`.

## Step 2. Start the app

```bash
npm run dev
```

Open `http://127.0.0.1:3000/sign-in` and sign in as `admin` with the password from `.env`. The inbox is empty or holds the conversations your account already has, because the first visit reads `GET /v3/conversations`. Keep this running.

## Step 3. Open a tunnel

In a second terminal:

```bash
ngrok http 3000
```

ngrok prints a `Forwarding` line with an address like `https://something.ngrok-free.dev`. Put it in `.env` as `PUBLIC_BASE_URL=https://something.ngrok-free.dev`, then stop the app with Ctrl+C and start it again.

Check: `curl https://something.ngrok-free.dev/healthz` prints `{"ok":true}`. A free ngrok address changes every time ngrok restarts, and then you register again.

## Step 4. Register the webhook

```bash
npm run setup:webhook -- https://something.ngrok-free.dev --write-env
```

This creates a real webhook on your Sent account for `https://something.ngrok-free.dev/webhooks/sent`, subscribed to `message` and `contact` events, and saves its signing secret to `.env` as `SENT_DM_WEBHOOK_SECRET`. Sent shows the secret once, so keep the file. The command lists your webhooks first and refuses to create a second one for the same address. If your account has sender profiles and you want their events here too, add `--inheritable`. Restart the app so it reads the secret.

Check: the command prints `Webhook registered`. On 2026-12-21 the maintainers ran this command against the Sent test account and it created one webhook for the address of that run, and the setup page then showed the webhook as active and subscribed to message and contact events. The command worked as described here.

## Step 5. Look at the setup page and the first read

Open `http://127.0.0.1:3000/setup` as `admin` and press Check again. Every item should be done: the API key, the account, the signing secret, the public address, the webhook at Sent (active, subscribed to message and contact events) and the reading of conversations. An item that is not done says what to do next.

Then open the inbox. Your existing conversations appear, one thread per phone number, across SMS, WhatsApp and RCS. Press Refresh from Sent to read again.

## Step 6. The test script

Keep the inbox open in one browser window. Add a second person under Team, for example `ben` with the role agent, and sign in as Ben in a private window. Do the steps in this order.

| # | You do | You should see | Pass when |
| --- | --- | --- | --- |
| 1 | Text your Sent number from your phone: `Hello from my phone` | A thread for your number within a few seconds, unread, with that text | The message is there without pressing Refresh from Sent |
| 2 | Open the thread and reply in free text: `Hi, this is the inbox` | The reply appears with a status that moves to SENT and then DELIVERED. Your phone receives it from the same number | DELIVERED, and the text arrived on the phone |
| 3 | Answer from the phone: `Thanks` | The new message in the thread within seconds, and the unread mark | It arrived through the webhook |
| 4 | As Ben, open the thread and press Take, then Release | The assignee changes to Ben and back to nobody. The first person's composer asks before replying to a thread someone else holds | Take and release both changed the owner |
| 5 | As Ben, take the thread again and leave it taken. Add a note: `Call back after lunch` | The note shows in the thread, marked as not visible to the contact. Nothing arrives on the phone | The note exists and the phone received nothing |
| 6 | WhatsApp only. Message your WhatsApp sender from the WhatsApp app: `Hello on WhatsApp` | The thread gains the WhatsApp channel and a window indicator that is open, with the time it closes, 24 hours after your message | The indicator is open |
| 7 | WhatsApp only. Reply in free text on WhatsApp | The reply goes out on WhatsApp and is delivered to the app | DELIVERED |
| 8 | WhatsApp only. Wait 24 hours, or use a contact whose last WhatsApp message is older than 24 hours | The indicator is closed and the composer offers a template instead of free text. Free text is refused with `template_required`. Send the approved template | The template message reaches SENT or DELIVERED |
| 9 | Optional. Open a thread of a second number that has not replied in a while and try a free-text reply | The app refuses free text with `template_required` when its own gate says template only. A blocked indicator with `CONVERSATION_TEMPLATE_REQUIRED` appears only if the gate allowed the send and Sent refused it | Report what you see, see the note below |
| 10 | Text `STOP` from your phone | The thread shows the opted-out state and the composer is closed. Sent or your carrier may add its own reply | Opted out |
| 11 | Text `START` | The opted-out state clears and the composer opens | Cleared |

On step 8: a thread can only show a closed window after 24 hours, or on a thread of a contact who wrote on WhatsApp more than 24 hours ago. A contact who never wrote on WhatsApp has no window at all, so the thread shows no WhatsApp indicator. You cannot close the window sooner on a real account. The offline demo shows a closed window at once (Priya Raman), see `npm run demo`.

On step 9: the app computes from stored messages what a reply may be, and refuses a free-text reply with `template_required` before it reaches Sent when the answer is template only. Sent can still refuse a send the app allowed. In that case the message arrives as BLOCKED or FAILED with Sent's reason, and the thread shows it with Mark handled to dismiss. The reasons the app explains are `CONVERSATION_TEMPLATE_REQUIRED` (a message to a contact with no open conversation) and `WHATSAPP_TEMPLATE_REQUIRED` (outside the 24 hour window). Which of the two ways you see depends on your account, so step 9 is optional and its result is a finding to report, not a pass or fail of the app. A number that never wrote and was never messaged has no thread, because the inbox is built from your existing conversations.

The Sent docs say STOP is a contact level opt-out across channels, and START clears it. That is from the documentation, not from a run.

## Step 7. Run the checklist

After the test script, still with the app running:

```bash
npm run live:checklist -- --url https://something.ngrok-free.dev --username admin --password 'YOUR_ADMIN_PASSWORD' --phone +14155550142 --assignee ben
```

It signs in, finds your thread by your number, or by the last four digits when that is unique, and prints one line per step:

```text
PASS  Inbound SMS arrived through the webhook: message ... was stored from a signed webhook event
...
```

Add `--blocked-phone +14155550143` to check the blocked send of step 9. Use `--assignee none` after a release to check the release. The password can also come from the variable `INBOX_PASSWORD`, which keeps it out of the shell history.

It only reads: it sends nothing and changes nothing. It marks a step SKIP when you did not do it (the WhatsApp steps, the blocked send), and FAIL when the thread holds no evidence for a step you should have done. The exit code is 1 when any step fails.

What it can tell you: that the app stored an inbound message that arrived as a webhook event, that the thread has a conversation id from Sent, that a free-text reply reached SENT or DELIVERED, that the window indicator matches 24 hours after the last WhatsApp message, that a note exists and no outbound message holds its text, and who holds the thread now. What it cannot tell you: that the text reached your handset (you see that on the phone), and the history of take and release, because the app keeps only the current owner. It needs an admin sign in for the setup check and marks it SKIP for an agent.

## Clean up

1. Delete the webhook in the Sent dashboard, so Sent stops posting to a dead address.
2. Stop ngrok (Ctrl+C in its terminal) and stop the app.
3. Remove `PUBLIC_BASE_URL` and `SENT_DM_WEBHOOK_SECRET` from `.env`, or delete `.env` if the key is not yours to keep on this computer.
4. Delete the deployment if you used a Render or Vercel button, and its database.
5. Delete `data/inbox.db` to remove the stored threads, notes and people. Your messages stay at Sent, which is where they live.

## Troubleshooting

| What you see | Cause | Fix |
| --- | --- | --- |
| Texts to your Sent number never appear, and the Sent dashboard shows no delivery attempt | The webhook is not registered for the current address, or the tunnel address changed | Open `/setup`. Register the webhook for the address in `PUBLIC_BASE_URL` |
| The webhook answers 401 | The secret in `SENT_DM_WEBHOOK_SECRET` does not match the registered webhook, or the app was not restarted after step 4, or the clock of your computer is more than 5 minutes off | Restart the app. Fix the system time. If the secret is lost, delete the webhook in the Sent dashboard and register again |
| The webhook answers 503 | `SENT_DM_WEBHOOK_SECRET` is empty | Run step 4 with `--write-env`, then restart |
| The setup page lists ignored events for another account | An inheritable webhook delivers the events of the sender profiles, and the key of this app belongs to another account | Set `SENT_PROFILE_ID` to the profile this inbox serves, or register without `--inheritable` |
| Texts arrive only after Refresh from Sent | The webhook is off. Sent turns a webhook off after an hour of failed deliveries | Fix the cause, then turn it on again in the Sent dashboard |
| A reply shows FAILED or BLOCKED with `BUSINESS_035` | The Sent account is not onboarded, so it can send only to its verified number | Finish verification in the Sent dashboard, or test with the verified number |
| A reply shows a delivery error and no text reaches the phone | The account has no sender for that country, or an alphanumeric sender cannot receive replies | Add a sender for the country under Channels. For US phones a registered sender may be needed. Use a long code or toll free number to receive |
| A reply shows SIMULATED | `SENT_SANDBOX` is `true`, so Sent checked it and delivered nothing | Set `SENT_SANDBOX=false` and restart |
| The WhatsApp composer offers only templates | The last inbound WhatsApp message is more than 24 hours old, or there never was one | Send an approved template, or wait for the contact to write |
| No template is listed | No template is APPROVED for the channel, or the list is cached for 5 minutes | Approve a template in the Sent dashboard, then reload the page after a few minutes |
| The first page load is slow | `npm run dev` compiles each page the first time | Use `npm run build` and `npm start` |
| The checklist says no thread was found | The phone is written differently, or the first read did not run yet | Use the E.164 form, send a text, press Refresh from Sent and run it again |
| Your ngrok address changed | A free ngrok address is new on each start | Delete the old webhook in the Sent dashboard, run step 4 again and restart |
| A setting in `.env` is ignored | A variable of the same name is set in your shell | `unset NAME` and restart |

## What a real run showed

On 2026-12-21 a guided Playwright run (a Chrome window, the app on a local machine behind a tunnel, the Sent test account, `SENT_SANDBOX=false`, and a local guard that allowed sends to exactly one handset, a real Indian mobile handset) exercised the app against real Sent. 31 checks passed, 0 failed and 2 could not be verified. It followed the same path as this guide (texts in both directions, a reply, STOP and START, a template), driven by a script instead of by hand.

- **Webhook.** `npm run setup:webhook` created one webhook for the address of the run. The app answered `/healthz` through the tunnel, and the setup page showed "Webhook at Sent: Active, subscribed to message and contact events".
- **Inbound.** A text from the handset to the account's US 10DLC number showed up in the inbox without pressing Refresh, through a real signed `message.received` webhook. The signature was valid and the app answered 200. The thread was unread, and `GET /v3/conversations` held the same message.
- **A reply.** A reply typed in the inbox went out. The status webhooks arrived in the order `message.queued`, `message.routed`, `message.sent`, `message.delivered`, the thread went SENT then DELIVERED, and the text arrived on the handset from the same number.
- **STOP.** Sent delivered `message.received` and `contact.opt_out`. `contact.opt_out` is the only opt out name the app reads. The opted out banner showed, the composer was off, and Sent sent its own text to the handset: "You have been unsubscribed and will no longer receive messages".
- **START.** `contact.opt_in` arrived, the banner went away, the composer came back, and Sent's re-subscribe text arrived. The contact was opted in at the end.
- **A template.** The approved template `support_follow_up` went SENT then DELIVERED and arrived by SMS.
- **Cost.** About 0.063 USD per SMS segment in each direction through Sent for an Indian handset. The 7 messages of the run (3 inbound, 4 outbound) cost 0.441 USD. Inbound texts are billed too, so budget for both directions.

Not seen in that run: a closed WhatsApp 24 hour window and the template only reply (it needs a WhatsApp message and then 24 hours), WhatsApp inbound (the handset's WhatsApp texts did not appear at organization level, because the number belongs to a sender profile: see [Why do my WhatsApp replies not show up in the inbox?](why-do-my-whatsapp-replies-not-show-up-in-the-inbox.md)), a blocked send from real Sent and RCS. WhatsApp inbound and a blocked send were run live the next day, 2026-12-22, see below.

## What was and was not observed

Observed on 2026-12-18, read only, with a demo account: the shapes of `GET /v3/me`, `GET /v3/conversations` (a flat list of messages, newest first), `GET /v3/conversations/{id}`, `GET /v3/contacts/{id}`, `GET /v3/templates` and `GET /v3/webhooks`. The offline mock in `scripts/mock-sent.ts` was built from those shapes and from the Sent documentation.

Observed on 2026-12-21, live, SMS, one handset: the webhook registered with `npm run setup:webhook` (it created one webhook for that run's address, the app answered `/healthz` through the tunnel, and the setup page showed "Webhook at Sent: Active, subscribed to message and contact events"), a message to and from a handset, a real signed webhook, delivery statuses up to DELIVERED, a template send, and STOP and START on a real contact (above).

Not observed in a run with a log: a WhatsApp window that closed on a real contact, with the template reply, and what the deploy buttons produce. On 2026-12-22, with `SENT_PROFILE_ID` set and an inheritable webhook, a WhatsApp text from the handset arrived by webhook and a reply reached DELIVERED, and a blocked send showed Sent's code and sentence. The live `npm run live:checklist` runs skipped the WhatsApp template reply on a closed window and the blocked send step. The offline Playwright specs `reply.spec.ts`, `seeded.spec.ts` and `blocked.spec.ts` cover the window and the reasons of blocked sends against the mock. The "you should see" column above describes what the code should do. Report what you see.
