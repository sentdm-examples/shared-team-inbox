import type { ReactNode } from 'react';
import { InboxFrame } from '@/components/InboxFrame';
import { Shell } from '@/components/Shell';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';

// The list pane lives here, so it stays mounted while the thread in the second pane changes. The pages redirect a signed out visit.
export default async function InboxLayout({ children }: { children: ReactNode }) {
  const { user } = await staffSession();
  return (
    <Shell user={user} wide>
      <InboxFrame>{children}</InboxFrame>
    </Shell>
  );
}
