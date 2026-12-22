'use client';

import { api } from '@/lib/client/api';
import { useAction } from '@/lib/client/hooks';

export function SignOutButton() {
  const logout = useAction();

  const signOut = async () => {
    const result = await logout.run(() => api('/api/session/logout', { method: 'POST' }));
    if (result.ok) window.location.href = '/sign-in';
  };

  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={logout.pending} onClick={signOut}>
      Sign out
    </button>
  );
}
