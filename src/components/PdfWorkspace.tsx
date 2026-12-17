import React, { useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import { ArrowRight, Check, PanelLeftClose, PanelLeftOpen, Save, ScanSearch } from 'lucide-react';
import type { DetectedField, PdfPageInfo } from '../types';
import { PageOverlay, type PageOverlayProps } from './PageOverlay';

type SharedOverlayProps = Omit<PageOverlayProps, 'pageIndex' | 'pageWidthPx' | 'pageHeightPx'>;
type FieldFilter = 'all' | 'signature' | 'initials';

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
  isScanning: boolean;
  onJumpToField: (field: DetectedField) => void;
  onJumpNext: () => void;
  onSavePdf: () => void;
  onRescan: () => void;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
}

const onActivate = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

export const PdfWorkspace: React.FC<PdfWorkspaceProps> = ({
  doc, pages, zoom, isScanning, onJumpToField, onJumpNext, onSavePdf, onRescan, scrollContainerRef, ...overlay
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [filter, setFilter] = useState<FieldFilter>('all');

  const visible = overlay.fields.filter((f) => f.status !== 'dismissed');
  const sigs = visible.filter((f) => f.kind === 'signature');
  const inits = visible.filter((f) => f.kind === 'initials');
  const actionable = visible.filter((f) => f.kind === 'signature' || f.kind === 'initials');
  const showFilterBar = sigs.length > 0 && inits.length > 0;

  const baseSidebarFields = [
    ...actionable,
    ...visible.filter((f) => f.kind === 'date' && !f.pairedFieldId),
  ].sort((a, b) => (a.pageIndex !== b.pageIndex ? a.pageIndex - b.pageIndex : a.baselineY - b.baselineY));

  const sidebarFields =
    filter === 'all' || !showFilterBar
      ? baseSidebarFields
      : baseSidebarFields.filter((f) => f.kind === filter);

  const pendingActionable = actionable.filter((f) => f.status === 'pending');
  const completedActionable = actionable.length - pendingActionable.length;
  const allCompleted = actionable.length > 0 && pendingActionable.length === 0;

  const scrollToPage = (idx: number) =>
    scrollContainerRef.current?.querySelector(`[data-page-index="${idx}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#eaedf2] relative">
      {sidebarOpen && (
        <aside className="w-64 shrink-0 bg-[#fafaf9] flex flex-col min-h-0 z-20">
          <div className="flex-1 overflow-y-auto px-5 py-6 space-y-8">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Detected Fields</h2>
                <button type="button" onClick={() => setSidebarOpen(false)} className="p-1 -mr-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition" title="Collapse sidebar" aria-label="Collapse sidebar">
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>

              {showFilterBar && (
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/70 p-0.5">
                  {([['all', 'All'], ['signature', 'Sign'], ['initials', 'Initial']] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`py-1 rounded-md text-[11px] font-semibold transition ${
                        filter === key
                          ? key === 'initials' ? 'bg-violet-600 text-white shadow-sm' : 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {visible.length === 0 ? (
                isScanning ? (
                  <p className="py-3 text-xs font-medium text-slate-500">Scanning pages…</p>
                ) : (
                  <div data-empty-state="detected-fields" className="py-3 space-y-3">
                    <p className="text-xs font-medium text-slate-500">No signature blanks found.</p>
                    <button type="button" onClick={onRescan} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-200/75 hover:bg-slate-200 text-xs font-semibold text-slate-800 transition">
                      <ScanSearch className="w-3.5 h-3.5" />
                      Re-scan
                    </button>
                  </div>
                )
              ) : (
                <ul role="list" className="space-y-1 -mx-2 max-h-[46vh] overflow-y-auto pr-1">
                  {sidebarFields.map((field, idx) => {
                    const isSig = field.kind === 'signature';
                    const isInit = field.kind === 'initials';
                    const isSigned = field.status === 'signed';
                    const isFocused = (isSig || isInit) && field.id === overlay.activeFieldId;
                    const paired = isSig && field.pairedFieldId ? visible.some((f) => f.id === field.pairedFieldId) : false;
                    return (
                      <li
                        key={field.id}
                        tabIndex={0}
                        onClick={() => onJumpToField(field)}
                        onKeyDown={onActivate(() => onJumpToField(field))}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition flex items-start gap-2.5 ${
                          isFocused && !isSigned
                            ? isInit ? 'bg-violet-100/80' : 'bg-amber-100/80'
                            : 'hover:bg-slate-200/55'
                        }`}
                      >
                        <span
                          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                            isSigned
                              ? 'bg-emerald-500'
                              : isInit
                                ? isFocused ? 'bg-violet-600' : 'bg-violet-400'
                                : !isSig
                                  ? 'bg-sky-400'
                                  : isFocused ? 'bg-amber-500' : 'bg-amber-400'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={`text-[12.5px] truncate ${isSigned ? 'font-medium text-slate-500 line-through decoration-slate-300' : isSig || isInit ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'}`}>
                              {field.labelText || (isSig ? `Signature #${idx + 1}` : isInit ? `Initial #${idx + 1}` : 'Date')}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400 shrink-0">p.{field.pageIndex + 1}</span>
                          </div>
                          {(isSig || isInit) && (
                            <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                              {isSigned
                                ? isInit ? 'Initialed' : 'Signed'
                                : isInit
                                  ? `Initial · ${Math.round(field.confidence * 100)}%`
                                  : `${paired ? 'Paired date · ' : ''}${Math.round(field.confidence * 100)}%`}
                            </div>
                          )}
                        </div>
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
                  const pAction = actionable.filter((f) => f.pageIndex === p.pageIndex);
                  const pLeft = pAction.filter((f) => f.status === 'pending').length;
                  return (
                    <li
                      key={p.pageIndex}
                      tabIndex={0}
                      onClick={() => scrollToPage(p.pageIndex)}
                      onKeyDown={onActivate(() => scrollToPage(p.pageIndex))}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg cursor-pointer hover:bg-slate-200/55 outline-none focus-visible:ring-2 focus-visible:ring-amber-400 text-[13px] text-slate-700 transition"
                    >
                      <span className="font-medium">Page {p.pageIndex + 1}</span>
                      {pLeft > 0 ? <span className="text-[11px] font-semibold text-amber-700">{pLeft} left</span> : pAction.length > 0 ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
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
            {pendingActionable.length > 0 && (
              <button type="button" onClick={onJumpNext} className="inline-flex items-center gap-2 pl-4 pr-3.5 py-2 rounded-r-lg rounded-l bg-sign-gold hover:bg-sign-goldHover text-slate-950 font-bold text-xs shadow-floating transition transform hover:translate-x-0.5 whitespace-nowrap">
                <span>{completedActionable === 0 ? 'Start' : `Next (${pendingActionable.length})`}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {allCompleted && (
              <button type="button" onClick={onSavePdf} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-floating transition whitespace-nowrap">
                <Save className="w-3.5 h-3.5" />
                <span>Save PDF</span>
              </button>
            )}
          </div>

          {overlay.tool !== 'auto' && (
            <div className="pointer-events-auto px-3.5 py-1.5 rounded-full bg-slate-900/90 text-white text-xs font-medium shadow-floating backdrop-blur flex items-center gap-2 whitespace-nowrap">
              <span className={`w-2 h-2 rounded-full animate-pulse ${overlay.tool === 'initials' ? 'bg-violet-400' : 'bg-amber-400'}`} />
              Click to place <strong className={`${overlay.tool === 'initials' ? 'text-violet-300' : 'text-amber-300'} capitalize`}>{overlay.tool}</strong>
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
              fields={overlay.fields.filter((f) => f.pageIndex === pageInfo.pageIndex)}
              stamps={overlay.stamps.filter((s) => s.pageIndex === pageInfo.pageIndex)}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
