import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { exclusive } from './guide';

interface LoadState<T> {
  path: string | null;
  data: T | null;
  error: unknown;
}

export interface Loaded<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (data: T) => void;
}

// Keeps showing the previous data while a reload runs. A changed path starts from loading again.
export function useLoad<T>(path: string): Loaded<T> {
  const [state, setState] = useState<LoadState<T>>({ path: null, data: null, error: null });
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const id = ++latest.current;
    try {
      const data = await api<T>(path);
      if (id === latest.current) setState({ path, data, error: null });
    } catch (error) {
      if (id === latest.current) setState((prev) => ({ path, data: prev.path === path ? prev.data : null, error }));
    }
  }, [path]);

  // Data from an action wins over a poll that was already on its way, so an old answer cannot undo it.
  const setData = useCallback(
    (data: T) => {
      latest.current += 1;
      setState({ path, data, error: null });
    },
    [path],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: !current, reload, setData };
}

export type Attempt<T> = { ok: true; value: T } | { ok: false };

export interface Action {
  pending: boolean;
  error: unknown;
  run: <T>(task: () => Promise<T>) => Promise<Attempt<T>>;
  clear: () => void;
}

export function useAction(): Action {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // A second call while one runs is ignored, so a double click or Enter twice cannot submit twice.
  const once = useRef(exclusive());

  const run = useCallback(async <T>(task: () => Promise<T>): Promise<Attempt<T>> => {
    try {
      const outcome = await once.current(() => {
        setPending(true);
        setError(null);
        return task();
      });
      if (!outcome.ran) return { ok: false };
      setPending(false);
      return { ok: true, value: outcome.value };
    } catch (caught) {
      setError(caught);
      setPending(false);
      return { ok: false };
    }
  }, []);

  const clear = useCallback(() => setError(null), []);
  return { pending, error, run, clear };
}

// Calls the callback on a timer while the tab is visible, and once when the tab becomes visible again.
export function useVisibleInterval(callback: () => void, ms: number, enabled = true): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  });

  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === 'visible') saved.current();
    };
    const id = setInterval(tick, ms);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [ms, enabled]);
}

// The value after it stopped changing for `ms`.
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

// The current time, refreshed every `ms`, so relative times and the WhatsApp countdown stay current.
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const CHANGED = 'inbox:changed';

// The open thread tells the list pane that a read state, an assignment or a status changed, so the list does not wait for its next poll.
export const notifyInboxChanged = (): void => {
  window.dispatchEvent(new Event(CHANGED));
};

export function useInboxChanged(callback: () => void): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  });
  useEffect(() => {
    const handler = () => saved.current();
    window.addEventListener(CHANGED, handler);
    return () => window.removeEventListener(CHANGED, handler);
  }, []);
}
