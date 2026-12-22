import 'server-only';
import { cookies } from 'next/headers';
import type { UserView } from '../lib/client/types';
import { getRuntime } from './runtime';
import { SESSION_COOKIE } from './sessions';
import { userView } from './views';

// Used by server components to decide what to render or where to redirect. Mirrors the check the API makes on every request.
export async function staffSession(): Promise<{ signedIn: boolean; user: UserView | null }> {
  const { sessions, store } = await getRuntime();
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  const claims = sessions.read(value ? `${SESSION_COOKIE}=${value}` : null, Date.now());
  const user = claims ? await store.getUser(claims.userId) : null;
  return user?.active && user.tokenVersion === claims?.tokenVersion ? { signedIn: true, user: userView(user) } : { signedIn: false, user: null };
}
