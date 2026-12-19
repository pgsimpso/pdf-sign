import React, { useRef, useState } from 'react';
import { X, Check, RotateCw, Minus, Plus } from 'lucide-react';
import type { DateFormatOption, NormalizedRect, PdfPageInfo, PlacedStamp, TextFontFamily } from '../types';
import { formatDate, getTodayFormatted } from '../lib/dateUtils';
import { clamp } from '../lib/mathUtils';
import { wrapAngle } from '../lib/platform';
import { computeMovedRect, computeResizedRect, computeRotatedAngle } from '../lib/stampTransform';
import {
  OBJECT_SIZE_OPTIONS,
  TEXT_COLOR_PRESETS,
  TEXT_FONT_OPTIONS,
  buildResizedTextStampPatch,
  fontSizeRatioToPt,
  getCssFontFamily,
  stepTextSizePt,
} from '../lib/textStyleUtils';

export type PlacementTool = 'select' | 'signature' | 'initials' | 'date' | 'text';

export interface PageOverlayProps {
  pageIndex: number;
  pageInfo: PdfPageInfo;
  pageWidthPx: number;
  pageHeightPx: number;
  stamps: PlacedStamp[];
  selectedStampId: string | null;
  editingStampId: string | null;
  tool: PlacementTool;
  defaultDateFormat: DateFormatOption;
  onSelectStamp: (stampId: string | null) => void;
  onEditStamp: (stampId: string | null) => void;
  onUpdateStamp: (stampId: string, patch: Partial<PlacedStamp>) => void;
  onBeginTransform?: () => void;
  onDeleteStamp: (stampId: string) => void;
  onManualPlace: (pageIndex: number, normX: number, normY: number) => void;
}

const QUICK_DATE_FORMATS: DateFormatOption[] = ['MM/DD/YYYY', 'YYYY-MM-DD', 'MMM D, YYYY', 'DD/MM/YYYY'];

const formatAngle = (deg: number) => {
  const clean = Math.abs(deg) < 0.05 ? 0 : Number(deg.toFixed(1));
  return `${clean}°`;
};

const boxStyle = (r: NormalizedRect, rotation = 0): React.CSSProperties => ({
  left: `${r.x * 100}%`,
  top: `${r.y * 100}%`,
  width: `${r.width * 100}%`,
  height: `${r.height * 100}%`,
  ...(rotation ? { transform: `rotate(${rotation}deg)`, transformOrigin: 'center center' } : {}),
});

type DragState =
  | {
      id: string;
      mode: 'move' | 'resize';
      pointerId: number;
      startX: number;
      startY: number;
      orig: NormalizedRect;
      origRotation: number;
      moved: boolean;
      latestRect: NormalizedRect;
    }
  | {
      id: string;
      mode: 'rotate';
      pointerId: number;
      centerX: number;
      centerY: number;
      startPointerAngle: number;
      origRotation: number;
      moved: boolean;
      latestRotation: number;
    };

interface DragPreview {
  id: string;
  rect?: NormalizedRect;
  rotation?: number;
}

let measureCanvasCtx: CanvasRenderingContext2D | null | undefined;

