import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type SentDm from '@sentdm/sentdm';
import type { Message } from '@sentdm/sentdm/resources/messages';
import type { Template } from '@sentdm/sentdm/resources/templates';
import { createSent, normalizeMessage, templatePreviews } from '../src/sent';
import { contactIdFor, BERT } from './helpers';

// The shape GET /v3/conversations returned on 2026-12-18, with fictional values.
const raw: Message = {
  id: 'm-1',
  customer_id: '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10',
  contact_id: contactIdFor(BERT),
  phone: BERT,
  phone_international: '+1 212 555 0123',
  region_code: 'US',
  parent_message_id: null,
  template_id: null,
  template_name: null,
  template_category: null,
  channel: 'whatsapp',
  message_body: { header: null, content: 'Is Saturday open?', footer: null, buttons: null, subject: null, media: null, headerMedia: null },
  status: 'RECEIVED',
  direction: 'INBOUND',
  created_at: '2026-12-14T17:58:44.925562+00:00',
  price: 0,
  active_contact_price: 0,
  events: null,
};

describe('normalizeMessage', () => {
  test('reads the live shape', () => {
    const message = normalizeMessage(raw);
    assert.equal(message?.direction, 'inbound');
    assert.equal(message?.channel, 'whatsapp');
    assert.equal(message?.body, 'Is Saturday open?');
    assert.equal(message?.createdAt, '2026-12-14T17:58:44.925Z');
    assert.equal(message?.reasonCode, null);
  });

  test('keeps the reason of a failed send, and maps the pseudo channel to auto', () => {
    const message = normalizeMessage({ ...raw, direction: 'OUTBOUND', channel: 'auto', status: 'BLOCKED', reason_code: 'CONVERSATION_TEMPLATE_REQUIRED', reason: 'No open conversation' });
    assert.equal(message?.channel, 'auto');
    assert.equal(message?.reasonCode, 'CONVERSATION_TEMPLATE_REQUIRED');
    assert.equal(message?.reason, 'No open conversation');
  });

  test('an inbound message with no text has an empty body', () => {
    assert.equal(normalizeMessage({ ...raw, message_body: { content: '' } })?.body, '');
    assert.equal(normalizeMessage({ ...raw, message_body: null })?.body, '');
  });

  test('buttons, media and template names are kept', () => {
    const message = normalizeMessage({
      ...raw,
      direction: 'OUTBOUND',
      template_name: 'reopen_conversation',
      message_body: { content: 'Hi', buttons: [{ type: 'quick_reply', text: null, value: 'Confirm' }, { type: 'url', text: 'Open', value: 'https://example.com' }], headerMedia: { type: 'image', url: 'https://example.com/a.png' } },
    });
    assert.deepEqual(message?.buttons, ['Confirm', 'Open']);
    assert.equal(message?.hasMedia, true);
    assert.equal(message?.templateName, 'reopen_conversation');
  });

  test('a message that cannot be placed in a thread is dropped', () => {
    assert.equal(normalizeMessage({ ...raw, phone: 'unknown' }), null);
    assert.equal(normalizeMessage({ ...raw, created_at: 'yesterday' }), null);
    assert.equal(normalizeMessage({ ...raw, id: undefined }), null);
  });

  test('markup is left as text and only invisible characters go', () => {
    assert.equal(normalizeMessage({ ...raw, message_body: { content: '<b>bold</b>\u202E\u200B' } })?.body, '<b>bold</b>');
  });
});

describe('templatePreviews', () => {
  test('replaces numbered variables by their names', () => {
    const template = {
      customer_id: 'c',
      definition: {
        body: {
          sms: { type: 'text', template: 'Hi {{0:variable}}, this is {{1:variable}}.', variables: [{ id: 0, name: 'customer_name', type: 'variable' }, { id: 1, name: 'business_name', type: 'variable' }] },
        },
      },
    } as unknown as Template;
    assert.deepEqual(templatePreviews(template), { sms: 'Hi {customer_name}, this is {business_name}.' });
  });

  test('a template with no body has no previews', () => assert.deepEqual(templatePreviews({ customer_id: 'c' }), {}));
});

