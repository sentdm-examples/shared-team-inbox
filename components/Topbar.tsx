'use client';

import { usePathname } from 'next/navigation';
import type { UserView } from '@/lib/client/types';
import { SignOutButton } from './SignOutButton';

function NavLink({ href, current, children }: { href: string; current: boolean; children: string }) {
  return (
    <a className="nav-link" href={href} aria-current={current ? 'page' : undefined}>
      {children}
    </a>
  );
}

export function Topbar({ name, sandbox, user, present = false }: { name: string; sandbox: boolean; user: UserView | null; present?: boolean }) {
  const path = usePathname();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
          <a href="/">{name}</a>
          {sandbox && (
            <span className="mode sandbox" role="status">
              Sandbox mode
            </span>
          )}
        </div>
        {user && (
          <div className="top-actions">
            <nav className="top-nav" aria-label="Main">
              <NavLink href="/inbox" current={path.startsWith('/inbox')}>
                Inbox
              </NavLink>
              <NavLink href="/team" current={path.startsWith('/team')}>
                Team
              </NavLink>
              {user.role === 'admin' && (
                <NavLink href="/setup" current={path.startsWith('/setup')}>
                  Setup
                </NavLink>
              )}
            </nav>
            <span className="who">
              {user.displayName}
              {present && <span className="role-chip">{user.role === 'admin' ? 'Admin' : 'Agent'}</span>}
            </span>
            <SignOutButton />
          </div>
        )}
      </div>
    </header>
  );
}
