import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHead, Section } from '@/components/Layout';
import { Shell } from '@/components/Shell';
import { SignInForm } from '@/components/SignInForm';
import { safeNext } from '@/lib/client/guide';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ expired?: string; next?: string }> }) {
  const { expired, next } = await searchParams;
  const { signedIn } = await staffSession();
  if (signedIn) redirect(safeNext(next));
  return (
    <Shell user={null}>
      <PageHead eyebrow="Team inbox" title="Sign in" lede="Use the username and password an admin gave you." />
      <Section id="sign-in" title="Your account">
        <SignInForm expired={expired === '1'} {...(next !== undefined && { next })} />
      </Section>
    </Shell>
  );
}
