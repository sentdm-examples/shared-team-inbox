import type { PublicConfig, SessionView, TeamList } from '../lib/client/types';
import { type Config, webhookUrlFor } from './config';
import { ApiError } from './errors';
import { clientAddress, HttpError, json, readJson, sameOrigin, UNKNOWN_ADDRESS } from './http';
import type { Inbox } from './inbox';
import { createLimiter } from './rate-limiter';
import { createSessionCodec } from './sessions';
import type { Setup } from './setup';
import type { Store, UserRow } from './store';
import type { Users } from './users';
import { userView } from './views';

const ADDRESS_FAILURES = 10;
const NAME_FAILURES = 5;
const TOTAL_FAILURES = 100;
const LOGIN_WINDOW_MS = 5 * 60_000;
const SIGN_IN_FAILED = 'The user name or the password is not correct.';
const TOO_MANY = 'Too many failed sign-in attempts. Wait a few minutes and try again.';
const MAX_ID = 100;

export type Access = 'public' | 'staff' | 'admin';

export interface Ctx {
  req: Request;
  url: URL;
  params: Record<string, string>;
  // The signed in person, or null on a public route without a session.
  user: UserRow | null;
  body(): Promise<Record<string, unknown>>;
}

interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  pattern: string;
  access: Access;
  handle(ctx: Ctx): Promise<Response>;
}

export interface ApiDeps {
  store: Store;
  inbox: Inbox;
  users: Users;
  setup: Setup;
  config: Config;
  now: () => number;
}

export type Api = (req: Request) => Promise<Response>;

// Every route of the app's JSON API with the access it needs. The dispatcher checks `access` before any handler runs, so a route
// cannot forget its check, and tests walk this list to prove that each one refuses an anonymous request.
export interface RouteInfo {
  method: Route['method'];
  pattern: string;
  access: Access;
}

const isJson = (req: Request) => (req.headers.get('content-type') ?? '').toLowerCase().split(';')[0]?.trim() === 'application/json';
const notFound = () => json({ error: 'Not found.' }, 404);

const decode = (value: string) => {
  try {
    return decodeURIComponent(value).slice(0, MAX_ID);
  } catch {
    return value.slice(0, MAX_ID);
  }
};

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split('/');
  const have = path.split('/');
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const piece = want[i] as string;
    const actual = have[i] as string;
    if (piece.startsWith(':')) {
      if (actual === '') return null;
      params[piece.slice(1)] = decode(actual);
    } else if (piece !== actual) return null;
  }
  return params;
}

