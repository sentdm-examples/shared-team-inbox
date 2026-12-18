import { PageHead, Section } from '@/components/Layout';
import { Shell } from '@/components/Shell';

export default function NotFound() {
  return (
    <Shell user={null}>
      <PageHead eyebrow="Not found" title="This page does not exist" lede="The address may be mistyped, or the page has moved." />
      <Section id="links" title="Where to go">
        <div className="head-actions">
          <a className="btn btn-primary" href="/inbox">
            Inbox
          </a>
          <a className="btn btn-ghost" href="/">
            Start page
          </a>
        </div>
      </Section>
    </Shell>
  );
}
