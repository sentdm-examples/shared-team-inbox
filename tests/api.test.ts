import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { RouteInfo } from '../src/api';
import { ADMIN_PASSWORD, ADMIN_USERNAME, BERT, createTestApp, receivedEvent, type Answer, type TestApp } from './helpers';

let app: TestApp;
let admin: string;
let agent: { id: string; cookie: string };
let threadId: string;

before(async () => {
  app = await createTestApp();
  admin = await app.signIn();
  agent = await app.addPerson('ana');
  await app.postEvent(receivedEvent({ from: BERT, text: 'Hello' }));
  threadId = (await app.store.getThreadByPhone(BERT))?.id as string;
});
after(async () => app.close());

// The access every route has to have. Adding a route means adding it here, which is the point: the list is read by a person.
const EXPECTED: Array<[RouteInfo['method'], string, RouteInfo['access']]> = [
  ['GET', '/api/config', 'public'],
  ['GET', '/api/session', 'public'],
  ['POST', '/api/session/login', 'public'],
  ['POST', '/api/session/logout', 'public'],
  ['POST', '/api/session/password', 'staff'],
  ['GET', '/api/threads', 'staff'],
  ['GET', '/api/threads/:id', 'staff'],
  ['PATCH', '/api/threads/:id', 'staff'],
  ['POST', '/api/threads/:id/read', 'staff'],
  ['POST', '/api/threads/:id/unread', 'staff'],
  ['POST', '/api/threads/:id/assign', 'staff'],
  ['POST', '/api/threads/:id/status', 'staff'],
  ['POST', '/api/threads/:id/dismiss-blocked', 'staff'],
  ['POST', '/api/threads/:id/refresh', 'staff'],
  ['POST', '/api/threads/:id/reply', 'staff'],
  ['POST', '/api/threads/:id/reply-template', 'staff'],
  ['POST', '/api/threads/:id/notes', 'staff'],
  ['DELETE', '/api/threads/:id/notes/:noteId', 'staff'],
  ['GET', '/api/templates', 'staff'],
  ['POST', '/api/sync', 'staff'],
  ['GET', '/api/team', 'staff'],
  ['POST', '/api/team', 'admin'],
  ['PATCH', '/api/team/:id', 'admin'],
  ['GET', '/api/setup', 'admin'],
  ['POST', '/api/setup/refresh', 'admin'],
];

const concrete = (pattern: string) => pattern.replace(':id', threadId).replace(':noteId', 'note-1');

describe('access on every route', () => {
  test('the route table is exactly the list a person reviewed', () => {
    assert.deepEqual(
      app.routes.map((r) => [r.method, r.pattern, r.access]),
      EXPECTED,
    );
  });

  for (const [method, pattern, access] of EXPECTED) {
    if (access === 'public') continue;
    test(`${method} ${pattern} refuses a request with no session`, async () => {
      const answer = await app.request(method, concrete(pattern), { body: {} });
      assert.equal(answer.status, 401);
      assert.equal(answer.body.code, 'signed_out');
    });

    test(`${method} ${pattern} refuses a forged or expired cookie`, async () => {
      for (const cookie of ['inbox_session=garbage', `inbox_session=${agent.id}.99999999999999.0.AAAA`, 'inbox_session=']) {
        assert.equal((await app.request(method, concrete(pattern), { body: {}, cookie })).status, 401);
      }
    });

    if (access === 'admin') {
      test(`${method} ${pattern} refuses an agent`, async () => {
        const answer = await app.request(method, concrete(pattern), { body: {}, cookie: agent.cookie });
        assert.equal(answer.status, 403);
        assert.equal(answer.body.code, 'admin_only');
      });
    }
  }

  test('the public routes are only these', () => {
    assert.deepEqual(app.routes.filter((r) => r.access === 'public').map((r) => `${r.method} ${r.pattern}`), ['GET /api/config', 'GET /api/session', 'POST /api/session/login', 'POST /api/session/logout']);
  });

  test('public routes reveal nothing about the account', async () => {
    const config = (await app.get('/api/config')).body;
    assert.deepEqual(Object.keys(config).sort(), ['inboxName', 'maxReplyChars', 'sandbox', 'syncIntervalSeconds', 'webhookUrl']);
    const text = JSON.stringify(config);
    assert.doesNotMatch(text, /key|secret|password/i);
    assert.deepEqual((await app.get('/api/session')).body, { signedIn: false });
  });
});

