import React, { useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import { PanelLeftClose, PanelLeftOpen, Trash2, X } from 'lucide-react';
import type { PdfPageInfo, PlacedStamp, SessionSaveStatus } from '../types';
import { PageOverlay, type PageOverlayProps, type PlacementTool } from './PageOverlay';

type SharedOverlayProps = Omit<PageOverlayProps, 'pageIndex' | 'pageWidthPx' | 'pageHeightPx'>;

const TOOL_LABELS: Record<Exclude<PlacementTool, 'select'>, string> = {
  signature: 'Signature',
  initials: 'Initials',
  date: 'Date',
  text: 'Text',
};

const stampLabel = (stamp: PlacedStamp): string => {
  if (stamp.kind === 'signature') return 'Signature';
  if (stamp.kind === 'initials') return 'Initials';
  if (stamp.kind === 'date') return stamp.text?.trim() || 'Date';
  return stamp.text?.trim() || 'Custom Text';
};

const PdfPageView: React.FC<
  SharedOverlayProps & {
    doc: pdfjsLib.PDFDocumentProxy;
    pageInfo: PdfPageInfo;
    totalPages: number;
    zoom: number;
    scrollRootRef: React.RefObject<HTMLDivElement>;
  }
> = ({ doc, pageInfo, totalPages, zoom, scrollRootRef, ...overlay }) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const eagerRender = totalPages <= 4 || pageInfo.pageIndex < 2;
  const [inView, setInView] = useState(eagerRender);
  const cssW = Math.round(pageInfo.width * zoom);
  const cssH = Math.round(pageInfo.height * zoom);

  useEffect(() => {
    if (totalPages <= 4 || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setInView(entries[0].isIntersecting);
      },
      { root: scrollRootRef.current, rootMargin: '900px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [totalPages, scrollRootRef, pageInfo.pageIndex]);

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
      const page = await doc.getPage(pageInfo.pageIndex + 1);
      if (cancelled) return;
      const vp = page.getViewport({ scale: zoom * Math.min(window.devicePixelRatio || 1, 2) });
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      task = page.render({ canvasContext: ctx, viewport: vp });
      try { await task.promise; } catch {}
    })();
    return () => {
      cancelled = true;
      try { task?.cancel(); } catch {}
    };
  }, [doc, pageInfo.pageIndex, zoom, inView, totalPages]);

  return (
    <div
      ref={wrapperRef}
      data-page-index={pageInfo.pageIndex}
      className="relative mx-auto bg-white shadow-page rounded-sm transition-shadow"
      style={{ width: `${cssW}px`, height: `${cssH}px` }}
    >
      <canvas ref={canvasRef} className="block w-full h-full rounded-sm" style={{ width: `${cssW}px`, height: `${cssH}px` }} />
      <PageOverlay {...overlay} pageIndex={pageInfo.pageIndex} pageWidthPx={cssW} pageHeightPx={cssH} />
      <div className="pointer-events-none absolute -bottom-6 right-0 text-[11px] font-medium text-slate-400">
        Page {pageInfo.pageIndex + 1} of {totalPages}
      </div>
    </div>
  );
};

interface PdfWorkspaceProps extends SharedOverlayProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pages: PdfPageInfo[];
  zoom: number;
  saveStatus: SessionSaveStatus;
  lastSavedAt: string | null;
  lastExportedAt: string | null;
  hasUnsavedChanges: boolean;
  onJumpToStamp: (stamp: PlacedStamp) => void;
  onCancelTool: () => void;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
}

const onActivate = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