export function createApi(deps: ApiDeps): { api: Api; routes: RouteInfo[] } {
  const { store, inbox, users, setup, config, now } = deps;
  const codec = createSessionCodec(config.sessionSecret);
  const byAddress = createLimiter(ADDRESS_FAILURES, LOGIN_WINDOW_MS, now);
  const byName = createLimiter(NAME_FAILURES, LOGIN_WINDOW_MS, now);
  const overall = createLimiter(TOTAL_FAILURES, LOGIN_WINDOW_MS, now);

  const publicConfig = (): PublicConfig => ({
    inboxName: config.inboxName,
    sandbox: config.sandbox,
    webhookUrl: config.publicBaseUrl ? webhookUrlFor(config.publicBaseUrl) : null,
    syncIntervalSeconds: config.syncIntervalSeconds,
    maxReplyChars: config.maxReplyChars,
  });

  async function userOf(req: Request): Promise<UserRow | null> {
    const claims = codec.read(req.headers.get('cookie'), now());
    if (!claims) return null;
    const user = await store.getUser(claims.userId);
    return user?.active && user.tokenVersion === claims.tokenVersion ? user : null;
  }

  const cookieFor = (req: Request, user: UserRow) => codec.issue(req, { userId: user.id, tokenVersion: user.tokenVersion }, now());

  // Every attempt is counted before the password is compared and only a success takes it back. Counting after would let a burst of
  // parallel guesses pass the check while the counters are still low.
  async function login(ctx: Ctx): Promise<Response> {
    const address = clientAddress(ctx.req, config.trustProxy);
    const known = address !== UNKNOWN_ADDRESS;
    const body = await ctx.body();
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase().slice(0, 64) : '';
    if (username === '' || typeof body.password !== 'string' || body.password === '') throw new ApiError(400, 'Enter the user name and the password.');
    const allowed = [known ? byAddress.hit(address) : true, byName.hit(username), overall.hit('all')];
    if (allowed.includes(false)) return json({ error: TOO_MANY, code: 'too_many_attempts' }, 429, { 'retry-after': String(LOGIN_WINDOW_MS / 1000) });
    const user = await users.authenticate(username, body.password);
    if (!user) return json({ error: SIGN_IN_FAILED }, 401);
    if (known) byAddress.reset(address);
    byName.reset(username);
    overall.undo('all');
    return json({ ok: true, user: userView(user) }, 200, { 'set-cookie': cookieFor(ctx.req, user) });
  }

  const staff = (ctx: Ctx): UserRow => ctx.user as UserRow;

  const routes: Route[] = [
    { method: 'GET', pattern: '/api/config', access: 'public', handle: async () => json(publicConfig()) },
    {
      method: 'GET',
      pattern: '/api/session',
      access: 'public',
      handle: async (ctx) => json((ctx.user ? { signedIn: true, user: userView(ctx.user) } : { signedIn: false }) satisfies SessionView),
    },
    { method: 'POST', pattern: '/api/session/login', access: 'public', handle: login },
    { method: 'POST', pattern: '/api/session/logout', access: 'public', handle: async (ctx) => json({ ok: true }, 200, { 'set-cookie': codec.clear(ctx.req) }) },
    {
      method: 'POST',
      pattern: '/api/session/password',
      access: 'staff',
      handle: async (ctx) => {
        const body = await ctx.body();
        await users.changePassword(staff(ctx), body.current, body.next);
        // The change ends every session of the person, so this browser is given a new one.
        const updated = (await store.getUser(staff(ctx).id)) as UserRow;
        return json({ ok: true }, 200, { 'set-cookie': cookieFor(ctx.req, updated) });
      },
    },

    {
      method: 'GET',
      pattern: '/api/threads',
      access: 'staff',
      handle: async (ctx) => {
        const q = ctx.url.searchParams;
        const limit = Number(q.get('limit') ?? 40);
        return json(await inbox.list(staff(ctx), { filter: q.get('filter'), q: q.get('q'), channel: q.get('channel'), cursor: q.get('cursor'), limit: Number.isFinite(limit) ? limit : 40 }));
      },
    },
    { method: 'GET', pattern: '/api/threads/:id', access: 'staff', handle: async (ctx) => json(await inbox.detail(staff(ctx), ctx.params.id as string, ctx.url.searchParams.get('before'))) },
    { method: 'PATCH', pattern: '/api/threads/:id', access: 'staff', handle: async (ctx) => json(await inbox.setLabel(ctx.params.id as string, (await ctx.body()).label)) },
    { method: 'POST', pattern: '/api/threads/:id/read', access: 'staff', handle: async (ctx) => json(await inbox.markRead(ctx.params.id as string)) },
    { method: 'POST', pattern: '/api/threads/:id/unread', access: 'staff', handle: async (ctx) => json(await inbox.markUnread(ctx.params.id as string)) },
    { method: 'POST', pattern: '/api/threads/:id/assign', access: 'staff', handle: async (ctx) => json(await inbox.assign(staff(ctx), ctx.params.id as string, await ctx.body())) },
    { method: 'POST', pattern: '/api/threads/:id/status', access: 'staff', handle: async (ctx) => json(await inbox.setStatus(ctx.params.id as string, (await ctx.body()).status)) },
    { method: 'POST', pattern: '/api/threads/:id/dismiss-blocked', access: 'staff', handle: async (ctx) => json(await inbox.dismissBlocked(ctx.params.id as string)) },
    { method: 'POST', pattern: '/api/threads/:id/refresh', access: 'staff', handle: async (ctx) => json(await inbox.refresh(ctx.params.id as string)) },
    { method: 'POST', pattern: '/api/threads/:id/reply', access: 'staff', handle: async (ctx) => json(await inbox.reply(staff(ctx), ctx.params.id as string, await ctx.body())) },
    { method: 'POST', pattern: '/api/threads/:id/reply-template', access: 'staff', handle: async (ctx) => json(await inbox.replyTemplate(staff(ctx), ctx.params.id as string, await ctx.body())) },
    { method: 'POST', pattern: '/api/threads/:id/notes', access: 'staff', handle: async (ctx) => json(await inbox.addNote(staff(ctx), ctx.params.id as string, (await ctx.body()).body)) },
    { method: 'DELETE', pattern: '/api/threads/:id/notes/:noteId', access: 'staff', handle: async (ctx) => json(await inbox.deleteNote(staff(ctx), ctx.params.id as string, ctx.params.noteId as string)) },
    { method: 'GET', pattern: '/api/templates', access: 'staff', handle: async (ctx) => json(await inbox.templates(ctx.url.searchParams.get('channel'))) },
    { method: 'POST', pattern: '/api/sync', access: 'staff', handle: async () => json(await inbox.sync()) },

    { method: 'GET', pattern: '/api/team', access: 'staff', handle: async () => json({ users: (await store.listUsers()).map(userView) } satisfies TeamList) },
    { method: 'POST', pattern: '/api/team', access: 'admin', handle: async (ctx) => json(userView(await users.create(await ctx.body())), 201) },
    {
      method: 'PATCH',
      pattern: '/api/team/:id',
      access: 'admin',
      handle: async (ctx) => {
        const target = ctx.params.id as string;
        const updated = await users.update(target, await ctx.body());
        // An admin who changes their own password keeps this session: the change raised the token version, so the cookie is renewed.
        const renewed: Record<string, string> = updated.id === staff(ctx).id && updated.active ? { 'set-cookie': cookieFor(ctx.req, updated) } : {};
        return json(userView(updated), 200, renewed);
      },
    },

    { method: 'GET', pattern: '/api/setup', access: 'admin', handle: async () => json(await setup.read()) },
    { method: 'POST', pattern: '/api/setup/refresh', access: 'admin', handle: async () => json(await setup.read({ fresh: true })) },
  ];

  const info: RouteInfo[] = routes.map(({ method, pattern, access }) => ({ method, pattern, access }));

  const api: Api = async (req) => {
    try {
      const url = new URL(req.url);
      const method = req.method.toUpperCase();
      if (!url.pathname.startsWith('/api/')) return notFound();
      const path = url.pathname.length > 5 ? url.pathname.replace(/\/+$/, '') : url.pathname;

      let route: Route | undefined;
      let params: Record<string, string> = {};
      const methods: string[] = [];
      for (const candidate of routes) {
        const found = matchPath(candidate.pattern, path);
        if (!found) continue;
        methods.push(candidate.method);
        if (candidate.method === method) {
          route = candidate;
          params = found;
        }
      }
      if (!route) return methods.length > 0 ? json({ error: 'That method is not allowed here.' }, 405, { allow: methods.join(', ') }) : notFound();

      if (method !== 'GET') {
        if (!isJson(req)) return json({ error: 'Send the request as application/json.' }, 415);
        if (!sameOrigin(req)) return json({ error: 'The request came from another site.' }, 403);
      }
      const user = await userOf(req);
      if (route.access !== 'public' && !user) return json({ error: 'Sign in to continue.', code: 'signed_out' }, 401);
      if (route.access === 'admin' && user?.role !== 'admin') return json({ error: 'Only an admin can do this.', code: 'admin_only' }, 403);

      let parsed: Promise<Record<string, unknown>> | null = null;
      return await route.handle({ req, url, params, user, body: () => (parsed ??= readJson(req)) });
    } catch (err) {
      if (err instanceof ApiError) return json(err.body(), err.status);
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      throw err;
    }
  };

  return { api, routes: info };
}
