import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api } from '../lib/client/api';
import { fillTemplate, passwordProblem, safeNext, templateParts } from '../lib/client/guide';
import { channelLabel, formatDuration, initials, plural, relativeTime, statusLabel } from '../lib/client/format';

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('relative time', () => {
  test('now, minutes, hours', () => {
    assert.equal(relativeTime(ago(10_000), NOW), 'now');
    assert.equal(relativeTime(ago(12 * MIN), NOW), '12 min');
    assert.equal(relativeTime(ago(3 * HOUR + 59 * MIN), NOW), '3 h');
    assert.equal(relativeTime(ago(23 * HOUR), NOW), '23 h');
  });

  test('a bad date is empty', () => assert.equal(relativeTime('yesterday', NOW), ''));
});

describe('duration and names', () => {
  test('durations', () => {
    assert.equal(formatDuration(30_000), 'under 1 min');
    assert.equal(formatDuration(45 * MIN), '45 min');
    assert.equal(formatDuration(21 * HOUR + 4 * MIN), '21 h 4 min');
    assert.equal(formatDuration(2 * HOUR), '2 h');
    assert.equal(formatDuration(-5), 'under 1 min');
  });

  test('initials', () => {
    assert.equal(initials('Ana'), 'A');
    assert.equal(initials('Maria Lopez'), 'ML');
    assert.equal(initials('  ben   van   Dijk '), 'BD');
    assert.equal(initials(''), '?');
  });

  test('labels', () => {
    assert.equal(channelLabel('whatsapp'), 'WhatsApp');
    assert.equal(channelLabel('sms'), 'SMS');
    assert.equal(statusLabel('DELIVERED'), 'Delivered');
    assert.equal(plural(1, 'thread'), '1 thread');
    assert.equal(plural(2, 'thread'), '2 threads');
  });
});

describe('guide helpers', () => {
  test('the page to return to after sign in stays on this site', () => {
    assert.equal(safeNext('/inbox/abc'), '/inbox/abc');
    for (const bad of [undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) assert.equal(safeNext(bad), '/inbox', String(bad));
  });

  test('password checks match the server', () => {
    assert.equal(passwordProblem(''), 'Enter a password.');
    assert.match(passwordProblem('short') ?? '', /at least 10/);
    assert.equal(passwordProblem('long-enough-1'), undefined);
    assert.match(passwordProblem('x'.repeat(201)) ?? '', /at most 200/);
  });

  test('a template preview is filled from the values and keeps unfilled names', () => {
    const preview = 'Hi {customer_name}, this is {business_name}.';
    assert.equal(fillTemplate(preview, { customer_name: 'Bert' }), 'Hi Bert, this is {business_name}.');
    assert.deepEqual(templateParts(preview, { customer_name: 'Bert', business_name: 'Maple' }).map((p) => p.filled), [false, true, false, true, false]);
  });
});

describe('the answer of the server in the browser', () => {
  const answerWith = (body: BodyInit | null, status = 200) => {
    const saved = globalThis.fetch;
    globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch;
    return () => {
      globalThis.fetch = saved;
    };
  };

  test('an answer that says it worked and cannot be read is an error, not an empty answer', async () => {
    const restore = answerWith('<html>cut off');
    await assert.rejects(api('/api/threads'), /could not be read/);
    restore();
  });

  test('a readable answer is returned, and an error answer keeps its status', async () => {
    let restore = answerWith(JSON.stringify({ counts: { all: 1 } }));
    assert.deepEqual(await api('/api/threads'), { counts: { all: 1 } });
    restore();
    restore = answerWith('not json', 502);
    await assert.rejects(api('/api/threads'), (error: unknown) => error instanceof Error && 'status' in error && error.status === 502);
    restore();
  });
});
