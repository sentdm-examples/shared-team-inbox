# How do I verify a signed Sent webhook and skip duplicate events?

Verify the signature over the raw bytes of the body, reject a timestamp more than 5 minutes from your clock, and record the `webhook-id` in the same database transaction as the changes the event causes. A repeated id is acknowledged with a 2xx and not applied twice.

## The three checks, in order

First, the headers. Sent sends the Standard Webhooks headers `webhook-id`, `webhook-timestamp` and `webhook-signature`. A request without them gets a 400. The older `X-Webhook-*` set is also read.

Second, the signature. It is a version prefix plus the base64 HMAC-SHA256 of `webhook-id.webhook-timestamp.body`, computed with the decoded signing secret and compared in constant time. The body must be the raw bytes. Parsing the JSON first and signing the re-encoded text fails.

Third, the replay window. A timestamp more than 300 seconds from the clock fails, so a captured request is useless later.

## Skipping duplicates

The `webhook-id` goes into the `seen_events` table in the same transaction as the writes the event causes. If the id is already there, the event is a duplicate and is acknowledged and not applied. If a write fails, the transaction rolls back and the claim goes with it, so a retry is applied. Claims are kept for 30 days.

## Rotating the signing secret

`SENT_DM_WEBHOOK_SECRET` can list more than one secret, separated by commas, so a new one can be added before the old one is removed.

## Where it is in the code

`src/signature.ts` holds the signature and the replay window, and `src/webhook.ts` holds the account check, the duplicate claim and the apply step. [Security](security.md) lists the rest of the endpoint's defenses, and [architecture](architecture.md) walks through one request. Retries by Sent of a failed delivery were not observed ([limitations](limitations.md)).
