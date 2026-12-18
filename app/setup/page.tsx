import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHead } from '@/components/Layout';
import { SetupPanel } from '@/components/SetupPanel';
import { Shell } from '@/components/Shell';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Setup' };

export default async function SetupPage() {
  const { signedIn, user } = await staffSession();
  if (!signedIn || !user) redirect('/sign-in?next=%2Fsetup');
  if (user.role !== 'admin') redirect('/inbox');
  return (
    <Shell user={user}>
      <PageHead eyebrow="Setup" title="Is everything connected?" lede="These checks read your configuration and your Sent account. Fix the open items so new messages arrive and replies go out." />
      <SetupPanel />
    </Shell>
  );
}
