import { useCallback, useEffect, useRef, useState } from 'react';
import type { ToastItem } from '../components/ToastContainer';

export function useToasts(autoDismissMs = 6500) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef(new Map<string, number>());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => {
        const evicted = prev.slice(0, Math.max(0, prev.length - 3));
        for (const item of evicted) {
          const t = timersRef.current.get(item.id);
          if (t !== undefined) {
            window.clearTimeout(t);
            timersRef.current.delete(item.id);
          }
        }
        return [...prev.slice(-3), { ...toast, id }];
      });
      if (typeof window !== 'undefined') {
        const timer = window.setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, autoDismissMs);
        timersRef.current.set(id, timer);
      }
    },
    [autoDismissMs]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return { toasts, pushToast, dismissToast };
}
