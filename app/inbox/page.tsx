import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Empty } from '@/components/Feedback';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Inbox' };

export default async function InboxPage() {
  const { signedIn } = await staffSession();
  if (!signedIn) redirect('/sign-in?next=%2Finbox');
  return (
    <div className="pane-empty">
      <h1 className="sr-only">Inbox</h1>
      <Empty title="Select a thread">Pick a conversation from the list to read it and reply.</Empty>
    </div>
  );
}
