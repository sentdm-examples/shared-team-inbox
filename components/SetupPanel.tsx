'use client';

import { api } from '@/lib/client/api';
import { absoluteTime } from '@/lib/client/format';
import { useAction, useLoad } from '@/lib/client/hooks';
import type { SetupItem, SetupState, SetupView } from '@/lib/client/types';
import { CopyBox } from './CopyBox';
import { Empty, ErrorNote, Loading } from './Feedback';
import { Section } from './Layout';
import { Pill } from './Pill';

const ICON: Record<SetupState, string> = { done: '\u2713', todo: '\u2026', warn: '!' };
const STATE: Record<SetupState, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  done: { label: 'Done', tone: 'good' },
  todo: { label: 'To do', tone: 'bad' },
  warn: { label: 'Check', tone: 'warn' },
};

function Items({ items }: { items: SetupItem[] }) {
  return (
    <ol className="checks-list">
      {items.map((item) => (
        <li key={item.id} className={`check-item ${item.state}`} data-testid={`setup-${item.id}`}>
          <span className="check-icon" aria-hidden="true">
            {ICON[item.state]}
          </span>
          <div className="check-body">
            <div className="check-title">
              <strong>{item.label}</strong>
              <Pill text={STATE[item.state].label} tone={STATE[item.state].tone} />
            </div>
            <p className="muted">{item.detail}</p>
            {item.fix && (
              <p className="check-fix">
                <strong>Next step: </strong>
                <span>{item.fix}</span>
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function SetupPanel() {
  const setup = useLoad<SetupView>('/api/setup');
  const check = useAction();

  const checkAgain = async () => {
    const result = await check.run(() => api<SetupView>('/api/setup/refresh', { method: 'POST', body: {} }));
    if (result.ok) setup.setData(result.value);
  };

  const view = setup.data;
  return (
    <>
      <Section
        id="checks"
        title="Checks"
        actions={
          <button type="button" className="btn btn-ghost btn-sm" data-testid="setup-check" disabled={check.pending || view === null} onClick={() => void checkAgain()}>
            {check.pending ? 'Checking' : 'Check again'}
          </button>
        }
      >
        {setup.loading && <Loading label="Reading the setup" />}
        {!setup.loading && view === null && (
          <div className="stack">
            <ErrorNote error={setup.error} />
            <div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void setup.reload()}>
                Try again
              </button>
            </div>
          </div>
        )}
        {view && (
          <div className="stack">
            <ErrorNote error={check.error} />
            <Items items={view.items} />
            <dl className="details">
              <div>
                <dt>Mode</dt>
                <dd>{view.sandbox ? 'Sandbox, nothing is delivered' : 'Live'}</dd>
              </div>
              <div>
                <dt>Sent account</dt>
                <dd className="mono">{view.accountId ?? 'Not known yet'}</dd>
              </div>
              <div>
                <dt>Last read from Sent</dt>
                <dd>{view.lastSyncAt ? absoluteTime(view.lastSyncAt) : 'Not yet'}</dd>
              </div>
            </dl>
          </div>
        )}
      </Section>

      {view && (
        <>
          <Section id="webhook" title="Webhook address" hint="Add this address in the Sent dashboard as a webhook endpoint, subscribed to the message and contact events.">
            {view.webhookUrl ? <CopyBox value={view.webhookUrl} label="Webhook address" /> : <Empty title="No public address yet">Set PUBLIC_URL in .env to the address Sent can reach. The webhook address is built from it.</Empty>}
          </Section>

          <Section id="ignored" title="Ignored events" hint="Signed events for another Sent account. They were verified and not applied.">
            {view.ignoredEvents.length === 0 ? (
              <Empty title="Nothing was ignored">Events for another account would be listed here.</Empty>
            ) : (
              <div className="table-wrap">
                <table className="table" data-testid="ignored-events">
                  <thead>
                    <tr>
                      <th scope="col">When</th>
                      <th scope="col">Event</th>
                      <th scope="col">Account</th>
                      <th scope="col">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.ignoredEvents.map((event) => (
                      <tr key={`${event.at}-${event.event}-${event.accountId ?? ''}`}>
                        <td>{absoluteTime(event.at)}</td>
                        <td className="mono">{event.event}</td>
                        <td className="mono">{event.accountId ?? 'none'}</td>
                        <td className="reason">{event.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}
