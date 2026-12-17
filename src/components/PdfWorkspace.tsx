import React, { useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  PenTool,
  Calendar,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  Save,
  ScanSearch,
} from 'lucide-react';
import type {
  DateFormatOption,
  DetectedField,
  PdfPageInfo,
  PlacedStamp,
} from '../types';
import { PageOverlay, type PlacementTool } from './PageOverlay';

interface PdfPageCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageInfo: PdfPageInfo;
  zoom: number;
  fields: DetectedField[];
  stamps: PlacedStamp[];
  activeFieldId: string | null;
  selectedStampId: string | null;
  tool: PlacementTool;
  defaultDateFormat: DateFormatOption;
  onClickHotspot: (field: DetectedField) => void;
  onDismissHotspot: (fieldId: string) => void;
  onSelectStamp: (stampId: string | null) => void;
  onUpdateStamp: (stampId: string, patch: Partial<PlacedStamp>) => void;
  onDeleteStamp: (stampId: string) => void;
  onManualPlace: (pageIndex: number, normX: number, normY: number) => void;
}

const PdfPageView: React.FC<PdfPageCanvasProps> = ({
  doc,
  pageInfo,
  zoom,
  fields,
  stamps,
  activeFieldId,
  selectedStampId,
  tool,
  defaultDateFormat,
  onClickHotspot,
  onDismissHotspot,
  onSelectStamp,
  onUpdateStamp,
  onDeleteStamp,
  onManualPlace,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cssWidth = Math.round(pageInfo.width * zoom);
  const cssHeight = Math.round(pageInfo.height * zoom);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const renderPage = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const page = await doc.getPage(pageInfo.pageIndex + 1);
      if (cancelled) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: zoom * dpr });

      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
      } catch {
        // Expected when cancelled due to rapid zoom changes
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancellation cleanup
      }
    };
  }, [doc, pageInfo.pageIndex, zoom]);

  return (
    <div
      data-page-index={pageInfo.pageIndex}
      className="relative mx-auto bg-white shadow-page rounded-sm transition-shadow"
      style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
    >
      <canvas
        ref={canvasRef}
        className="block w-full h-full rounded-sm"
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      />

      <PageOverlay
        pageIndex={pageInfo.pageIndex}
        pageWidthPx={cssWidth}
        pageHeightPx={cssHeight}
        fields={fields}
        stamps={stamps}
        activeFieldId={activeFieldId}
        selectedStampId={selectedStampId}
        tool={tool}
        defaultDateFormat={defaultDateFormat}
        onClickHotspot={onClickHotspot}
        onDismissHotspot={onDismissHotspot}
        onSelectStamp={onSelectStamp}
        onUpdateStamp={onUpdateStamp}
        onDeleteStamp={onDeleteStamp}
        onManualPlace={onManualPlace}
      />

      {/* Subtle page number tag */}
      <div className="pointer-events-none absolute -bottom-6 right-0 text-[11px] font-medium text-slate-400">
        Page {pageInfo.pageIndex + 1}
      </div>
    </div>
  );
};

interface PdfWorkspaceProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pages: PdfPageInfo[];
  zoom: number;
  fields: DetectedField[];
  stamps: PlacedStamp[];
  activeFieldId: string | null;
  selectedStampId: string | null;
  tool: PlacementTool;
  defaultDateFormat: DateFormatOption;
  isScanning: boolean;
  onClickHotspot: (field: DetectedField) => void;
  onDismissHotspot: (fieldId: string) => void;
  onSelectStamp: (stampId: string | null) => void;
  onUpdateStamp: (stampId: string, patch: Partial<PlacedStamp>) => void;
  onDeleteStamp: (stampId: string) => void;
  onManualPlace: (pageIndex: number, normX: number, normY: number) => void;
  onJumpToField: (field: DetectedField) => void;
  onJumpNext: () => void;
  onSavePdf: () => void;
  onRescan: () => void;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
}

