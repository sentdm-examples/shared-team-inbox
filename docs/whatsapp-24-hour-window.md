# How does the WhatsApp 24 hour window work in a shared inbox?

WhatsApp lets a business send free text only while a customer conversation window is open. The window is 24 hours long, it starts when the contact sends a WhatsApp message, and each new message from the contact starts a new 24 hours. Outside it, only an approved template can be sent, and a template does not reopen the window. A shared inbox is where this bites: a teammate who answers the next morning is often outside it. This inbox computes the window from the stored messages, shows it on the thread, and offers the right kind of reply.

## The rule

Sent's [Two-Way Conversations](https://docs.sent.dm/start/guides/two-way-conversations) guide (read on 2026-12-18) describes two separate rules, and which one applies depends on the channel of the send.

| | Sent's conversation rule | Meta's WhatsApp window |
| --- | --- | --- |
| Applies to | SMS, RCS, and auto-detect (`channel` omitted or `["sent"]`) | Sends pinned to `channel: "whatsapp"` |
| Free text allowed when | The contact has ever replied, on any channel | The contact messaged you on WhatsApp in the last 24 hours |
| If the contact never replied | An approved template sent in the last 7 days, on any channel | Not applicable: only an inbound message opens the window |
| Does not count | Your own free text, an inbound opt-out keyword, the opt-out confirmation you send back | An outbound template of any kind |
| Error when shut | `CONVERSATION_TEMPLATE_REQUIRED`, status `BLOCKED` | `WHATSAPP_TEMPLATE_REQUIRED`, status `FAILED` |

Neither is an HTTP error. Sent accepts the send with `202` and the outcome lands on the message, so a closed window shows up as an event after the fact.

## How this app computes the indicator

[`src/windows.ts`](../src/windows.ts) works from facts that [`src/sql-store.ts`](../src/sql-store.ts) recomputes for a thread whenever a message is recorded:

- `last_whatsapp_inbound_at` is the time of the newest inbound message with channel `whatsapp` whose whole trimmed text is not an opt-out keyword. The default keywords are `STOP`, `CANCEL`, `UNSUBSCRIBE`, `QUIT` and `END`, compared without case.
- The window closes 24 hours after that time (`whatsappWindow`). While it is open the thread shows "WhatsApp window open, closes in" with the countdown, which the browser keeps current every few seconds. After it, the thread says "WhatsApp window closed since" and the time, and says only a template can be sent on WhatsApp.
- A contact with no inbound WhatsApp message has no window. The thread says the contact has not written on WhatsApp.
- The time of the message is the time Sent reports (`received_at` on `message.received`, `created_at` on a read of `GET /v3/conversations`), not the time this app noticed it.

What the composer offers, per channel the thread used, plus Auto (`gateFor`):

| Situation | WhatsApp | SMS, RCS, Auto |
| --- | --- | --- |
| Contact opted out | Nothing | Nothing |
| Window open | Free text, until the time shown | Not relevant |
| Window closed or no WhatsApp message | Template only | Not relevant |
| Contact has replied before | Not relevant | Free text |
| Never replied, template in the last 7 days | Not relevant | Free text until 7 days after the template |
| Never replied, no recent template | Not relevant | Template only |

A template that was refused (status `FAILED`, `BLOCKED`, `FILTERED` or `CANCELLED`) or only simulated in sandbox mode does not start the 7 days.

## Why a template never reopens it

Meta opens the window only for the contact's message. This app follows that: a template you send changes nothing on the WhatsApp indicator. It does count for the SMS and RCS rule, so after a template on a thread whose contact never replied, SMS free text is offered for 7 days. A reply from the contact on any channel then keeps SMS and RCS open for good, but a reply from last month leaves the WhatsApp window shut, because Meta wants a recent one.

## Auto and the reroute

If you leave the channel on Auto, Sent treats WhatsApp as unreachable while Meta's window is closed and falls back to RCS or SMS, so the message goes out on Sent's rule. A send pinned to WhatsApp has no fallback and fails with `WHATSAPP_TEMPLATE_REQUIRED`. The Auto gate here uses Sent's rule, so it can offer free text where WhatsApp would refuse it. If Sent reroutes a message, this app stores the channel Sent reports on the later events.

## Known limits of the rule here

- Custom opt-out keywords set in the Sent dashboard are not known to the rule. A contact who sends one is treated as having replied. Contact consent events (`contact.opt_out`) still mark the contact as opted out.
- The window is computed from messages this app has stored. A message older than the read window of `GET /v3/conversations` (`SYNC_MAX_PAGES` pages of 100) is not seen, and a message that never arrived by webhook shows up only on the next read.
- The gate is advice. Sent decides in the end, and a refused send shows as the blocked indicator with Sent's reason ([How do I show why a message was blocked?](how-do-i-show-why-a-message-was-blocked.md)).
- Meta can change its rules, and Sent can refuse a send that this app offers.

## What was and was not observed

The rule is from Sent's documentation. The offline mock applies the same documented rules, and `tests/inbox.test.ts` covers the boundaries (23 hours 59 minutes is free text, 24 hours 1 minute is template only), the reset by a new inbound message, and that a template never opens the window. Against a real account on 2026-12-18 I only read history: it contained one `FAILED` WhatsApp message with `WHATSAPP_TEMPLATE_REQUIRED`, which agrees with the rule, but the window computed here was not compared with a real window, and no WhatsApp message was sent or received by this repository.
