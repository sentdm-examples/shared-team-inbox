import type { SetupItem, SetupView } from '../lib/client/types';
import type { Account } from './account';
import { type Config, webhookUrlFor } from './config';
import { errorMessage, explainSentError } from './errors';
import type { Sent, SentWebhook } from './sent';
import type { Store } from './store';
import type { Syncer } from './sync';

const WEBHOOK_CACHE_MS = 60_000;
const UNATTRIBUTED_SHOWN = 20;

// The checks behind the setup page: what is configured, whether Sent can reach this app, and what the last read of Sent said.
export interface Setup {
  read(options?: { fresh?: boolean }): Promise<SetupView>;
}

export function createSetup(deps: { sent: Sent; account: Account; store: Store; syncer: Syncer; config: Config; now: () => number }): Setup {
  const { sent, account, store, syncer, config, now } = deps;
  let cache: { at: number; view: SetupView } | null = null;

  const problem = (err: unknown) => explainSentError(err)?.message ?? errorMessage(err);

  async function build(): Promise<SetupView> {
    const items: SetupItem[] = [];
    const webhookUrl = config.publicBaseUrl ? webhookUrlFor(config.publicBaseUrl) : null;

    items.push(
      config.sentApiKeySet
        ? { id: 'api_key', label: 'Sent API key', state: 'done', detail: 'SENT_DM_API_KEY is set. It stays on the server.' }
        : { id: 'api_key', label: 'Sent API key', state: 'todo', detail: 'SENT_DM_API_KEY is not set.', fix: 'Create a key at https://app.sent.dm/dashboard/api-keys and set SENT_DM_API_KEY.' },
    );

    let accountId: string | null = null;
    // A key of the organization sees the organization. When the organization has sender profiles, the messages of a number that belongs to a profile are recorded
    // inside that profile, so a read at organization level does not list them and a webhook gets their events only when it is inheritable.
    let profileCount = 0;
    try {
      accountId = await account.id();
      if (!config.profileId) profileCount = (await sent.me()).profiles;
      items.push(
        profileCount > 0
          ? {
              id: 'account',
              label: 'Sent account',
              state: 'warn',
              detail: `Reading and sending as the organization ${accountId}, which has ${profileCount} sender profiles. A WhatsApp number or an SMS number that belongs to a profile records its messages inside that profile, so they do not appear in a read at organization level.`,
              fix: 'Set SENT_PROFILE_ID to the id of the profile that owns your number (GET /v3/me lists the profiles), and restart the app.',
            }
          : {
              id: 'account',
              label: 'Sent account',
              state: 'done',
              detail: config.profileId ? `Reading and sending as the sender profile ${accountId}.` : `Reading and sending as the organization ${accountId}.`,
            },
      );
    } catch (err) {
      items.push({ id: 'account', label: 'Sent account', state: 'todo', detail: `Could not read the account from Sent: ${problem(err)}`, fix: 'Check SENT_DM_API_KEY, and SENT_BASE_URL if you set it.' });
    }

    items.push(
      config.webhookSecrets.length > 0
        ? { id: 'webhook_secret', label: 'Webhook signing secret', state: 'done', detail: 'SENT_DM_WEBHOOK_SECRET is set, so signed events are accepted.' }
        : {
            id: 'webhook_secret',
            label: 'Webhook signing secret',
            state: 'todo',
            detail: 'SENT_DM_WEBHOOK_SECRET is not set, so every webhook is rejected with 503. The inbox still fills when you press Refresh from Sent.',
            fix: 'Register the webhook (npm run setup:webhook -- https://your-address --write-env) and put the secret it prints into the environment.',
          },
    );

    items.push(
      webhookUrl
        ? { id: 'public_url', label: 'Public address', state: 'done', detail: `Sent should post to ${webhookUrl}.` }
        : { id: 'public_url', label: 'Public address', state: 'warn', detail: 'PUBLIC_BASE_URL is not set, so this page cannot name the address that Sent should post to.', fix: 'Set PUBLIC_BASE_URL to the https address of this app.' },
    );

    items.push(await webhookItem(webhookUrl, profileCount));

    const lastSyncAt = await syncer.lastSyncAt();
    const lastError = await syncer.lastError();
    items.push(
      lastError
        ? { id: 'sync', label: 'Reading conversations', state: 'warn', detail: `The last read of GET /v3/conversations failed: ${lastError}` }
        : lastSyncAt
          ? { id: 'sync', label: 'Reading conversations', state: 'done', detail: `GET /v3/conversations was last read at ${lastSyncAt}.` }
          : { id: 'sync', label: 'Reading conversations', state: 'todo', detail: 'GET /v3/conversations has not been read yet.', fix: 'Open the inbox, or press Refresh from Sent.' },
    );

    const ignored = (await store.listUnattributed(UNATTRIBUTED_SHOWN)).map((event) => ({ at: event.receivedAt, event: event.event, accountId: event.accountId, reason: event.reason }));
    return { items, sandbox: config.sandbox, accountId, webhookUrl, lastSyncAt, ignoredEvents: ignored };
  }

  async function webhookItem(webhookUrl: string | null, profileCount: number): Promise<SetupItem> {
    const base = { id: 'webhook' as const, label: 'Webhook at Sent' };
    if (!webhookUrl) return { ...base, state: 'todo', detail: 'Without a public address there is no webhook address to look for.', fix: 'Set PUBLIC_BASE_URL first.' };
    let hooks: SentWebhook[];
    try {
      hooks = await sent.listWebhooks();
    } catch (err) {
      return { ...base, state: 'warn', detail: `Could not read the webhooks from Sent: ${problem(err)}` };
    }
    const mine = hooks.find((hook) => hook.url === webhookUrl);
    if (!mine) {
      return { ...base, state: 'todo', detail: `No webhook of the account posts to ${webhookUrl}.`, fix: `Run: npm run setup:webhook -- ${config.publicBaseUrl} --write-env` };
    }
    if (!mine.active) return { ...base, state: 'warn', detail: 'The webhook exists and is turned off. Sent turns a webhook off after an hour of failed deliveries.', fix: 'Turn it on in the Sent dashboard once this app answers.' };
    const wantsMessages = mine.eventTypes.includes('message');
    const wantsContact = mine.eventTypes.includes('contact');
    if (!wantsMessages) return { ...base, state: 'warn', detail: 'The webhook does not subscribe to message events, so replies do not arrive.', fix: 'Add the message event type in the Sent dashboard.' };
    if (!wantsContact) return { ...base, state: 'warn', detail: 'The webhook subscribes to message events but not contact events, so an opt-out shows only after Refresh this thread.', fix: 'Add the contact event type in the Sent dashboard.' };
    if (profileCount > 0 && !mine.inheritable) {
      return {
        ...base,
        state: 'warn',
        detail: `The organization has ${profileCount} sender profiles and this webhook is not inheritable, so the events of the profiles, such as a WhatsApp text from a customer, do not reach it.`,
        fix: `Register an inheritable webhook: npm run setup:webhook -- ${config.publicBaseUrl} --inheritable --write-env`,
      };
    }
    return { ...base, state: 'done', detail: `Active, subscribed to ${mine.eventTypes.join(' and ')} events${mine.failures > 0 ? `, ${mine.failures} failed deliveries in a row` : ''}.` };
  }

  return {
    async read(options = {}) {
      if (!options.fresh && cache && now() - cache.at < WEBHOOK_CACHE_MS) return cache.view;
      const view = await build();
      cache = { at: now(), view };
      return view;
    },
  };
}
