import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;

// A secret scanner reads `whsec_` followed by base64 as a real signing secret, so no file may hold one. Tests build theirs at run time.
const SECRET = /whsec_[A-Za-z0-9+/=]{8,}/;
// Phone numbers in this repository are the fictional ones: +1, any area code, 555 01xx.
const E164 = /\+\d{10,15}\b/g;
const FICTIONAL = /^\+1\d{3}55501\d{2}$/;
const BINARY = /\.(png|jpg|jpeg|gif|woff2|ico|svg)$/;

function files(): string[] {
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' });
  return listed.split('\0').filter((name) => name !== '' && !BINARY.test(name) && name !== 'package-lock.json');
}

function read(name: string): string {
  try {
    return readFileSync(`${ROOT}${name}`, 'utf8');
  } catch {
    return '';
  }
}

describe('what must never be in the tree', () => {
  test('no signing secret literal', () => {
    const found = files().flatMap((name) => read(name).split('\n').flatMap((line, i) => (SECRET.test(line) ? [`${name}:${i + 1}`] : [])));
    assert.deepEqual(found, [], 'Build webhook secrets at run time, for example the helper fakeSecret() in tests/helpers.ts');
  });

  test('no phone number outside the fictional range', () => {
    const found = files().flatMap((name) => (read(name).match(E164) ?? []).filter((number) => !FICTIONAL.test(number)).map((number) => `${name}: ${number}`));
    assert.deepEqual(found, []);
  });

  test('no real looking key or token', () => {
    const found = files().filter((name) => /(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|xox[bp]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16})/.test(read(name)));
    assert.deepEqual(found, []);
  });

  test('no .env file is tracked', () => {
    const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
    assert.deepEqual(tracked.filter((name) => /(^|\/)\.env(\..*)?$/.test(name) && !name.endsWith('.example')), []);
  });
});
