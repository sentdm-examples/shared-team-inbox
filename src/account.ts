import type { Config } from './config';
import type { Sent } from './sent';

// The id the events of this inbox carry as `payload.account_id`: the sender profile when SENT_PROFILE_ID is set, otherwise the
// organization the key belongs to. Learned once from GET /v3/me and kept, and never cached when the read fails.
export interface Account {
  id(): Promise<string>;
}

export function createAccount(deps: { config: Pick<Config, 'profileId'>; sent: Pick<Sent, 'me'> }): Account {
  let known = deps.config.profileId;
  let pending: Promise<string> | null = null;
  return {
    async id() {
      if (known) return known;
      pending ??= deps.sent
        .me()
        .then((me) => {
          if (!me.id) throw new Error('Sent did not say which account the API key belongs to.');
          known = me.id.toLowerCase();
          return known;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}
