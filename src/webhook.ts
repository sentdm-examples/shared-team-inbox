import type { Account } from './account';
import type { Config } from './config';
import { HttpError, json, readBytes } from './http';
import { applyMessageEvent, parseMessageEvent } from './ingest';
import { verifySignature, webhookHeaders } from './signature';
import type { Store } from './store';

// The endpoint Sent posts message and contact events to. The handler answers 200 for anything it applied, already had or chose to
// ignore, because an error status makes Sent retry and, when deliveries keep failing, can turn the webhook off. Only a failure to
// store an event answers 500, so that Sent delivers it again. Events of another account (an inheritable webhook also delivers the events
// of the organization's sender profiles) are kept in a short list and not applied.

export interface WebhookDeps {
  store: Store;
  account: Account;
  config: Pick<Config, 'webhookSecrets'>;
  now: () => number;
}

export function createWebhook(deps: WebhookDeps): (req: Request) => Promise<Response> {
  const { store, account, config, now } = deps;

  return async (req) => {
    if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, { allow: 'POST' });
    if (config.webhookSecrets.length === 0) return json({ error: 'The webhook secret is not configured.' }, 503);
    let raw: Buffer;
    try {
      raw = await readBytes(req);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      throw err;
    }
    const headers = webhookHeaders(req.headers);
    if (!headers) return json({ error: 'The signature headers are missing.' }, 400);
    if (!verifySignature(raw, headers, config.webhookSecrets, now() / 1000)) return json({ error: 'Invalid signature' }, 401);

    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return json({ ok: true, ignored: 'not json' });
    }
    const at = new Date(now());
    const event = parseMessageEvent(body, at);
    if (!event) return json({ ok: true, ignored: 'not a message or consent event this app uses' });

    // The account id names whose event it is. Nothing else in the body does.
    const own = await account.id();
    if (event.accountId?.toLowerCase() !== own) {
      await store.recordUnattributed({
        eventId: headers.eventId,
        accountId: event.accountId,
        event: event.event,
        receivedAt: at.toISOString(),
        reason: event.accountId ? 'the event belongs to another account' : 'the event names no account',
        body: raw.toString('utf8'),
      });
      return json({ ok: true, ignored: 'another account' });
    }

    // The claim and the writes share one transaction: when a write fails the claim is released and Sent's retry is applied.
    const outcome = await store.atomically(async (ops) => {
      if (!(await ops.claimEvent(headers.eventId, at.toISOString()))) return 'duplicate';
      return applyMessageEvent(ops, event);
    });
    return json(outcome === 'duplicate' ? { ok: true, duplicate: true } : { ok: true, applied: true });
  };
}
