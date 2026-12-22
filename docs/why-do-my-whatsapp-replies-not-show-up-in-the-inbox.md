# Why do my WhatsApp replies not show up in the inbox?

Because the number that receives them belongs to a child sender profile, and the inbox is reading the organization. Sent records an inbound WhatsApp message inside the profile that owns the number. A read of `GET /v3/conversations` at organization level does not list it, and a webhook registered on the organization receives its events only when the webhook is inheritable. Setting `SENT_PROFILE_ID` and registering an inheritable webhook fixes both.

## What goes wrong

An organization on Sent can have child sender profiles. Each profile owns its channels, so a WhatsApp number or an SMS number can belong to a profile and not to the organization. With a key of the organization and no `SENT_PROFILE_ID`, this inbox reads and sends as the organization:

- `GET /v3/conversations` lists the messages of the organization. The messages of a number that a profile owns are held inside that profile and are not in the list.
- A webhook created on the organization receives the events of the organization. It receives the events of a profile only when it was created as inheritable.

Outbound messages can still work, which makes the problem look like a missing reply and not like a setup problem. On 2026-12-21 a template went out over WhatsApp and was delivered, while the handset's WhatsApp texts to the same number did not appear at organization level.

## The fix

1. Find the profile that owns your number. `GET /v3/me` with the organization key lists the profiles, and the profile that holds the WhatsApp number is the one to use.
2. Put its id in `SENT_PROFILE_ID` in `.env` and restart the app. Every request then carries it as the `x-profile-id` header, so the inbox reads and sends as that profile.
3. Register an inheritable webhook, so the events of the profiles reach the app:

```bash
npm run setup:webhook -- https://your-public-url --inheritable --write-env
```

The app applies an event only when its `payload.account_id` is the account the inbox serves. With `SENT_PROFILE_ID` set, that is the profile, so events of other profiles that an inheritable webhook also delivers are stored aside and not applied (the setup page lists them under ignored events).

## What the setup page shows

When the key belongs to an organization that has sender profiles, the setup page shows two warnings:

- Under Sent account: the organization has N sender profiles, with the advice to set `SENT_PROFILE_ID`.
- Under Webhook at Sent: the webhook is not inheritable, so the events of the profiles do not reach it, with the `--inheritable` command to run.

With `SENT_PROFILE_ID` set and an inheritable webhook, the setup page shows every item done.

## What was observed

On 2026-12-22 a guided run (a Chrome window driven by Playwright, the real Sent test account, one real handset, sandbox off, the app on this branch with `SENT_PROFILE_ID` set and an inheritable webhook) showed the fix working:

- A WhatsApp text from the handset appeared in the inbox without a refresh. It arrived as a signed `message.received` webhook for the channel whatsapp and the app answered 200. The thread was unread and showed the WhatsApp window open, and Sent held the same message in the conversations of the profile.
- A reply typed in the inbox went out on WhatsApp. The webhooks `message.queued`, `message.routed`, `message.sent` and `message.delivered` arrived and the status moved from QUEUED to SENT to DELIVERED. The owner confirmed in chat that the reply arrived on the phone in WhatsApp; the harness confirmation prompt itself timed out. There is no screenshot or log of the phone.
- The STOP, START and SMS to the profile's number steps were not run on 2026-12-22. The 2026-12-21 run covers STOP and START by SMS.

See also [How does the WhatsApp 24 hour window work in a shared inbox?](whatsapp-24-hour-window.md), [How do I browse Sent conversations in an inbox?](how-do-i-browse-sent-conversations-in-an-inbox.md) and the [FAQ](faq.md).
