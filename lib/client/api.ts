import type { ApiErrorBody } from './types';

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly fix: string | undefined;
  readonly body: Partial<ApiErrorBody> & Record<string, unknown>;

  constructor(status: number, body: unknown) {
    const fields = asRecord(body);
    super(text(fields.error) ?? `The request failed (${status}).`);
    this.name = 'ApiError';
    this.status = status;
    this.code = text(fields.code);
    this.fix = text(fields.fix);
    this.body = fields;
  }
}

// Where a request that answered 401 sends the browser, or null when the 401 is an answer to the sign in itself.
export function expiredSessionTarget(path: string): string | null {
  if (path === '/api/session/login') return null;
  return path.startsWith('/api/') ? '/sign-in?expired=1' : null;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      cache: 'no-store',
      ...(method !== 'GET' && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options.body ?? {}) }),
    });
  } catch {
    throw new Error('Cannot reach the server. Check the connection and try again.');
  }
  const body: unknown = await response.json().catch(() => null);
  // An answer that says it worked and cannot be read, such as one cut off when the page moves on, is an error and not an empty answer.
  if (response.ok && body === null) throw new Error('The answer of the server could not be read. Try again.');
  if (response.status === 401) {
    const target = expiredSessionTarget(path);
    if (target) window.location.href = target;
  }
  if (!response.ok) throw new ApiError(response.status, body ?? {});
  return body as T;
}