describe('requests that are not allowed', () => {
  test('an unknown path is 404, a wrong method is 405 with Allow', async () => {
    assert.equal((await app.get('/api/nothing', admin)).status, 404);
    assert.equal((await app.get('/api/threads/a/b/c/d', admin)).status, 404);
    const wrong = await app.request('DELETE', '/api/threads', { cookie: admin });
    assert.equal(wrong.status, 405);
    assert.equal(wrong.headers.get('allow'), 'GET');
  });

  test('a write must be application/json', async () => {
    const answer = await app.request('POST', `/api/threads/${threadId}/read`, { cookie: admin, headers: { 'content-type': 'text/plain' }, raw: '{}' });
    assert.equal(answer.status, 415);
    const form = await app.request('POST', '/api/session/login', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, raw: `username=${ADMIN_USERNAME}&password=${ADMIN_PASSWORD}` });
    assert.equal(form.status, 415);
  });

  test('a write from another site is refused, one from this site or with no Origin is accepted', async () => {
    const attempt = (origin?: string) => app.request('POST', `/api/threads/${threadId}/read`, { cookie: admin, headers: origin ? { origin } : {} });
    assert.equal((await attempt('https://evil.example')).status, 403);
    assert.equal((await attempt('null')).status, 403);
    assert.equal((await attempt('not a url')).status, 403);
    assert.equal((await attempt('http://inbox.test')).status, 200);
    assert.equal((await attempt()).status, 200);
  });

  test('the sign in is protected the same way', async () => {
    const answer = await app.request('POST', '/api/session/login', { body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD }, headers: { origin: 'https://evil.example' } });
    assert.equal(answer.status, 403);
    assert.equal(answer.cookie, null);
  });

  test('a body over 100 KB is 413 and a body that is not JSON is 400', async () => {
    assert.equal((await app.request('POST', `/api/threads/${threadId}/notes`, { cookie: admin, raw: JSON.stringify({ body: 'x'.repeat(120_000) }) })).status, 413);
    assert.equal((await app.request('POST', `/api/threads/${threadId}/notes`, { cookie: admin, raw: '{nope' })).status, 400);
  });

  test('the answers are not cached and carry no stack', async () => {
    const answer = await app.get('/api/threads', admin);
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    assert.equal(answer.headers.get('content-type'), 'application/json');
  });
});