export const PdfWorkspace: React.FC<PdfWorkspaceProps> = ({
  doc, pages, zoom, saveStatus, lastSavedAt, lastExportedAt, hasUnsavedChanges, onJumpToStamp, onCancelTool, scrollContainerRef, ...overlay
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const sortedStamps = [...overlay.stamps].sort((a, b) =>
    a.pageIndex !== b.pageIndex
      ? a.pageIndex - b.pageIndex
      : a.rect.y !== b.rect.y
        ? a.rect.y - b.rect.y
        : a.rect.x - b.rect.x
  );

  const scrollToPage = (idx: number) =>
    scrollContainerRef.current?.querySelector(`[data-page-index="${idx}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#eaedf2] relative">
      {sidebarOpen && (
        <aside className="w-64 shrink-0 bg-[#fafaf9] flex flex-col min-h-0 z-20">
          <div className="flex-1 overflow-y-auto px-5 py-6 space-y-8">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Placed Items</h2>
                  {sortedStamps.length > 0 && (
                    <span className="text-[11px] font-mono text-slate-400">{sortedStamps.length}</span>
                  )}
                </div>
                <button type="button" onClick={() => setSidebarOpen(false)} className="p-1 -mr-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition" title="Collapse sidebar" aria-label="Collapse sidebar">
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>

              {sortedStamps.length === 0 ? (
                <div data-empty-state="placed-items" className="py-3">
                  <p className="text-xs font-medium text-slate-500">No items placed yet.</p>
                </div>
              ) : (
                <ul role="list" className="space-y-1 -mx-2 max-h-[46vh] overflow-y-auto pr-1">
                  {sortedStamps.map((stamp) => {
                    const isSelected = stamp.id === overlay.selectedStampId;
                    const dotColor =
                      stamp.kind === 'signature'
                        ? 'bg-amber-500'
                        : stamp.kind === 'initials'
                          ? 'bg-violet-500'
                          : stamp.kind === 'date'
                            ? 'bg-sky-500'
                            : 'bg-slate-500';
                    return (
                      <li
                        key={stamp.id}
                        tabIndex={0}
                        onClick={() => onJumpToStamp(stamp)}
                        onKeyDown={onActivate(() => onJumpToStamp(stamp))}
                        className={`group w-full text-left px-2.5 py-1.5 rounded-lg cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition flex items-center gap-2.5 ${
                          isSelected ? 'bg-blue-100/80' : 'hover:bg-slate-200/55'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                        <div className="min-w-0 flex-1 flex items-baseline justify-between gap-2">
                          <span className="text-[12.5px] font-medium text-slate-800 truncate">
                            {stampLabel(stamp)}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400 shrink-0">p.{stamp.pageIndex + 1}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); overlay.onDeleteStamp(stamp.id); }}
                          title="Remove item"
                          aria-label="Remove item"
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-400 hover:text-rose-600 transition shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="space-y-2.5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Pages</h2>
                <span className="text-[11px] font-mono text-slate-400">{pages.length}</span>
              </div>
              <ul role="list" className="space-y-0.5 -mx-2">
                {pages.map((p) => {
                  const pageStampCount = overlay.stamps.filter((s) => s.pageIndex === p.pageIndex).length;
                  return (
                    <li
                      key={p.pageIndex}
                      tabIndex={0}
                      onClick={() => scrollToPage(p.pageIndex)}
                      onKeyDown={onActivate(() => scrollToPage(p.pageIndex))}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg cursor-pointer hover:bg-slate-200/55 outline-none focus-visible:ring-2 focus-visible:ring-amber-400 text-[13px] text-slate-700 transition"
                    >
                      <span className="font-medium">Page {p.pageIndex + 1}</span>
                      {pageStampCount > 0 && (
                        <span className="text-[11px] font-mono font-semibold text-slate-500">{pageStampCount}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          {(saveStatus !== 'idle' || Boolean(lastExportedAt)) && (
            <div
              className="shrink-0 border-t border-slate-200/80 px-5 py-2.5 flex items-center gap-2 text-[11px] text-slate-500"
              title={
                lastSavedAt
                  ? `Session auto-saved locally at ${new Date(lastSavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                  : undefined
              }
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  saveStatus === 'saving'
                    ? 'bg-amber-400 animate-pulse'
                    : saveStatus === 'error'
                      ? 'bg-rose-500'
                      : !hasUnsavedChanges && lastExportedAt
                        ? 'bg-emerald-500'
                        : 'bg-sky-500'
                }`}
              />
              <span className="truncate">
                {saveStatus === 'saving'
                  ? 'Saving draft…'
                  : saveStatus === 'error'
                    ? 'Auto-save unavailable'
                    : !hasUnsavedChanges && lastExportedAt
                      ? 'PDF exported'
                      : 'Session auto-saved'}
              </span>
            </div>
          )}
        </aside>
      )}

      <div className="flex-1 relative flex flex-col min-w-0 min-h-0">
        <div className="pointer-events-none absolute top-3.5 left-4 right-4 z-30 flex items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-2">
            {!sidebarOpen && (
              <button type="button" onClick={() => setSidebarOpen(true)} className="p-2 rounded-lg bg-white/95 shadow-md text-slate-600 hover:text-slate-900 transition" title="Show sidebar" aria-label="Show sidebar">
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
          </div>

          {overlay.tool !== 'select' && (
            <div className="pointer-events-auto px-3.5 py-1.5 rounded-full bg-slate-900/90 text-white text-xs font-medium shadow-floating backdrop-blur flex items-center gap-2 whitespace-nowrap">
              <span className={`w-2 h-2 rounded-full animate-pulse ${overlay.tool === 'initials' ? 'bg-violet-400' : 'bg-amber-400'}`} />
              <span>
                Click page to place{' '}
                <strong className={overlay.tool === 'initials' ? 'text-violet-300' : 'text-amber-300'}>
                  {TOOL_LABELS[overlay.tool]}
                </strong>
              </span>
              <button
                type="button"
                onClick={onCancelTool}
                title="Cancel placement (Esc)"
                aria-label="Cancel placement"
                className="ml-1 p-0.5 rounded-full text-slate-400 hover:text-white hover:bg-white/15 transition"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <div ref={scrollContainerRef} className="flex-1 overflow-auto pt-16 pb-14 px-8 space-y-12">
          {pages.map((pageInfo) => (
            <PdfPageView
              key={pageInfo.pageIndex}
              doc={doc}
              pageInfo={pageInfo}
              totalPages={pages.length}
              zoom={zoom}
              scrollRootRef={scrollContainerRef}
              {...overlay}
              stamps={overlay.stamps.filter((s) => s.pageIndex === pageInfo.pageIndex)}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
