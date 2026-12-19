import { useEffect, useRef, type RefObject } from 'react';

export function useOutsideDismiss(
  refs: ReadonlyArray<RefObject<HTMLElement | null>>,
  active: boolean,
  onDismiss: () => void
): void {
  const onDismissRef = useRef(onDismiss);
  const refsRef = useRef(refs);
  useEffect(() => {
    onDismissRef.current = onDismiss;
    refsRef.current = refs;
  });

  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      const clickedInside = refsRef.current.some((ref) => ref.current && target && ref.current.contains(target));
      if (!clickedInside) onDismissRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismissRef.current();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [active]);
}