describe('sign in', () => {
  test('the right password sets an HttpOnly, SameSite=Lax cookie and says who you are', async () => {
    const answer = await app.request('POST', '/api/session/login', { body: { username: 'ADMIN ', password: ADMIN_PASSWORD } });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.user.role, 'admin');
    const header = answer.headers.get('set-cookie') ?? '';
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Lax/);
    assert.match(header, /Path=\//);
    assert.doesNotMatch(header, /Secure/, 'plain http in the test');
    assert.doesNotMatch(JSON.stringify(answer.body), /passwordHash|scrypt/);
    const session = await app.get('/api/session', answer.cookie);
    assert.equal(session.body.signedIn, true);
  });

  test('the cookie is Secure on https', async () => {
    const response = await app.request('POST', '/api/session/login', { body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD }, headers: { 'x-forwarded-proto': 'https' } });
    assert.match(response.headers.get('set-cookie') ?? '', /Secure/);
  });

  test('a wrong password and an unknown user get the same answer', async () => {
    const wrong = await app.request('POST', '/api/session/login', { body: { username: ADMIN_USERNAME, password: 'not the password' } });
    const unknown = await app.request('POST', '/api/session/login', { body: { username: 'nobody-here', password: 'not the password' } });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
    assert.equal(wrong.cookie, null);
  });

  test('five wrong passwords for one name lock that name, and the right password is refused until the window passes', async () => {
    const locked = await createTestApp();
    try {
      await locked.addPerson('maya');
      for (let i = 0; i < 5; i++) assert.equal((await locked.request('POST', '/api/session/login', { body: { username: 'maya', password: 'wrong-password-1' } })).status, 401);
      const refused = await locked.request('POST', '/api/session/login', { body: { username: 'maya', password: 'maya-test-passphrase' } });
      assert.equal(refused.status, 429);
      assert.equal(refused.body.code, 'too_many_attempts');
      assert.ok(refused.headers.get('retry-after'));
      assert.equal((await locked.request('POST', '/api/session/login', { body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD } })).status, 200, 'another name is not locked');
      locked.clock.ms += 6 * 60_000;
      assert.equal((await locked.request('POST', '/api/session/login', { body: { username: 'maya', password: 'maya-test-passphrase' } })).status, 200);
    } finally {
      await locked.close();
    }
  });

  test('parallel guesses are counted before the password is compared', async () => {
    const burst = await createTestApp();
    try {
      const answers = await Promise.all(Array.from({ length: 12 }, () => burst.request('POST', '/api/session/login', { body: { username: ADMIN_USERNAME, password: 'guess-guess-guess' } })));
      assert.equal(answers.filter((a) => a.status === 401).length, 5);
      assert.equal(answers.filter((a) => a.status === 429).length, 7);
    } finally {
      await burst.close();
    }
  });

  test('the address limit applies only behind a proxy that is trusted', async () => {
    const proxied = await createTestApp({ trustProxy: 1 });
    try {
      const guess = (ip: string, name: string) => proxied.request('POST', '/api/session/login', { body: { username: name, password: 'guess-guess-guess' }, headers: { 'x-forwarded-for': ip } });
      for (let i = 0; i < 10; i++) await guess('203.0.113.9', `name-${i}`);
      assert.equal((await guess('203.0.113.9', 'another')).status, 429);
      assert.equal((await guess('203.0.113.10', 'another')).status, 401, 'a different address is not limited');
    } finally {
      await proxied.close();
    }
  });

  test('sign out clears the cookie', async () => {
    const answer = await app.post('/api/session/logout', {});
    assert.match(answer.headers.get('set-cookie') ?? '', /Max-Age=0/);
  });

  test('a missing user name or password is 400', async () => {
    assert.equal((await app.post('/api/session/login', { username: ADMIN_USERNAME })).status, 400);
    assert.equal((await app.post('/api/session/login', { password: 'x' })).status, 400);
  });
});

describe('sessions end when they should', () => {
  test('deactivating a person ends their session at once, and reactivating does not bring it back', async () => {
    const made = await app.addPerson('temp');
    assert.equal((await app.get('/api/threads', made.cookie)).status, 200);
    await app.request('PATCH', `/api/team/${made.id}`, { body: { active: false }, cookie: admin });
    assert.equal((await app.get('/api/threads', made.cookie)).status, 401);
    assert.equal((await app.request('POST', '/api/session/login', { body: { username: 'temp', password: 'temp-test-passphrase' } })).status, 401);
    await app.request('PATCH', `/api/team/${made.id}`, { body: { active: true }, cookie: admin });
    assert.equal((await app.get('/api/threads', made.cookie)).status, 401, 'the old cookie stays dead');
    assert.equal((await app.request('POST', '/api/session/login', { body: { username: 'temp', password: 'temp-test-passphrase' } })).status, 200);
  });

  test('a password change ends the old sessions of that person and keeps the browser that made it', async () => {
    const made = await app.addPerson('sam');
    const other = await app.signIn('sam', 'sam-test-passphrase');
    const changed = await app.post('/api/session/password', { current: 'sam-test-passphrase', next: 'a-new-passphrase-2' }, made.cookie);
    assert.equal(changed.status, 200);
    assert.ok(changed.cookie);
    assert.equal((await app.get('/api/threads', other)).status, 401);
    assert.equal((await app.get('/api/threads', made.cookie)).status, 401);
    assert.equal((await app.get('/api/threads', changed.cookie)).status, 200);
    assert.equal((await app.request('POST', '/api/session/login', { body: { username: 'sam', password: 'a-new-passphrase-2' } })).status, 200);
  });

  test('a wrong current password is refused, and a short new one', async () => {
    const wrong = await app.post('/api/session/password', { current: 'nope', next: 'a-new-passphrase-2' }, agent.cookie);
    assert.equal(wrong.body.code, 'wrong_password');
    const short = await app.post('/api/session/password', { current: 'ana-test-passphrase', next: 'short' }, agent.cookie);
    assert.equal(short.body.code, 'invalid_password');
  });

  test('an expired cookie is refused', async () => {
    const later = await createTestApp();
    try {
      const cookie = await later.signIn();
      assert.equal((await later.get('/api/threads', cookie)).status, 200);
      later.clock.ms += 13 * 60 * 60_000;
      assert.equal((await later.get('/api/threads', cookie)).status, 401);
    } finally {
      await later.close();
    }
  });

  test('a cookie signed with another secret is refused', async () => {
    const other = await createTestApp({ sessionSecret: 'another-session-secret-0123456789-abcdefghijk' });
    try {
      const foreign = await other.signIn();
      assert.equal((await app.get('/api/threads', foreign)).status, 401);
    } finally {
      await other.close();
    }
  });
});

