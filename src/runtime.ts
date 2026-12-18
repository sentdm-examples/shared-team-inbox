import { createRuntime, type Runtime } from './bootstrap';

const globalStore = globalThis as typeof globalThis & { __inboxRuntime?: Promise<Runtime> };

export function getRuntime(): Promise<Runtime> {
  globalStore.__inboxRuntime ??= createRuntime().catch((err) => {
    globalStore.__inboxRuntime = undefined;
    throw err;
  });
  return globalStore.__inboxRuntime;
}