export const PdfWorkspace: React.FC<PdfWorkspaceProps> = ({
  doc,
  pages,
  zoom,
  fields,
  stamps,
  activeFieldId,
  selectedStampId,
  tool,
  defaultDateFormat,
  isScanning,
  onClickHotspot,
  onDismissHotspot,
  onSelectStamp,
  onUpdateStamp,
  onDeleteStamp,
  onManualPlace,
  onJumpToField,
  onJumpNext,
  onSavePdf,
  onRescan,
  scrollContainerRef,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const visibleFields = fields.filter((f) => f.status !== 'dismissed');
  const sigFields = visibleFields.filter((f) => f.kind === 'signature');
  const pendingSigs = sigFields.filter((f) => f.status === 'pending');
  const signedSigs = sigFields.filter((f) => f.status === 'signed');
  const allSigned = sigFields.length > 0 && pendingSigs.length === 0;

  const scrollToPage = (pageIndex: number) => {
    const el = scrollContainerRef.current?.querySelector(
      `[data-page-index="${pageIndex}"]`
    );
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#e8edf4] relative">
      {/* Left Document & Field Inspector Sidebar */}
      {sidebarOpen ? (
        <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0 z-20">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" />
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Detected Fields
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              title="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {/* Detected Hotspots Checklist */}
            <div>
              {visibleFields.length === 0 ? (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-center">
                  <div className="text-xs font-semibold text-slate-700">
                    {isScanning ? 'Analyzing pages with Vision/ML...' : 'No signature blanks detected'}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {isScanning
                      ? 'Detecting underlines, boxes, labels, and date pairings.'
                      : 'Use "+ Sign" or "+ Date" in the toolbar to stamp anywhere manually, or adjust sensitivity in Settings.'}
                  </p>
                  {!isScanning && (
                    <button
                      type="button"
                      onClick={onRescan}
                      className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-sign-navy hover:underline"
                    >
                      <ScanSearch className="w-3.5 h-3.5" />
                      Re-scan PDF
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {sigFields.map((field, idx) => {
                    const pairedDate = field.pairedFieldId
                      ? visibleFields.find((f) => f.id === field.pairedFieldId)
                      : null;
                    const isSigned = field.status === 'signed';
                    const isFocused = field.id === activeFieldId;

                    return (
                      <button
                        key={field.id}
                        type="button"
                        onClick={() => onJumpToField(field)}
                        className={`w-full text-left p-2.5 rounded-xl border transition flex items-start gap-2.5 ${
                          isSigned
                            ? 'border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50'
                            : isFocused
                              ? 'border-amber-400 bg-amber-50 ring-1 ring-amber-400'
                              : 'border-slate-200 bg-white hover:border-amber-300 hover:bg-amber-50/30'
                        }`}
                      >
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                            isSigned
                              ? 'bg-emerald-500 text-white'
                              : 'bg-sign-gold text-slate-950'
                          }`}
                        >
                          {isSigned ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <PenTool className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold text-slate-800 truncate">
                              {field.labelText || `Signature #${idx + 1}`}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              p.{field.pageIndex + 1}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            {pairedDate && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                                <Calendar className="w-2.5 h-2.5" />
                                Paired Date
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">
                              {Math.round(field.confidence * 100)}% • {field.source}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {/* Standalone unpaired dates */}
                  {visibleFields
                    .filter((f) => f.kind === 'date' && !f.pairedFieldId)
                    .map((dt) => {
                      const isSigned = dt.status === 'signed';
                      return (
                        <button
                          key={dt.id}
                          type="button"
                          onClick={() => onJumpToField(dt)}
                          className={`w-full text-left p-2 rounded-xl border transition flex items-center gap-2 ${
                            isSigned
                              ? 'border-emerald-200 bg-emerald-50/50'
                              : 'border-slate-200 bg-white hover:border-sky-300'
                          }`}
                        >
                          <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
                          <span className="text-xs font-medium text-slate-700 truncate flex-1">
                            {dt.labelText || 'Date Field'}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">
                            p.{dt.pageIndex + 1}
                          </span>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>

            {/* Pages Quick Navigator */}
            <div className="pt-3 border-t border-slate-100">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Pages ({pages.length})
              </div>
              <div className="space-y-1">
                {pages.map((p) => {
                  const pSigs = sigFields.filter((f) => f.pageIndex === p.pageIndex);
                  const pPending = pSigs.filter((f) => f.status === 'pending').length;
                  return (
                    <button
                      key={p.pageIndex}
                      type="button"
                      onClick={() => scrollToPage(p.pageIndex)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-xs text-slate-700 transition"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        Page {p.pageIndex + 1}
                      </span>
                      {pPending > 0 ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                          {pPending} to sign
                        </span>
                      ) : pSigs.length > 0 ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      {/* Scrollable PDF Pages Canvas Area with clean floating guide rail */}
      <div className="flex-1 relative flex flex-col min-w-0 min-h-0">
        {/* DocuSign-style Floating Yellow Start / Next Guide Flag */}
        <div className="pointer-events-none absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-2">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-2 rounded-lg bg-white shadow-md border border-slate-200 text-slate-600 hover:text-slate-900 transition"
                title="Show detected fields sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            {pendingSigs.length > 0 && (
              <button
                type="button"
                onClick={onJumpNext}
                className="inline-flex items-center gap-2 pl-4 pr-3.5 py-2 rounded-r-xl rounded-l-md bg-sign-gold hover:bg-sign-goldHover text-slate-950 font-bold text-xs shadow-floating border border-amber-600/30 transition transform hover:translate-x-0.5 whitespace-nowrap"
              >
                <span>{signedSigs.length === 0 ? 'Start' : `Next (${pendingSigs.length} left)`}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {allSigned && (
              <button
                type="button"
                onClick={onSavePdf}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-floating transition whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Finish &amp; Save PDF</span>
              </button>
            )}
          </div>

          {tool !== 'auto' && (
            <div className="pointer-events-auto px-3.5 py-1.5 rounded-full bg-slate-900/90 text-white text-xs font-medium shadow-floating backdrop-blur flex items-center gap-2 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              Click anywhere on a page to place a{' '}
              <strong className="text-amber-300 capitalize">{tool}</strong> stamp
            </div>
          )}
        </div>

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-auto pt-16 pb-12 px-6 space-y-12"
        >
          {pages.map((pageInfo) => (
            <PdfPageView
              key={pageInfo.pageIndex}
              doc={doc}
              pageInfo={pageInfo}
              zoom={zoom}
              fields={fields.filter((f) => f.pageIndex === pageInfo.pageIndex)}
              stamps={stamps.filter((s) => s.pageIndex === pageInfo.pageIndex)}
              activeFieldId={activeFieldId}
              selectedStampId={selectedStampId}
              tool={tool}
              defaultDateFormat={defaultDateFormat}
              onClickHotspot={onClickHotspot}
              onDismissHotspot={onDismissHotspot}
              onSelectStamp={onSelectStamp}
              onUpdateStamp={onUpdateStamp}
              onDeleteStamp={onDeleteStamp}
              onManualPlace={onManualPlace}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
