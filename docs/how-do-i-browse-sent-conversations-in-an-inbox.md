# How do I browse Sent conversations in an inbox?

Read `GET /v3/conversations` page by page and group the messages yourself. Despite its name, that endpoint does not return conversations. It returns a flat list of messages, newest first, and each message carries the `phone`, `contact_id` and `customer_id` you need to group them into threads. This page shows the shape of the answer, how this inbox turns it into threads, and how to compute the conversation id for `GET /v3/conversations/{id}`.

## What the endpoint returns

Sent's [Two-Way Messaging reference](https://docs.sent.dm/reference/two-way-messaging) describes `GET /v3/conversations?page=1&page_size=20` as "a paginated list of your messages across all conversations, ordered by created date, most recent first". Both `page` and `page_size` are required, `page_size` is 1 to 100, and an organization key can add an `x-profile-id` header to scope the read to one sender profile.

I read it on 2026-12-18 with a demo account (read only, nothing was sent). The account had 197 messages with 27 contacts, which came back as 2 pages of up to 100. The `data` object has `messages` and `pagination`:

```json
{
  "page": 1,
  "page_size": 100,
  "total_count": 197,
  "total_pages": 2,
  "has_more": true,
  "cursors": null
}
```

The fields seen on a message:

| Field | Notes |
| --- | --- |
| `id`, `customer_id`, `contact_id` | UUIDs. The last two are what a thread is keyed on. |
| `phone`, `phone_international`, `region_code` | The contact's number, in E.164 and in display form, and the region. |
| `channel` | `sms`, `whatsapp`, or `auto` for a send that was stopped before a channel was picked. |
| `direction` | `INBOUND` or `OUTBOUND`. |
| `status` | `DELIVERED`, `RECEIVED`, `READ` and others. |
| `message_body` | `content`, plus `header`, `footer`, `buttons`, `subject`, `media`, `headerMedia`. |
| `template_id`, `template_name`, `template_category` | Set when a template was used. |
| `created_at`, `price`, `parent_message_id`, `events` | Time, price and links. `events` was `null` on every message read. |
| `reason_code`, `reason` | Present only on failed or blocked messages: 5 of the 197. The keys are absent on the others. |

The documentation also lists `mms` and `rcs` as channels. The account I read had no message on those, so I did not see them.

## Turn the list into threads

Group by the phone number, or by `contact_id` when you want Sent's own notion of a contact. This inbox groups by phone number in E.164: one number is one person to the staff, whatever the channel, and a message whose `contact_id` is missing can still be placed. Within a group, sort oldest first for display.

```ts
import SentDm from '@sentdm/sentdm';

const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY });

const threads = new Map<string, { contactId: string | null; messages: unknown[] }>();

for (let page = 1; ; page++) {
  const result = await client.conversations.list({ page, page_size: 100 });
  for (const message of result.data.messages ?? []) {
    const thread = threads.get(message.phone) ?? { contactId: message.contact_id ?? null, messages: [] };
    thread.messages.push(message);
    threads.set(message.phone, thread);
  }
  if (result.data.pagination?.has_more !== true) break;
}
```

A real inbox needs three more things, and this repository does them in `src/sync.ts` and `src/sql-store.ts`:

- Store what you read, so you do not read the whole history on every page view. Newest first means a read can stop at the first page that held nothing new.
- Apply webhooks to the same store. A `message.received` event arrives seconds after the message, and the list only catches up on the next read. Use one write function for both, as [the architecture](architecture.md) describes.
- Cap the work. `SYNC_MAX_PAGES` (5 by default) bounds one read to 500 messages, so a very old status is not refreshed once it leaves that window. [Limitations](limitations.md) lists this.

## Read one conversation

`GET /v3/conversations/{id}` returns the messages of one contact across every channel. The id is not a field of the list. It is a version 5 UUID that you compute:

| Input | Value |
| --- | --- |
| Namespace | `9f4e6a2c-0b1d-4c3e-8a5f-2d7e6c1b0a99` |
| Name | `{customer_id}:{contact_id}`, both lowercase, customer id first |
| Algorithm | SHA-1 name based UUID, version 5 |

`conversationIdFor` in [`src/conversation-id.ts`](../src/conversation-id.ts) does this with `node:crypto`:

```ts
import { conversationIdFor } from '../src/conversation-id';

const first = result.data.messages![0]!;
const id = conversationIdFor(first.customer_id!, first.contact_id!);
const page = await client.conversations.listMessages(id!, { page: 1, page_size: 100 });
```

I checked this on 2026-12-18: for one contact of the demo account, the id computed this way returned from `GET /v3/conversations/{id}` the same 5 messages that contact had in the flat list. One contact, not all 27, so the check shows the derivation is right and not that every id was tried.

The thread's Refresh button in this inbox uses this call, to bring one contact up to date without reading the whole list. It filters the answer to the thread's phone number before storing it.

## What to watch for

- The list covers the whole account, or one sender profile with `x-profile-id`. It has no filter by contact, so reading one person's history means the conversation endpoint.
- Messages from the same number on different channels share a `contact_id`, which is why one thread can show SMS and WhatsApp together.
- Text from a contact is untrusted. Remove control and bidirectional characters, and show it as text, never as HTML. This inbox does that in `cleanText` in `src/sent.ts`.
