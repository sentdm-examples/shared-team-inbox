import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageList } from '../components/MessageList';
import type { MessageView } from '../lib/client/types';

const ROOT = new URL('..', import.meta.url).pathname;
const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '"><svg onload=alert(1)>',
  '<a href="javascript:alert(1)">click</a>',
  '&lt;already escaped&gt;',
  "'; DROP TABLE messages; --",
];

function message(body: string, extra: Partial<MessageView> = {}): MessageView {
  return {
    id: `m-${Math.abs(body.length)}`,
    direction: 'inbound',
    channel: 'sms',
    status: 'RECEIVED',
    body,
    header: null,
    footer: null,
    buttons: [],
    hasMedia: false,
    templateName: null,
    reasonCode: null,
    reason: null,
    sentBy: null,
    source: 'webhook',
    createdAt: '2026-12-18T11:00:00.000Z',
    ...extra,
  };
}

const render = (messages: MessageView[]) =>
  renderToStaticMarkup(createElement(MessageList, { messages, hasOlder: false, loadingOlder: false, olderError: null, onLoadOlder: () => undefined, now: Date.parse('2026-12-18T12:00:00.000Z') }));

describe('text from a contact is rendered as text', () => {
  for (const body of HOSTILE) {
    test(`escapes ${body.slice(0, 30)}`, () => {
      const html = render([message(body)]);
      assert.ok(!html.includes('<script'), html);
      assert.ok(!/<img[^>]*onerror/i.test(html));
      assert.ok(!/<svg[^>]*onload/i.test(html));
      assert.ok(!/<a [^>]*href="javascript:/i.test(html));
      assert.ok(html.includes(body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')), 'the text is there, escaped');
    });
  }

  test('a header, a footer, a button label and a failure reason are text as well', () => {
    const html = render([message('hi', { direction: 'outbound', status: 'FAILED', header: '<b>H</b>', footer: '<i>F</i>', buttons: ['<u>Go</u>'], reasonCode: '<x>', reason: '<script>1</script>' })]);
    assert.ok(!/<(b|i|u|x|script)>/.test(html), html);
  });

  test('no component uses dangerouslySetInnerHTML or innerHTML', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(tsx?|jsx?)$/.test(name) && /dangerouslySetInnerHTML|\.innerHTML|insertAdjacentHTML|document\.write/.test(readFileSync(path, 'utf8'))) offenders.push(path);
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(join(ROOT, dir));
    assert.deepEqual(offenders, []);
  });
});
