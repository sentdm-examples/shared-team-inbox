import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { hashPassword, verifyPassword } from '../src/passwords';
import { createSessionCodec, SESSION_MS } from '../src/sessions';

const SECRET = 'a-session-secret-of-more-than-32-characters';
const USER = '9a000000-0000-4000-8000-000000000001';
const req = (url = 'http://inbox.test/') => new Request(url);
const cookieOf = (setCookie: string) => setCookie.split(';')[0] as string;

describe('session cookies', () => {
  const codec = createSessionCodec(SECRET);

  test('round trip, with the user and the token version', () => {
    const cookie = cookieOf(codec.issue(req(), { userId: USER, tokenVersion: 3 }, 1000));
    assert.deepEqual(codec.read(cookie, 2000), { userId: USER, tokenVersion: 3 });
  });

  test('expires after twelve hours', () => {
    const cookie = cookieOf(codec.issue(req(), { userId: USER, tokenVersion: 0 }, 1000));
    assert.ok(codec.read(cookie, 1000 + SESSION_MS - 1));
    assert.equal(codec.read(cookie, 1000 + SESSION_MS), null);
  });

  test('any change to the cookie breaks it', () => {
    const cookie = cookieOf(codec.issue(req(), { userId: USER, tokenVersion: 1 }, 1000));
    const [name, value] = cookie.split('=') as [string, string];
    const parts = value.split('.');
    const forged = [
      `${name}=${[USER.replace('1', '2'), ...parts.slice(1)].join('.')}`,
      `${name}=${[parts[0], parts[1], '2', parts[3]].join('.')}`,
      `${name}=${[parts[0], '99999999999999', parts[2], parts[3]].join('.')}`,
      `${name}=${value}.extra`,
      `${name}=${parts.slice(0, 3).join('.')}`,
      '',
      'other=1',
    ];
    for (const attempt of forged) assert.equal(codec.read(attempt, 2000), null, attempt);
  });

  test('another secret cannot read it', () => {
    const cookie = cookieOf(codec.issue(req(), { userId: USER, tokenVersion: 0 }, 1000));
    assert.equal(createSessionCodec('another-session-secret-of-more-than-32-chars').read(cookie, 2000), null);
  });

  test('flags: HttpOnly, SameSite=Lax, Secure on https only', () => {
    const plain = codec.issue(req(), { userId: USER, tokenVersion: 0 }, 1000);
    assert.match(plain, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=43200$/);
    assert.match(codec.issue(req('https://inbox.example.com/'), { userId: USER, tokenVersion: 0 }, 1000), /; Secure$/);
    assert.match(codec.clear(req()), /Max-Age=0/);
  });

  test('reads its cookie among others', () => {
    const cookie = cookieOf(codec.issue(req(), { userId: USER, tokenVersion: 0 }, 1000));
    assert.ok(codec.read(`theme=dark; ${cookie}; other=1`, 2000));
  });
});

describe('passwords', () => {
  test('a hash verifies the password and nothing else, and two hashes of one password differ', async () => {
    const one = await hashPassword('a-good-passphrase');
    const two = await hashPassword('a-good-passphrase');
    assert.notEqual(one, two);
    assert.match(one, /^scrypt\$16384\$/);
    assert.equal(await verifyPassword('a-good-passphrase', one), true);
    assert.equal(await verifyPassword('a-good-passphrasE', one), false);
    assert.equal(await verifyPassword('', one), false);
  });

  test('a damaged hash never verifies and never throws', async () => {
    for (const bad of ['', 'plain', 'scrypt$x$y$z', 'scrypt$16384$AAAA', 'md5$16384$AAAA$BBBB', 'scrypt$16384$AAAA$BBBB$CCCC']) assert.equal(await verifyPassword('x', bad), false, bad);
  });
});