describe('the requests', () => {
  function stub() {
    const calls: Array<{ op: string; params: Record<string, unknown> }> = [];
    const client = {
      messages: {
        send: async (params: Record<string, unknown>) => {
          calls.push({ op: 'send', params });
          return { data: { recipients: [{ message_id: 'sent-1' }] } };
        },
      },
      conversations: {
        list: async (params: Record<string, unknown>) => {
          calls.push({ op: 'list', params });
          return { data: { messages: [raw], pagination: { has_more: true } } };
        },
        listMessages: async (id: string, params: Record<string, unknown>) => {
          calls.push({ op: 'conversation', params: { id, ...params } });
          return { data: { messages: [], pagination: { has_more: false } } };
        },
      },
      contacts: { retrieve: async () => ({ data: { id: 'c-1', opt_out: true, region_code: 'US', format_international: '+1 212 555 0123' } }) },
      me: {
        retrieve: async (params: Record<string, unknown>) => {
          calls.push({ op: 'me', params });
          return { data: { id: 'acct', name: 'Maple Street Dental' } };
        },
      },
      templates: {
        list: async () => ({
          data: {
            templates: [
              { id: 't-1', name: 'ok', status: 'APPROVED', channels: ['SMS'], variables: ['a'], category: 'UTILITY' },
              { id: 't-2', name: 'draft', status: 'DRAFT', channels: ['sms'], variables: [] },
            ],
            pagination: { has_more: false },
          },
        }),
      },
    } as unknown as SentDm;
    return { calls, client };
  }

  test('a free text send pins the channel, carries the idempotency key and is not a sandbox send', async () => {
    const { calls, client } = stub();
    const sent = createSent({ sandbox: false, profileId: '' }, client);
    const result = await sent.sendText({ to: BERT, text: 'See you Thursday', channel: 'whatsapp', idempotencyKey: 'key-12345678' });
    assert.deepEqual(result, { messageId: 'sent-1', simulated: false });
    assert.deepEqual(calls[0]?.params, { to: [BERT], channel: ['whatsapp'], text: 'See you Thursday', sandbox: false, 'Idempotency-Key': 'key-12345678' });
  });

  test('auto is sent as the auto-detect channel, and a template names its id and parameters', async () => {
    const { calls, client } = stub();
    const sent = createSent({ sandbox: false, profileId: '' }, client);
    await sent.sendTemplate({ to: BERT, templateId: 't-1', parameters: { a: 'b' }, channel: 'auto', idempotencyKey: 'key-12345678' });
    assert.deepEqual(calls[0]?.params.channel, ['sent']);
    assert.deepEqual(calls[0]?.params.template, { id: 't-1', parameters: { a: 'b' } });
    assert.equal('text' in (calls[0]?.params ?? {}), false);
  });

  test('sandbox mode sets the sandbox flag and says the send was simulated', async () => {
    const { calls, client } = stub();
    const sent = createSent({ sandbox: true, profileId: '' }, client);
    const result = await sent.sendText({ to: BERT, text: 'x', channel: 'sms', idempotencyKey: 'key-12345678' });
    assert.equal(calls[0]?.params.sandbox, true);
    assert.equal(result.simulated, true);
  });

  test('a sender profile adds x-profile-id to every request', async () => {
    const { calls, client } = stub();
    const profile = 'a1b2c3d4-9dad-41d1-8aa4-00c04fd430c9';
    const sent = createSent({ sandbox: false, profileId: profile }, client);
    await sent.listMessages(1, 100);
    await sent.listConversation('c', 1, 100);
    await sent.sendText({ to: BERT, text: 'x', channel: 'sms', idempotencyKey: 'key-12345678' });
    await sent.me();
    for (const call of calls) assert.equal(call.params['x-profile-id'], profile, call.op);
  });

  test('reads', async () => {
    const { client } = stub();
    const sent = createSent({ sandbox: false, profileId: '' }, client);
    const page = await sent.listMessages(1, 100);
    assert.equal(page.hasMore, true);
    assert.equal(page.messages.length, 1);
    assert.deepEqual(await sent.getContact('c-1'), { id: 'c-1', optOut: true, region: 'US', phoneInternational: '+1 212 555 0123' });
    const templates = await sent.listTemplates();
    assert.deepEqual(templates.map((t) => [t.name, t.channels]), [['ok', ['sms']]], 'only approved templates, channels lower cased');
  });
});
