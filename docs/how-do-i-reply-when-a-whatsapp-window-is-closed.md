# How do I reply when a WhatsApp window is closed?

Send an approved template. A template is the only free path outside Meta's 24 hour window: take one from `GET /v3/templates`, fill its variables, and send it with `POST /v3/messages` and `template: { id, parameters }`. Free text on WhatsApp is refused until the contact writes again. A template does not reopen the window. Only the contact's next WhatsApp message does.

## The steps

1. List the approved templates: `GET /v3/templates`. Keep the ones with status `APPROVED` and `WHATSAPP` in `channels`. Each has `id`, `name`, `category`, `language`, `variables` (the variable names) and a definition with the text per channel, where a variable appears as `{{0:variable}}` with its name in the `variables` array of that channel.
2. Fill every variable with one line of text. Sent refuses a value with a line break, a tab or more than four spaces in a row (`VALIDATION_008`), so this inbox refuses them before sending.
3. Send it:

```ts
const response = await client.messages.send({
  to: ['+12125550142'],
  channel: ['whatsapp'],
  template: { id: templateId, parameters: { customer_name: 'Maria', appointment_time: 'Tuesday at 10:00 AM' } },
  'Idempotency-Key': requestId,
});
```

4. Sent answers `202` with the message id even when the send is later refused. The outcome arrives as status events (`message.queued`, `message.sent`, `message.delivered`, `message.read`, or `message.failed` and `message.blocked` with a `reason_code`). Do not treat `202` as delivered.

The `to` number above is a fictional one. In this repository `src/sent.ts` builds exactly this request and sets `sandbox` from `SENT_SANDBOX`.

## What this inbox does

- When the gate for WhatsApp says the window is closed, the composer shows the template form instead of the text box, with the reason and when the window closed. The person picks a template (the list is read from Sent and cached for 5 minutes), fills one field per variable, sees a preview and sends.
- The server checks too. `POST /api/threads/:id/reply` answers 409 `template_required` for free text into a closed window, and `POST /api/threads/:id/reply-template` accepts a template when the contact has not opted out.
- The reply is stored as a message with the template's name. It does not change the WhatsApp window indicator, because the indicator is computed from the contact's inbound messages only.
- When the contact answers, `message.received` arrives, the window opens for 24 hours and the composer offers free text again.

## What a template does and does not do

| A template | Effect |
| --- | --- |
| Sent on WhatsApp outside the window | Goes out as an approved template message. It can be sent at any time to a contact who has not opted out. |
| Reopens the 24 hour window | No. Only an inbound WhatsApp message from the contact does. |
| Counts for Sent's conversation rule on SMS and RCS | Yes: an approved template in the last 7 days lets you send free text to a contact who never replied, on SMS, RCS and auto. |
| Costs | Not checked. Template messages are charged by WhatsApp and Sent, and I did not read the prices. |

This follows Sent's [Two-Way Conversations](https://docs.sent.dm/start/guides/two-way-conversations) guide, read on 2026-12-18. Template sends were read from the docs and the mock. A real template send to a real WhatsApp number was not run from this repository. [Limitations](limitations.md) says so, and [the window page](whatsapp-24-hour-window.md) explains the rule.

## If you leave the channel on Auto

On a send with `channel` omitted, Sent treats WhatsApp as unreachable while the window is closed and falls back to RCS or SMS, so free text can still go out if Sent's own rule is met. A send pinned to WhatsApp has nowhere to fall back to and fails with `WHATSAPP_TEMPLATE_REQUIRED`. The inbox lets a person choose either.