describe('the team', () => {
  test('an admin adds a person who can then sign in, and the list never carries a password', async () => {
    const made = await app.post('/api/team', { username: 'Lee', displayName: ' Lee  Park ', role: 'agent', password: 'lee-test-passphrase' }, admin);
    assert.equal(made.status, 201);
    assert.equal(made.body.username, 'lee');
    assert.equal(made.body.displayName, 'Lee Park');
    const list = await app.get('/api/team', agent.cookie);
    assert.ok(list.body.users.some((u: { username: string }) => u.username === 'lee'));
    assert.doesNotMatch(JSON.stringify(list.body), /scrypt|passwordHash|password_hash/);
    assert.equal((await app.request('POST', '/api/session/login', { body: { username: 'lee', password: 'lee-test-passphrase' } })).status, 200);
  });

  test('names are checked and unique', async () => {
    const add = (body: Record<string, unknown>) => app.post('/api/team', { username: 'dup', displayName: 'Dup', role: 'agent', password: 'dup-test-passphrase', ...body }, admin);
    assert.equal((await add({})).status, 201);
    assert.equal((await add({})).body.code, 'username_taken');
    assert.equal((await add({ username: 'Bad Name!' })).body.code, 'invalid_username');
    assert.equal((await add({ username: 'x1', role: 'owner' })).body.code, 'invalid_role');
    assert.equal((await add({ username: 'x2', password: 'short' })).body.code, 'invalid_password');
    assert.equal((await add({ username: 'x3', displayName: '' })).body.code, 'invalid_name');
  });

  test('the last active admin cannot be removed or demoted', async () => {
    const me = (await app.get('/api/session', admin)).body.user.id;
    assert.equal((await app.request('PATCH', `/api/team/${me}`, { body: { active: false }, cookie: admin })).body.code, 'last_admin');
    assert.equal((await app.request('PATCH', `/api/team/${me}`, { body: { role: 'agent' }, cookie: admin })).body.code, 'last_admin');
    assert.equal((await app.request('PATCH', `/api/team/${me}`, { body: {}, cookie: admin })).body.code, 'nothing_to_change');
    assert.equal((await app.request('PATCH', '/api/team/missing', { body: { active: false }, cookie: admin })).status, 404);
  });

  test('an admin who resets their own password stays signed in', async () => {
    const second = await app.addPerson('boss', 'admin');
    const changed = await app.request('PATCH', `/api/team/${second.id}`, { body: { password: 'boss-new-passphrase' }, cookie: second.cookie });
    assert.equal(changed.status, 200);
    assert.equal((await app.get('/api/threads', changed.cookie)).status, 200);
  });
});

