import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { conversationIdFor, uuidV5 } from '../src/conversation-id';
import { gateFor, gatesFor, type GateFacts, isOptOutKeyword, whatsappWindow } from '../src/windows';
import { DAY, HOUR, isoAgo, MINUTE, START } from './helpers';

const facts = (overrides: Partial<GateFacts> = {}): GateFacts => ({ optedOut: false, lastWhatsAppInboundAt: null, lastReplyAt: null, lastTemplateAt: null, ...overrides });

describe('WhatsApp', () => {
  test('open for 24 hours from the last inbound message, to the minute', () => {
    for (const [ago, open] of [[0, true], [24 * HOUR - MINUTE, true], [24 * HOUR, false], [24 * HOUR + MINUTE, false]] as const) {
      const gate = gateFor('whatsapp', facts({ lastWhatsAppInboundAt: isoAgo(ago) }), START);
      assert.equal(gate.mode, open ? 'free_form' : 'template_only', `${ago / MINUTE} min`);
    }
  });

  test('says when it closes', () => {
    const gate = gateFor('whatsapp', facts({ lastWhatsAppInboundAt: isoAgo(3 * HOUR) }), START);
    assert.equal(gate.until, isoAgo(-21 * HOUR));
    assert.match(gate.detail, /open until/);
    assert.deepEqual(whatsappWindow(facts({ lastWhatsAppInboundAt: isoAgo(3 * HOUR) }), START), { open: true, closesAt: isoAgo(-21 * HOUR) });
  });

  test('a contact who never wrote on WhatsApp has no window, whatever they did elsewhere', () => {
    const gate = gateFor('whatsapp', facts({ lastReplyAt: isoAgo(MINUTE), lastTemplateAt: isoAgo(MINUTE) }), START);
    assert.equal(gate.mode, 'template_only');
    assert.equal(whatsappWindow(facts(), START), null);
  });
});

describe('SMS, RCS and auto', () => {
  test('free text once the contact has replied, however long ago', () => {
    for (const channel of ['sms', 'rcs', 'auto'] as const) {
      const gate = gateFor(channel, facts({ lastReplyAt: isoAgo(400 * DAY) }), START);
      assert.equal(gate.mode, 'free_form');
      assert.equal(gate.reason, 'replied');
    }
  });

  test('seven days after a template, not eight', () => {
    assert.equal(gateFor('sms', facts({ lastTemplateAt: isoAgo(7 * DAY - MINUTE) }), START).reason, 'template_recent');
    assert.equal(gateFor('sms', facts({ lastTemplateAt: isoAgo(7 * DAY + MINUTE) }), START).reason, 'no_conversation');
    assert.equal(gateFor('sms', facts(), START).mode, 'template_only');
  });
});

describe('opt out and the list of gates', () => {
  test('an opted out contact is unavailable everywhere', () => {
    for (const gate of gatesFor(['sms', 'whatsapp', 'rcs'], facts({ optedOut: true, lastReplyAt: isoAgo(MINUTE), lastWhatsAppInboundAt: isoAgo(MINUTE) }), START)) assert.equal(gate.mode, 'unavailable');
  });

  test('one gate per channel used, mms counts as sms, and auto is always there', () => {
    assert.deepEqual(gatesFor(['mms', 'sms', 'whatsapp'], facts(), START).map((g) => g.channel), ['sms', 'whatsapp', 'auto']);
    assert.deepEqual(gatesFor([], facts(), START).map((g) => g.channel), ['auto']);
  });

  test('the default opt out keywords match the whole trimmed text, case aside', () => {
    for (const word of ['STOP', 'stop', ' Cancel ', 'UNSUBSCRIBE', 'quit', 'End']) assert.equal(isOptOutKeyword(word), true, word);
    for (const word of ['please stop', 'stopall', 'START', 'HELP', '']) assert.equal(isOptOutKeyword(word), false, word);
  });
});

describe('conversation ids', () => {
  test('uuid v5 matches the RFC 4122 test vector', () => {
    assert.equal(uuidV5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });

  test('the id depends on the account and the contact and not on case', () => {
    const a = conversationIdFor('0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10', '00000000-0000-4000-8000-012125550123');
    assert.match(a ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(a, conversationIdFor('0D6B1F3E-5A2C-4E8B-9C47-3F1A2B6D8E10', '00000000-0000-4000-8000-012125550123'));
    assert.notEqual(a, conversationIdFor('0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10', '00000000-0000-4000-8000-012125550124'));
    assert.equal(conversationIdFor('not a uuid', 'x'), null);
  });
});
