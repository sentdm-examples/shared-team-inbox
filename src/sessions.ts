import { createHmac, timingSafeEqual } from 'node:crypto';
import { isSecure } from './http';

export const SESSION_COOKIE = 'inbox_session';
export const SESSION_MS = 12 * 60 * 60_000;

const DOMAIN = 'shared-team-inbox:session:v1';

export interface SessionClaims {
  userId: string;
  // The user's token version when the cookie was issued. A password change or a deactivation raises it, which ends the session.
  tokenVersion: number;
}

export interface SessionCodec {
  issue(req: Request, claims: SessionClaims, now: number): string;
  clear(req: Request): string;
  read(cookieHeader: string | null | undefined, now: number): SessionClaims | null;
}

const flags = (req: Request, maxAgeSeconds: number) => `HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${isSecure(req) ? '; Secure' : ''}`;

function readCookie(header: string | null | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

// A cookie holds `userId.expires.tokenVersion.signature`. It names nobody but the user it was issued to and carries nothing else.
export function createSessionCodec(secret: string): SessionCodec {
  const sign = (payload: string) => createHmac('sha256', secret).update(`${DOMAIN}\n${payload}`).digest('base64url');
  const seconds = SESSION_MS / 1000;

  return {
    issue(req, claims, now) {
      const payload = `${claims.userId}.${now + SESSION_MS}.${claims.tokenVersion}`;
      return `${SESSION_COOKIE}=${payload}.${sign(payload)}; ${flags(req, seconds)}`;
    },
    clear: (req) => `${SESSION_COOKIE}=; ${flags(req, 0)}`,
    read(header, now) {
      const [userId, expires, version, signature, extra] = (readCookie(header, SESSION_COOKIE) ?? '').split('.');
      if (!userId || !expires || !version || !signature || extra !== undefined) return null;
      if (!/^[0-9a-f-]{36}$/.test(userId) || !/^\d{1,16}$/.test(expires) || !/^\d{1,9}$/.test(version) || Number(expires) <= now) return null;
      const expected = Buffer.from(sign(`${userId}.${expires}.${version}`));
      const given = Buffer.from(signature);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
      return { userId, tokenVersion: Number(version) };
    },
  };
}
