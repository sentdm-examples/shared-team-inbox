import { formatDuration } from '@/lib/client/format';
import type { WhatsAppWindow } from '@/lib/client/types';

export function windowOpen(wa: WhatsAppWindow, now: number): boolean {
  return wa.open && new Date(wa.closesAt).getTime() > now;
}

export function WhatsAppBadge({ wa, now }: { wa: WhatsAppWindow; now: number }) {
  if (windowOpen(wa, now)) {
    return <span className="badge wa-open">WA {formatDuration(new Date(wa.closesAt).getTime() - now)} left</span>;
  }
  return <span className="badge wa-closed">WA closed</span>;
}

export function OptedOutBadge() {
  return <span className="badge bad">Opted out</span>;
}

export function BlockedBadge() {
  return <span className="badge bad">Blocked</span>;
}