function measureTextWidthPx(
  text: string,
  fontSizePx: number,
  fontFamily?: TextFontFamily,
  bold?: boolean,
  italic?: boolean
): number {
  if (!text) return 0;
  if (typeof document === 'undefined') return text.length * fontSizePx * 0.6;
  if (measureCanvasCtx === undefined) {
    try {
      measureCanvasCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCanvasCtx = null;
    }
  }
  if (!measureCanvasCtx) return text.length * fontSizePx * 0.6;
  const prefix = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}`;
  measureCanvasCtx.font = `${prefix}${fontSizePx}px ${getCssFontFamily(fontFamily)}`;
  return measureCanvasCtx.measureText(text).width;
}

export const PageOverlay: React.FC<PageOverlayProps> = ({
  pageIndex, pageInfo, pageWidthPx, pageHeightPx, stamps, selectedStampId, editingStampId, tool,
  defaultDateFormat, onSelectStamp, onEditStamp, onUpdateStamp, onBeginTransform,
  onDeleteStamp, onManualPlace,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressNextClickRef = useRef(false);
  const textEditRecordedRef = useRef<string | null>(null);

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId || pageWidthPx <= 0 || pageHeightPx <= 0) return;

    if (d.mode === 'rotate') {
      const curAngle = (Math.atan2(e.clientY - d.centerY, e.clientX - d.centerX) * 180) / Math.PI;
      const snapped = computeRotatedAngle(d.origRotation, d.startPointerAngle, curAngle, e.shiftKey);
      if (snapped !== d.origRotation) {
        d.moved = true;
        suppressNextClickRef.current = true;
      }
      d.latestRotation = snapped;
      setDragPreview({ id: d.id, rotation: snapped });
      return;
    }

    const dxPx = e.clientX - d.startX;
    const dyPx = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dxPx, dyPx) > 3) {
      d.moved = true;
      suppressNextClickRef.current = true;
    }
    if (!d.moved) return;

    const rect =
      d.mode === 'move'
        ? computeMovedRect(d.orig, dxPx, dyPx, pageWidthPx, pageHeightPx)
        : computeResizedRect(d.orig, d.origRotation, dxPx, dyPx, pageWidthPx, pageHeightPx);
    d.latestRect = rect;
    setDragPreview({ id: d.id, rect });
  };

  const finishPointerDrag = (e: React.PointerEvent, commit: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setRotatingId(null);
    setDragPreview(null);

    if (commit && d.moved) {
      onBeginTransform?.();
      if (d.mode === 'rotate') {
        onUpdateStamp(d.id, { rotation: d.latestRotation });
      } else {
        onUpdateStamp(d.id, { rect: d.latestRect });
      }
    }
  };

  const startDrag = (e: React.PointerEvent, stamp: PlacedStamp, mode: 'move' | 'resize') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    suppressNextClickRef.current = false;
    onSelectStamp(stamp.id);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      id: stamp.id,
      mode,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...stamp.rect },
      origRotation: stamp.rotation ?? 0,
      moved: false,
      latestRect: { ...stamp.rect },
    };
  };

  const startRotate = (e: React.PointerEvent, stamp: PlacedStamp) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    suppressNextClickRef.current = false;
    onSelectStamp(stamp.id);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const centerX = bounds.left + (stamp.rect.x + stamp.rect.width * 0.5) * bounds.width;
    const centerY = bounds.top + (stamp.rect.y + stamp.rect.height * 0.5) * bounds.height;
    const startPointerAngle = (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;
    setRotatingId(stamp.id);
    dragRef.current = {
      id: stamp.id,
      mode: 'rotate',
      pointerId: e.pointerId,
      centerX,
      centerY,
      startPointerAngle,
      origRotation: stamp.rotation ?? 0,
      moved: false,
      latestRotation: stamp.rotation ?? 0,
    };
  };

  const nudgeStampRotation = (stamp: PlacedStamp, delta: number) => {
    onBeginTransform?.();
    onUpdateStamp(stamp.id, { rotation: wrapAngle((stamp.rotation ?? 0) + delta) });
  };

  const resetRotation = (stampId: string) => {
    onBeginTransform?.();
    onUpdateStamp(stampId, { rotation: 0 });
  };

  const setStampFontSizePt = (stamp: PlacedStamp, nextPt: number) => {
    onBeginTransform?.();
    onUpdateStamp(stamp.id, buildResizedTextStampPatch(stamp, nextPt, pageInfo));
  };

  const nudgeFontSize = (stamp: PlacedStamp, direction: -1 | 1) => {
    const currentPt = fontSizeRatioToPt(stamp.fontSizeRatio, pageInfo);
    setStampFontSizePt(stamp, stepTextSizePt(currentPt, direction));
  };

  const updateStampText = (stamp: PlacedStamp, nextText: string, fontSizePx: number) => {
    if (textEditRecordedRef.current !== stamp.id) {
      textEditRecordedRef.current = stamp.id;
      onBeginTransform?.();
    }
    const patch: Partial<PlacedStamp> = { text: nextText };
    if (stamp.kind === 'text' && pageWidthPx > 0 && nextText.length > 0) {
      const textWidthPx = measureTextWidthPx(nextText, fontSizePx, stamp.fontFamily, stamp.fontBold, stamp.fontItalic);
      const neededWidthNorm = (textWidthPx + Math.max(18, fontSizePx * 0.8)) / pageWidthPx;
      const maxWidthNorm = Math.max(stamp.rect.width, 0.98 - stamp.rect.x);
      if (neededWidthNorm > stamp.rect.width && neededWidthNorm <= maxWidthNorm + 0.001) {
        patch.rect = {
          ...stamp.rect,
          width: clamp(neededWidthNorm, stamp.rect.width, maxWidthNorm),
        };
      } else if (neededWidthNorm > maxWidthNorm && maxWidthNorm > stamp.rect.width) {
        patch.rect = {
          ...stamp.rect,
          width: maxWidthNorm,
        };
      }
    }
    onUpdateStamp(stamp.id, patch);
  };

  const renderTextControls = (stamp: PlacedStamp, currentPt: number, isEditing: boolean) => {
    const sizeOptions = OBJECT_SIZE_OPTIONS.includes(currentPt as (typeof OBJECT_SIZE_OPTIONS)[number])
      ? OBJECT_SIZE_OPTIONS
      : [...OBJECT_SIZE_OPTIONS, currentPt].sort((a, b) => a - b);
    const activeFont = stamp.fontFamily ?? 'sans';
    const activeColor = (stamp.fontColor || '#172542').toLowerCase();
    const refocusEditor = () => {
      if (isEditing) editInputRef.current?.focus();
    };

    return (
      <>
        <button
          type="button"
          onClick={() => nudgeFontSize(stamp, -1)}
          title="Smaller"
          aria-label="Decrease text size"
          className="px-1 py-0.5 rounded hover:bg-white/15 text-[10px] font-semibold text-slate-200 hover:text-white transition"
        >
          A−
        </button>
        <select
          aria-label="Text size"
          value={currentPt}
          onChange={(e) => {
            const parsed = Number.parseInt(e.target.value, 10);
            if (Number.isFinite(parsed)) setStampFontSizePt(stamp, parsed);
            refocusEditor();
          }}
          className="bg-slate-800 hover:bg-slate-700 text-slate-100 text-[10px] font-mono rounded px-1 py-0.5 outline-none cursor-pointer transition"
        >
          {sizeOptions.map((pt) => (
            <option key={pt} value={pt} className="bg-slate-900 text-white">
              {pt}pt
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => nudgeFontSize(stamp, 1)}
          title="Larger"
          aria-label="Increase text size"
          className="px-1 py-0.5 rounded hover:bg-white/15 text-[10px] font-semibold text-slate-200 hover:text-white transition"
        >
          A+
        </button>
        <span className="mx-0.5 h-3 w-px bg-white/15" />
        <select
          aria-label="Font family"
          value={activeFont}
          onChange={(e) => {
            onBeginTransform?.();
            onUpdateStamp(stamp.id, { fontFamily: e.target.value as TextFontFamily });
            refocusEditor();
          }}
          className="bg-slate-800 hover:bg-slate-700 text-slate-100 text-[10px] rounded px-1 py-0.5 outline-none cursor-pointer transition"
        >
          {TEXT_FONT_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id} className="bg-slate-900 text-white">
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            onBeginTransform?.();
            onUpdateStamp(stamp.id, { fontBold: !stamp.fontBold });
          }}
          title="Bold"
          aria-label="Bold"
          aria-pressed={Boolean(stamp.fontBold)}
          className={`w-5 h-5 rounded text-[10px] font-bold flex items-center justify-center transition ${
            stamp.fontBold ? 'bg-amber-400 text-slate-950' : 'text-slate-200 hover:bg-white/15 hover:text-white'
          }`}
        >
          B
        </button>
        <button
          type="button"
          onClick={() => {
            onBeginTransform?.();
            onUpdateStamp(stamp.id, { fontItalic: !stamp.fontItalic });
          }}
          title="Italic"
          aria-label="Italic"
          aria-pressed={Boolean(stamp.fontItalic)}
          className={`w-5 h-5 rounded text-[10px] italic font-serif flex items-center justify-center transition ${
            stamp.fontItalic ? 'bg-amber-400 text-slate-950' : 'text-slate-200 hover:bg-white/15 hover:text-white'
          }`}
        >
          I
        </button>
        <span className="mx-0.5 h-3 w-px bg-white/15" />
        <div className="inline-flex items-center gap-1 px-0.5">
          {TEXT_COLOR_PRESETS.map((c) => {
            const isActive = activeColor === c.hex.toLowerCase();
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onBeginTransform?.();
                  onUpdateStamp(stamp.id, { fontColor: c.hex });
                }}
                title={c.label}
                aria-label={c.label}
                style={{ backgroundColor: c.hex }}
                className={`w-3 h-3 rounded-full transition ${
                  isActive ? 'ring-1 ring-white ring-offset-1 ring-offset-slate-900 scale-110' : 'opacity-80 hover:opacity-100'
                }`}
              />
            );
          })}
        </div>
      </>
    );
  };

  return (
    <div
      ref={containerRef}
      onClick={(e) => {
        if (e.target !== containerRef.current) return;
        textEditRecordedRef.current = null;
        if (editingStampId) {
          onEditStamp(null);
          onSelectStamp(null);
          return;
        }
        if (tool !== 'select' && containerRef.current) {
          const b = containerRef.current.getBoundingClientRect();
          onManualPlace(pageIndex, clamp((e.clientX - b.left) / b.width, 0.02, 0.96), clamp((e.clientY - b.top) / b.height, 0.02, 0.96));
          return;
        }
        onSelectStamp(null);
      }}
      className={`absolute inset-0 select-none ${tool !== 'select' ? 'cursor-crosshair' : ''}`}
    >
      {stamps.map((stamp) => {
        const preview = dragPreview?.id === stamp.id ? dragPreview : null;
        const activeRect = preview?.rect ?? stamp.rect;
        const rot = preview?.rotation ?? stamp.rotation ?? 0;
        const isSelected = stamp.id === selectedStampId;
        const isEditing = stamp.id === editingStampId;
        const isRotating = stamp.id === rotatingId;
        const isTextLike = stamp.kind === 'date' || stamp.kind === 'text';
        const fontSizePx = Math.max(6, Math.round((stamp.fontSizeRatio ?? 0.0145) * pageHeightPx));
        const currentPt = isTextLike ? fontSizeRatioToPt(stamp.fontSizeRatio, pageInfo) : 14;
        const textStyle: React.CSSProperties = {
          fontSize: `${fontSizePx}px`,
          color: stamp.fontColor || '#172542',
          fontFamily: getCssFontFamily(stamp.fontFamily),
          fontWeight: stamp.fontBold ? 700 : 400,
          fontStyle: stamp.fontItalic ? 'italic' : 'normal',
        };
        const showEditBarAbove = (stamp.kind === 'date' && isEditing) || activeRect.y + activeRect.height > 0.88;
        const barAnchorClass =
          activeRect.x < 0.18 ? 'left-0' : activeRect.x + activeRect.width > 0.82 ? 'right-0' : 'left-1/2';
        const barTransform =
          barAnchorClass === 'left-1/2'
            ? `translateX(-50%) rotate(${-rot}deg)`
            : `rotate(${-rot}deg)`;

        return (
          <div
            key={stamp.id}
            data-stamp-id={stamp.id}
            tabIndex={isEditing ? -1 : 0}
            style={boxStyle(activeRect, rot)}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressNextClickRef.current) {
                suppressNextClickRef.current = false;
                return;
              }
              onSelectStamp(stamp.id);
              if (isTextLike) {
                textEditRecordedRef.current = null;
                onEditStamp(stamp.id);
              }
            }}
            onPointerDown={(e) => { if (!isEditing) startDrag(e, stamp, 'move'); }}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => finishPointerDrag(e, true)}
            onPointerCancel={(e) => finishPointerDrag(e, false)}
            onKeyDown={(e) => {
              if (isEditing) return;
              if (e.key === 'Enter' && isTextLike) {
                e.preventDefault();
                textEditRecordedRef.current = null;
                onEditStamp(stamp.id);
              }
            }}
            className={`absolute z-30 group rounded outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-shadow ${
              isSelected || isEditing || isRotating
                ? 'ring-1 ring-blue-500/85 bg-blue-50/15'
                : 'hover:ring-1 hover:ring-blue-400/60 hover:bg-blue-50/10'
            } ${isEditing ? 'cursor-text' : 'cursor-move'}`}
          >
            {(stamp.kind === 'signature' || stamp.kind === 'initials') && stamp.signatureDataUrl && (
              <div className="w-full h-full flex items-end justify-center pointer-events-none p-0.5">
                <img src={stamp.signatureDataUrl} alt={stamp.kind === 'initials' ? 'Stamped initials' : 'Stamped signature'} draggable={false} className="max-w-full max-h-full object-contain" />
              </div>
            )}

            {isTextLike && (
              <div className="w-full h-full flex items-end pb-0.5 px-0.5">
                {isEditing ? (
                  <div className="relative w-full" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                    <input
                      ref={editInputRef}
                      autoFocus
                      type="text"
                      placeholder={stamp.kind === 'date' ? 'Date' : 'Text'}
                      value={stamp.text ?? ''}
                      onChange={(e) => updateStampText(stamp, e.target.value, fontSizePx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Escape') {
                          textEditRecordedRef.current = null;
                          onEditStamp(null);
                        }
                      }}
                      style={textStyle}
                      className="w-full bg-white/95 rounded px-1 py-0 ring-1 ring-blue-500 outline-none leading-tight shadow-sm"
                    />
                    {stamp.kind === 'date' && (
                      <div className={`absolute top-full mt-1.5 z-50 w-56 rounded-lg bg-slate-900 text-white p-3 shadow-floating ${activeRect.x > 0.52 ? 'right-0' : 'left-0'}`}>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Date</span>
                          <button type="button" onClick={() => onEditStamp(null)} className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-400 hover:text-emerald-300">
                            <Check className="w-3 h-3" /> Done
                          </button>
                        </div>
                        <input
                          type="date"
                          aria-label="Pick date"
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const [yy, mm, dd] = e.target.value.split('-').map(Number);
                            onBeginTransform?.();
                            onUpdateStamp(stamp.id, { text: formatDate(new Date(yy, mm - 1, dd), defaultDateFormat) });
                          }}
                          className="w-full mb-2.5 px-2 py-1 text-xs rounded bg-slate-800 text-white outline-none focus:ring-1 focus:ring-amber-400"
                        />
                        <div className="grid grid-cols-2 gap-1">
                          {(() => {
                            const seen = new Set<string>();
                            const options = QUICK_DATE_FORMATS.map((fmt) => ({
                              fmt,
                              label: getTodayFormatted(fmt),
                            })).filter(({ label }) => {
                              if (seen.has(label)) return false;
                              seen.add(label);
                              return true;
                            });
                            return options.map(({ fmt, label }, idx) => (
                              <button
                                key={fmt}
                                type="button"
                                onClick={() => {
                                  onBeginTransform?.();
                                  onUpdateStamp(stamp.id, { text: label });
                                }}
                                title={fmt}
                                className={`text-left px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 transition truncate ${
                                  options.length === 3 && idx === 2 ? 'col-span-2' : ''
                                }`}
                              >
                                {label}
                              </button>
                            ));
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={textStyle} title="Click to edit" className="w-full truncate leading-tight tracking-tight">
                    {stamp.text}
                  </div>
                )}
              </div>
            )}

            {isEditing && isTextLike && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => {
                  if ((e.target as HTMLElement).tagName !== 'SELECT') e.preventDefault();
                }}
                onClick={(e) => e.stopPropagation()}
                style={{ transform: barTransform }}
                className={`absolute ${showEditBarAbove ? '-top-9' : '-bottom-9'} ${barAnchorClass} z-50 inline-flex items-center gap-0.5 px-1.5 py-1 rounded-md bg-slate-900/95 text-white shadow-floating whitespace-nowrap`}
              >
                {renderTextControls(stamp, currentPt, true)}
              </div>
            )}

            {!isEditing && (
              <>
                <div
                  className={`absolute -top-7 left-1/2 -translate-x-1/2 flex flex-col items-center transition z-40 ${
                    isSelected || isRotating ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {isRotating && (
                    <span
                      style={{ transform: `rotate(${-rot}deg)` }}
                      className="mb-1 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono shadow whitespace-nowrap pointer-events-none"
                    >
                      {formatAngle(rot)}
                    </span>
                  )}
                  <button
                    type="button"
                    onPointerDown={(e) => startRotate(e, stamp)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={(e) => finishPointerDrag(e, true)}
                    onPointerCancel={(e) => finishPointerDrag(e, false)}
                    onDoubleClick={(e) => { e.stopPropagation(); resetRotation(stamp.id); }}
                    onClick={(e) => e.stopPropagation()}
                    title="Rotate (Shift: 15°, double-click: reset)"
                    aria-label="Rotate"
                    className="w-5 h-5 rounded-full bg-white border border-blue-500 text-blue-600 hover:bg-blue-600 hover:text-white flex items-center justify-center shadow cursor-grab active:cursor-grabbing transition"
                  >
                    <RotateCw className="w-3 h-3" />
                  </button>
                  <div className="w-px h-2 bg-blue-500/75 pointer-events-none" />
                </div>

                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onDeleteStamp(stamp.id); }}
                  title="Delete"
                  aria-label="Delete"
                  className={`absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow transition z-40 ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <X className="w-2.5 h-2.5" />
                </button>

                <div
                  onPointerDown={(e) => startDrag(e, stamp, 'resize')}
                  onPointerMove={handlePointerMove}
                  onPointerUp={(e) => finishPointerDrag(e, true)}
                  onPointerCancel={(e) => finishPointerDrag(e, false)}
                  title="Resize"
                  className={`absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-full bg-blue-600 cursor-nwse-resize shadow transition z-40 ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                />

                {isSelected && !isRotating && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    style={{ transform: barTransform }}
                    className={`absolute ${activeRect.y + activeRect.height > 0.88 ? '-top-11' : '-bottom-9'} ${barAnchorClass} z-50 inline-flex items-center gap-0.5 px-1.5 py-1 rounded-md bg-slate-900/95 text-white shadow-floating whitespace-nowrap`}
                  >
                    {isTextLike && (
                      <>
                        {renderTextControls(stamp, currentPt, false)}
                        <span className="mx-1 h-3 w-px bg-white/15" />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={(e) => nudgeStampRotation(stamp, e.shiftKey ? -5 : -0.5)}
                      title="Rotate left"
                      aria-label="Rotate left"
                      className="p-0.5 rounded hover:bg-white/15 text-slate-300 hover:text-white transition"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-1 text-[10px] font-mono text-slate-100 min-w-[34px] text-center">{formatAngle(rot)}</span>
                    <button
                      type="button"
                      onClick={(e) => nudgeStampRotation(stamp, e.shiftKey ? 5 : 0.5)}
                      title="Rotate right"
                      aria-label="Rotate right"
                      className="p-0.5 rounded hover:bg-white/15 text-slate-300 hover:text-white transition"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    {Math.abs(rot) >= 0.05 && (
                      <button
                        type="button"
                        onClick={() => resetRotation(stamp.id)}
                        title="Reset"
                        className="ml-0.5 px-1 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-mono text-amber-300 transition"
                      >
                        0°
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
