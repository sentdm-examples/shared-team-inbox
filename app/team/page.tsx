import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHead } from '@/components/Layout';
import { Shell } from '@/components/Shell';
import { TeamView } from '@/components/TeamView';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Team' };

export default async function TeamPage() {
  const { signedIn, user } = await staffSession();
  if (!signedIn || !user) redirect('/sign-in?next=%2Fteam');
  return (
    <Shell user={user}>
      <PageHead eyebrow="Team" title="People" lede={user.role === 'admin' ? 'Add people, change roles and reset passwords.' : 'The people who can use this inbox. An admin manages the list.'} />
      <TeamView me={user} />
    </Shell>
  );
}
