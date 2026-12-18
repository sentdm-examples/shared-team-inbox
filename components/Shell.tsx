'use client';

import { createContext, type ReactNode, useContext } from 'react';
import { useLoad } from '@/lib/client/hooks';
import type { PublicConfig, UserView } from '@/lib/client/types';
import { Topbar } from './Topbar';

const ConfigContext = createContext<PublicConfig | null>(null);
const UserContext = createContext<UserView | null>(null);

interface ShellProps {
  // The signed in person, read on the server. Null on the pages that need no session.
  user: UserView | null;
  // The inbox fills the window and scrolls inside its panes. Other pages use a centred column.
  wide?: boolean;
  children: ReactNode;
}

export function Shell({ user, wide = false, children }: ShellProps) {
  const { data } = useLoad<PublicConfig>('/api/config');
  const config = data;

  return (
    <ConfigContext.Provider value={config}>
      <UserContext.Provider value={user}>
        <div className={wide ? 'app app-fixed' : 'app'}>
          <a className="skip-link" href="#main">
            Skip to content
          </a>
          <Topbar name={config?.inboxName ?? 'Team inbox'} sandbox={config?.sandbox === true} user={user} />
          <main id="main" tabIndex={-1} className={wide ? 'workspace' : 'frame'}>
            {children}
          </main>
        </div>
      </UserContext.Provider>
    </ConfigContext.Provider>
  );
}

// The public settings, or null while they load.
export function useConfig(): PublicConfig | null {
  return useContext(ConfigContext);
}

// The signed in person, or null on a page without a session.
export function useMe(): UserView | null {
  return useContext(UserContext);
}
