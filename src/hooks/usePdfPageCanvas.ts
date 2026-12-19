import { useEffect, useState, type RefObject } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';

export function usePdfPageCanvas(
  doc: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  zoom: number,
  totalPages: number,
  scrollRootRef: RefObject<HTMLDivElement | null>,
  wrapperRef: RefObject<HTMLDivElement | null>,
  canvasRef: RefObject<HTMLCanvasElement | null>
): void {
  const alwaysVisible = totalPages <= 4 || typeof IntersectionObserver === 'undefined';
  const [observedInView, setObservedInView] = useState(pageIndex < 2);
  const inView = alwaysVisible || observedInView;

  useEffect(() => {
    if (alwaysVisible) return;
    const el = wrapperRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setObservedInView(entries[0].isIntersecting);
      },
      { root: scrollRootRef.current, rootMargin: '900px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [alwaysVisible, scrollRootRef, wrapperRef, pageIndex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!inView) {
      if (canvas && totalPages > 4) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }

    let cancelled = false;
    let task: pdfjsLib.RenderTask | null = null;
    (async () => {
      if (!canvas) return;
      try {
        const page = await doc.getPage(pageIndex + 1);
        if (cancelled) return;
        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const vp = page.getViewport({ scale: zoom * dpr });
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        task = page.render({ canvasContext: ctx, viewport: vp });
        await task.promise;
      } catch {
        // Ignore cancelled PDF.js render tasks on zoom/unmount
      }
    })();

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // Ignore cancellation errors on settled tasks
      }
    };
  }, [doc, pageIndex, zoom, inView, totalPages, canvasRef]);
}
