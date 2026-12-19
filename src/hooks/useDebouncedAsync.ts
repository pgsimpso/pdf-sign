import { useEffect, useRef, useState } from 'react';

export interface DebouncedAsyncState<T> {
  data: T | null;
  isLoading: boolean;
  error: string | null;
}

/**
 * Runs an async task after `delayMs` whenever `requestKey` changes (or stays idle when null).
 * Tracks `completedKey` so loading status is derived cleanly without synchronous setState in effects.
 */
export function useDebouncedAsync<T>(
  requestKey: string | null,
  task: () => Promise<T>,
  delayMs: number
): DebouncedAsyncState<T> {
  const taskRef = useRef(task);
  useEffect(() => {
    taskRef.current = task;
  });

  const [settled, setSettled] = useState<{
    key: string | null;
    data: T | null;
    error: string | null;
  }>({ key: null, data: null, error: null });

  useEffect(() => {
    if (requestKey === null || typeof window === 'undefined') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const result = await taskRef.current();
        if (!cancelled) {
          setSettled({ key: requestKey, data: result, error: null });
        }
      } catch (err) {
        if (!cancelled) {
          setSettled({
            key: requestKey,
            data: null,
            error: err instanceof Error ? err.message : 'Operation failed.',
          });
        }
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [requestKey, delayMs]);

  if (requestKey === null) {
    return { data: null, isLoading: false, error: null };
  }
  const isCurrent = settled.key === requestKey;
  return {
    data: isCurrent ? settled.data : settled.data,
    isLoading: !isCurrent,
    error: isCurrent ? settled.error : null,
  };
}
