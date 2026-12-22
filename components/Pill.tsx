import { CHANNEL_LABEL, STATUS, type Tone } from '@/lib/client/format';
import type { Channel, MessageStatus } from '@/lib/client/types';

export function Pill({ text, tone = '' }: { text: string; tone?: Tone }) {
  return <span className={`pill ${tone}`.trim()}>{text}</span>;
}

export function StatusPill({ status }: { status: MessageStatus }) {
  const { label, tone } = STATUS[status];
  return <Pill text={label} tone={tone} />;
}

export function ChannelChip({ channel }: { channel: Channel }) {
  return <span className={`chan chan-${channel}`}>{CHANNEL_LABEL[channel]}</span>;
}
