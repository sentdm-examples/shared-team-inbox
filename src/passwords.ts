import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_BYTES = 32;
const COST = 16384;
const BLOCK = 8;
const PARALLEL = 1;
const PREFIX = 'scrypt';

const derive = (password: string, salt: Buffer, cost: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { N: cost, r: BLOCK, p: PARALLEL, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });

// scrypt with a random salt. The cost is part of the text, so it can be raised later without locking anyone out.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return `${PREFIX}$${COST}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [prefix, cost, salt, key, extra] = stored.split('$');
  if (prefix !== PREFIX || !cost || !salt || !key || extra !== undefined || !/^\d+$/.test(cost)) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), Number(cost));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// A hash that nobody can match, checked when the user name is unknown so that the time taken does not tell a real name from a wrong one.
export const DECOY_HASH = `${PREFIX}$${COST}$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(KEY_BYTES, 1).toString('base64url')}`;