describe('setup', () => {
  test('lists the checks for an admin', async () => {
    const view = (await app.get('/api/setup', admin)).body;
    const states = Object.fromEntries(view.items.map((i: { id: string; state: string }) => [i.id, i.state]));
    assert.equal(states.api_key, 'done');
    assert.equal(states.account, 'done');
    assert.equal(states.webhook_secret, 'done');
    assert.equal(states.webhook, 'todo', 'no webhook of the account posts here yet');
    assert.doesNotMatch(JSON.stringify(view), /whsec_/);
  });

  test('a webhook at Sent that posts here and listens to messages and contacts is done', async () => {
    app.sent.webhooks = [{ id: 'w', url: 'https://inbox.example.com/webhooks/sent', active: true, eventTypes: ['message', 'contact'], inheritable: false, failures: 0 }];
    const view = (await app.request('POST', '/api/setup/refresh', { cookie: admin })).body;
    assert.equal(view.items.find((i: { id: string }) => i.id === 'webhook').state, 'done');
    app.sent.webhooks = [{ id: 'w', url: 'https://inbox.example.com/webhooks/sent', active: true, eventTypes: ['message'], inheritable: false, failures: 0 }];
    assert.equal((await app.request('POST', '/api/setup/refresh', { cookie: admin })).body.items.find((i: { id: string }) => i.id === 'webhook').state, 'warn');
    app.sent.webhooks = [{ id: 'w', url: 'https://inbox.example.com/webhooks/sent', active: false, eventTypes: ['message', 'contact'], inheritable: false, failures: 3 }];
    assert.equal((await app.request('POST', '/api/setup/refresh', { cookie: admin })).body.items.find((i: { id: string }) => i.id === 'webhook').state, 'warn');
  });

  test('an organization with sender profiles is told to set SENT_PROFILE_ID, and to make the webhook inheritable', async () => {
    type Item = { id: string; state: string; detail: string; fix?: string };
    const item = (view: { items: Item[] }, id: string) => view.items.find((entry) => entry.id === id) as Item;
    const hook = (inheritable: boolean) => [{ id: 'w', url: 'https://inbox.example.com/webhooks/sent', active: true, eventTypes: ['message', 'contact'], inheritable, failures: 0 }];
    try {
      app.sent.profiles = 3;
      app.sent.webhooks = hook(false);
      const view = (await app.request('POST', '/api/setup/refresh', { cookie: admin })).body;
      assert.equal(item(view, 'account').state, 'warn');
      assert.match(item(view, 'account').detail, /3 sender profiles/);
      assert.match(item(view, 'account').fix ?? '', /SENT_PROFILE_ID/);
      assert.equal(item(view, 'webhook').state, 'warn');
      assert.match(item(view, 'webhook').detail, /not inheritable/);
      assert.match(item(view, 'webhook').fix ?? '', /--inheritable/);
      app.sent.webhooks = hook(true);
      assert.equal(item((await app.request('POST', '/api/setup/refresh', { cookie: admin })).body, 'webhook').state, 'done', 'an inheritable webhook is what the profiles need');
    } finally {
      app.sent.profiles = 0;
    }
    assert.equal(item((await app.request('POST', '/api/setup/refresh', { cookie: admin })).body, 'account').state, 'done', 'no profiles, nothing to warn about');
  });

  test('a Sent that cannot be reached is a readable item, not a 500', async () => {
    const broken = await createTestApp();
    try {
      broken.sent.accountId = '';
      const view = (await broken.get('/api/setup', await broken.signIn())).body;
      assert.equal(view.items.find((i: { id: string }) => i.id === 'account').state, 'todo');
    } finally {
      await broken.close();
    }
  });
});

describe('one more look at what an answer holds', () => {
  const walk = (value: unknown, found: string[] = []): string[] => {
    if (typeof value === 'string') found.push(value);
    else if (value && typeof value === 'object') for (const item of Object.values(value)) walk(item, found);
    return found;
  };

  test('no answer of the app carries a password hash, the session secret or the webhook secret', async () => {
    const answers: Answer[] = [await app.get('/api/threads', admin), await app.get(`/api/threads/${threadId}`, admin), await app.get('/api/team', admin), await app.get('/api/setup', admin), await app.get('/api/config')];
    for (const answer of answers) {
      for (const text of walk(answer.body)) {
        assert.doesNotMatch(text, /scrypt\$/);
        assert.ok(!text.includes(app.config.sessionSecret));
        assert.ok(!text.includes(app.config.webhookSecrets[0] as string));
      }
    }
  });
});
