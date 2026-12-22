# How do I show why a message was blocked?

Read `reason_code` and `reason` from the status event or from the message itself, and show them next to the message. Sent accepts a send with `202` even when it will not deliver it, so the refusal arrives afterwards as a `message.blocked`, `message.failed` or `message.filtered` event, with a code and a sentence. This page says which is which, which codes this inbox explains, and how its blocked indicator is worked out.

## Three events, three meanings

| Event | Status | Meaning |
| --- | --- | --- |
| `message.blocked` | `BLOCKED` | A precondition stopped the send: balance, an onboarding quota, a template that is not approved, or free text to a contact with no open conversation (`CONVERSATION_TEMPLATE_REQUIRED`). |
| `message.failed` | `FAILED` | The send was tried and failed, for example free text pinned to WhatsApp outside the 24 hour window (`WHATSAPP_TEMPLATE_REQUIRED`), or a routing error. |
| `message.filtered` | `FILTERED` | Sent withheld the message, for example because the recipient opted out (`BUSINESS_004`). |

All outbound status events share one payload: `message_id`, `message_status`, `channel`, `outbound_number` (the recipient), `body`, and, on a refusal, `reason_code` and `reason`. The same two keys appear on the message in `GET /v3/conversations`, and are absent when nothing went wrong. Source: Sent's [event types](https://docs.sent.dm/start/webhooks/event-types) and [Two-Way Messaging reference](https://docs.sent.dm/reference/two-way-messaging), read on 2026-12-18.

## The codes this inbox explains

`REASON_HELP` in [`src/errors.ts`](../src/errors.ts) holds one sentence of advice for each code the app has a source for. The code and Sent's own `reason` are always shown. The advice is added when the code is known:

| Code | Advice shown |
| --- | --- |
| `WHATSAPP_TEMPLATE_REQUIRED` | WhatsApp only allows free text within 24 hours of the contact's last WhatsApp message. Send an approved template, or wait until the contact writes again. |
| `CONVERSATION_TEMPLATE_REQUIRED` | The contact has not replied and no approved template went out in the last 7 days. Send an approved template to open the conversation. |
| `BUSINESS_004` | The contact opted out or is on a suppression list. Sent will not deliver to them until they send START. |
| `BUSINESS_003` | The account balance is too low to send. |
| `BUSINESS_020` | The account has reached its onboarding message limit. |
| `BUSINESS_029` | A sender number named in the send is not an active sender on the account. |
| `BUSINESS_032` | Sending is paused because the account has no payment method. |
| `DELIVERY_001` | An internal routing or processing error, or content the network could not accept. Try again, or send a template. |
| `DELIVERY_003` | No route is set up for this destination on this channel. |

An unknown code is shown as it came, with Sent's reason and no advice. Add new codes only from Sent's error catalog or from an observed event.

## An example that was observed

On 2026-12-18 the demo account's history held a `FAILED` WhatsApp message with `reason_code` `WHATSAPP_TEMPLATE_REQUIRED`. Sent's reason text on it was "Only a template message can be sent outside the 24-hour customer service window". That is the message the inbox shows in its red banner above the thread, with the advice from the table. The same history had 5 messages with a `reason_code` in all: that one, three `FAILED` SMS messages with `DELIVERY_001` and one with `DELIVERY_003`. It also had 4 messages with the status `BLOCKED` and no `reason_code` at all, so a blocked message does not always say why, and the inbox then shows the status alone. This was a read of existing history. This repository did not cause any of it, and it did not receive the events live.

## How the thread's blocked indicator is derived

Nothing marks a thread blocked by hand. When a thread is recomputed (see [the architecture](architecture.md)), `src/sql-store.ts` looks at the latest outbound message of the thread:

- If its status is `BLOCKED`, `FAILED` or `FILTERED`, and it is not the message someone dismissed, the thread gets a blocked indicator with that message's status, code, reason and time.
- If a later outbound message exists in any other status, the indicator clears by itself, because the latest outbound message is no longer a refusal.
- Mark handled hides the indicator for that one message. A later refusal shows it again.

The list filter Blocked shows open threads with an indicator, and its count sits next to it. Status moves forward only, so a `BLOCKED` message does not become `SENT` here, even if Sent later reroutes it. [Limitations](limitations.md) lists this.

## Show it yourself

```ts
const refused = ['BLOCKED', 'FAILED', 'FILTERED'];
const last = messages.filter((m) => m.direction === 'OUTBOUND').at(-1);
if (last && refused.includes(last.status)) {
  console.log(last.reason_code, last.reason);
}
```

Here `messages` is the thread sorted oldest first, as in [How do I browse Sent conversations in an inbox?](how-do-i-browse-sent-conversations-in-an-inbox.md). A real blocked send, sent from this repository to a real number, was not run. The offline mock produces `CONVERSATION_TEMPLATE_REQUIRED`, `WHATSAPP_TEMPLATE_REQUIRED` and `BUSINESS_004` from the documented rules, which is how the indicator is tested.
