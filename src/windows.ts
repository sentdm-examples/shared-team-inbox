import type { ChannelGate } from '../lib/client/types';
import { DAY_MS, HOUR_MS } from './time';

// The rules for free text, from Sent's two way conversations guide (https://docs.sent.dm/start/guides/two-way-conversations):
//
// WhatsApp (a send pinned to WhatsApp) answers to Meta's window alone. Free text is allowed when the contact wrote on WhatsApp in the
// last 24 hours. A template never opens it, and nothing but a new inbound WhatsApp message does.
//
// SMS, RCS and auto-detect answer to Sent's rule. Free text is allowed when the contact has ever replied on any channel. A contact who
// never replied can be written to freely for 7 days after the last approved template. A bare opt-out keyword is not a reply.
//
// An opted-out contact is blocked on every channel. Sent decides in the end: this module only says what to offer the person who writes.

export const WHATSAPP_WINDOW_MS = DAY_MS;
export const TEMPLATE_WINDOW_MS = 7 * DAY_MS;

// The default opt-out keywords of Sent. The whole trimmed text has to equal one, case aside. Custom keywords set in the Sent dashboard are not known here.
export const OPT_OUT_KEYWORDS = ['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END'];

// The default keywords that opt a contact back in.
export const OPT_IN_KEYWORDS = ['START', 'UNSTOP', 'SUBSCRIBE'];

export const isOptOutKeyword = (text: string): boolean => OPT_OUT_KEYWORDS.includes(text.trim().toUpperCase());

export interface GateFacts {
  optedOut: boolean;
  // The last inbound WhatsApp message that was not an opt-out keyword.
  lastWhatsAppInboundAt: string | null;
  // The last inbound message on any channel that was not an opt-out keyword. Null when the contact never replied.
  lastReplyAt: string | null;
  // The last outbound approved template that was not refused.
  lastTemplateAt: string | null;
}

export type GateChannel = ChannelGate['channel'];

const clock = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ');

export function whatsappWindow(facts: Pick<GateFacts, 'lastWhatsAppInboundAt'>, now: number): { open: boolean; closesAt: string } | null {
  if (!facts.lastWhatsAppInboundAt) return null;
  const closes = Date.parse(facts.lastWhatsAppInboundAt) + WHATSAPP_WINDOW_MS;
  return { open: closes > now, closesAt: new Date(closes).toISOString() };
}

export function gateFor(channel: GateChannel, facts: GateFacts, now: number): ChannelGate {
  if (facts.optedOut) {
    return { channel, mode: 'unavailable', reason: 'opted_out', until: null, detail: 'This contact opted out. Sent will not deliver messages to them on any channel until they send START.' };
  }
  if (channel === 'whatsapp') {
    const window = whatsappWindow(facts, now);
    if (window?.open) {
      return { channel, mode: 'free_form', reason: 'window_open', until: window.closesAt, detail: `The WhatsApp window is open until ${clock(window.closesAt)} UTC. Free text is allowed.` };
    }
    const detail = window
      ? `The WhatsApp window closed at ${clock(window.closesAt)} UTC. Only an approved template can be sent on WhatsApp until the contact writes again.`
      : 'This contact has not written on WhatsApp, so only an approved template can be sent on WhatsApp.';
    return { channel, mode: 'template_only', reason: 'window_closed', until: null, detail };
  }
  if (facts.lastReplyAt) {
    return { channel, mode: 'free_form', reason: 'replied', until: null, detail: 'The contact has replied before, so free text is allowed until they opt out.' };
  }
  if (facts.lastTemplateAt && Date.parse(facts.lastTemplateAt) + TEMPLATE_WINDOW_MS > now) {
    const until = new Date(Date.parse(facts.lastTemplateAt) + TEMPLATE_WINDOW_MS).toISOString();
    return { channel, mode: 'free_form', reason: 'template_recent', until, detail: `An approved template was sent in the last 7 days, so free text is allowed until ${clock(until)} UTC, or for good once the contact replies.` };
  }
  return {
    channel,
    mode: 'template_only',
    reason: 'no_conversation',
    until: null,
    detail: 'This contact has not replied and no approved template went out in the last 7 days. Send an approved template to open the conversation.',
  };
}

// One gate per channel the thread used, and always `auto`. mms counts as sms.
export function gatesFor(channels: readonly string[], facts: GateFacts, now: number): ChannelGate[] {
  const wanted: GateChannel[] = [];
  for (const channel of channels) {
    const mapped = channel === 'mms' ? 'sms' : channel;
    if ((mapped === 'sms' || mapped === 'whatsapp' || mapped === 'rcs') && !wanted.includes(mapped)) wanted.push(mapped);
  }
  wanted.push('auto');
  return wanted.map((channel) => gateFor(channel, facts, now));
}

// The hour count a window has left, for text such as "21 h".
export const hoursLeft = (closesAt: string, now: number): number => Math.max(0, Math.floor((Date.parse(closesAt) - now) / HOUR_MS));
