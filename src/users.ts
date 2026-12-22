import { randomUUID } from 'node:crypto';
import type { Role } from '../lib/client/types';
import type { Config } from './config';
import { ApiError } from './errors';
import { DECOY_HASH, hashPassword, verifyPassword } from './passwords';
import { DuplicateError, type Store, type UserRow } from './store';

export const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 200;
const MAX_NAME = 60;

export interface Users {
  // The user for a user name and password, or null. A wrong name costs the same time as a wrong password.
  authenticate(username: string, password: string): Promise<UserRow | null>;
  create(input: Record<string, unknown>): Promise<UserRow>;
  update(id: string, input: Record<string, unknown>): Promise<UserRow>;
  changePassword(user: UserRow, current: unknown, next: unknown): Promise<void>;
  // Creates the first admin from ADMIN_USERNAME and ADMIN_PASSWORD when no user exists yet. Returns whether it did.
  seedAdmin(config: Pick<Config, 'adminUsername' | 'adminPassword'>): Promise<boolean>;
}

function password(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length < MIN_PASSWORD || value.length > MAX_PASSWORD) {
    throw new ApiError(400, `The ${field} must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`, { code: 'invalid_password' });
  }
  return value;
}

function displayName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (name === '' || name.length > MAX_NAME) throw new ApiError(400, `Enter a name of 1 to ${MAX_NAME} characters.`, { code: 'invalid_name' });
  return name;
}

function role(value: unknown): Role {
  if (value !== 'admin' && value !== 'agent') throw new ApiError(400, 'The role must be admin or agent.', { code: 'invalid_role' });
  return value;
}

export function createUsers(deps: { store: Store; now: () => number }): Users {
  const { store, now } = deps;
  const iso = () => new Date(now()).toISOString();

  return {
    async authenticate(username, given) {
      const user = await store.getUserByUsername(username.trim().toLowerCase());
      const ok = await verifyPassword(given, user?.passwordHash ?? DECOY_HASH);
      return user?.active && ok ? user : null;
    },

    async create(input) {
      const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
      if (!USERNAME.test(username)) throw new ApiError(400, 'The user name must be 2 to 32 characters: lowercase letters, digits, dots, dashes or underscores.', { code: 'invalid_username' });
      const passwordHash = await hashPassword(password(input.password, 'password'));
      try {
        return await store.createUser({ id: randomUUID(), username, displayName: displayName(input.displayName), role: role(input.role), passwordHash, now: iso() });
      } catch (err) {
        if (err instanceof DuplicateError) throw new ApiError(409, 'That user name is taken.', { code: 'username_taken' });
        throw err;
      }
    },

    async update(id, input) {
      const current = await store.getUser(id);
      if (!current) throw new ApiError(404, 'Person not found.');
      const patch: Parameters<Store['updateUser']>[1] = {};
      if ('displayName' in input) patch.displayName = displayName(input.displayName);
      if ('role' in input) patch.role = role(input.role);
      if ('active' in input) {
        if (typeof input.active !== 'boolean') throw new ApiError(400, 'active must be true or false.', { code: 'invalid_active' });
        patch.active = input.active;
      }
      if ('password' in input) patch.passwordHash = await hashPassword(password(input.password, 'password'));
      if (Object.keys(patch).length === 0) throw new ApiError(400, 'Send displayName, role, active or password.', { code: 'nothing_to_change' });
      const leavesAdmin = current.role === 'admin' && current.active && (patch.role === 'agent' || patch.active === false);
      if (leavesAdmin && (await store.countActiveAdmins()) <= 1) throw new ApiError(409, 'There must be at least one active admin.', { code: 'last_admin' });
      return (await store.updateUser(id, patch)) as UserRow;
    },

    async changePassword(user, current, next) {
      if (typeof current !== 'string' || !(await verifyPassword(current, user.passwordHash))) throw new ApiError(400, 'The current password is not correct.', { code: 'wrong_password' });
      await store.updateUser(user.id, { passwordHash: await hashPassword(password(next, 'new password')) });
    },

    async seedAdmin(config) {
      if ((await store.countUsers()) > 0) return false;
      try {
        await store.createUser({ id: randomUUID(), username: config.adminUsername, displayName: 'Admin', role: 'admin', passwordHash: await hashPassword(config.adminPassword), now: iso() });
        return true;
      } catch (err) {
        // Two instances starting together: the other one made it.
        if (err instanceof DuplicateError) return false;
        throw err;
      }
    },
  };
}
