import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ThreadPane } from '@/components/ThreadPane';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Thread' };

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { signedIn } = await staffSession();
  if (!signedIn) redirect(`/sign-in?next=${encodeURIComponent(`/inbox/${id}`)}`);
  return <ThreadPane id={id} />;
}
