import { Section } from '@/components/Layout';
import { RollLink } from '@/components/Roll';
import { Shell } from '@/components/Shell';
import { staffSession } from '@/src/next-auth';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const { signedIn, user } = await staffSession();
  return (
    <Shell user={signedIn ? user : null}>
      <section className="band pad stack">
        <p className="eyebrow">Open source example for Sent</p>
        <h1>One inbox for SMS, WhatsApp and RCS, shared by the whole team.</h1>
        <p className="lede" style={{ maxWidth: '62ch' }}>
          Every contact is one thread, whatever channel they write on. Your team assigns threads, replies on the right channel, keeps internal notes and sees at once when Sent could not deliver a message and why.
        </p>
        <div className="head-actions">
          {signedIn ? <RollLink className="btn-primary" text="Open the inbox" href="/inbox" /> : <RollLink className="btn-primary" text="Sign in" href="/sign-in" />}
        </div>
      </section>

      <Section id="how" title="How it works">
        <ol className="steps">
          <li>
            <strong>Messages arrive.</strong> Sent calls this app with a signed webhook for each inbound message and each delivery update. The app reads the conversation list from Sent as well, so nothing is missed.
          </li>
          <li>
            <strong>The team picks them up.</strong> Take a thread, hand it to a colleague, mark it done. Two people cannot answer the same thread by accident.
          </li>
          <li>
            <strong>Replies follow the channel rules.</strong> A WhatsApp thread allows free text for 24 hours after the contact wrote. After that, only an approved template goes out. The composer tells you which one applies.
          </li>
          <li>
            <strong>Failures explain themselves.</strong> A blocked or failed send shows Sent's reason code and what to do next. A contact who opted out cannot be messaged on any channel.
          </li>
        </ol>
      </Section>
    </Shell>
  );
}
