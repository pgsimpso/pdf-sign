import React, { useEffect, useRef, useState } from 'react';
import { PenTool, Calendar, X, Link2, Check, RotateCw, Minus, Plus } from 'lucide-react';
import type { DateFormatOption, DetectedField, NormalizedRect, PlacedStamp } from '../types';
import { formatDate, getTodayFormatted } from '../lib/dateUtils';
import { clamp } from '../lib/scanPreprocessor';

export type PlacementTool = 'auto' | 'signature' | 'initials' | 'date' | 'text';

export interface PageOverlayProps {
  pageIndex: number;
  pageWidthPx: number;
  pageHeightPx: number;
  fields: DetectedField[];
  stamps: PlacedStamp[];
  activeFieldId: string | null;
  selectedStampId: string | null;
  tool: PlacementTool;
  defaultDateFormat: DateFormatOption;
  onClickHotspot: (field: DetectedField) => void;
  onDismissHotspot: (fieldId: string) => void;
  onUpdateField: (fieldId: string, patch: Partial<DetectedField>) => void;
  onSelectStamp: (stampId: string | null) => void;
  onUpdateStamp: (stampId: string, patch: Partial<PlacedStamp>) => void;
  onBeginTransform?: () => void;
  onDeleteStamp: (stampId: string) => void;
  onManualPlace: (pageIndex: number, normX: number, normY: number) => void;
}

const QUICK_DATE_FORMATS: Array<[DateFormatOption, string]> = [
  ['MM/DD/YYYY', 'MM/DD/YYYY'],
  ['YYYY-MM-DD', 'YYYY-MM-DD'],
  ['MMM D, YYYY', 'Month Day'],
  ['DD/MM/YYYY', 'DD/MM/YYYY'],
];

const wrapAngle = (deg: number) => {
  let a = (((deg + 180) % 360) + 360) % 360 - 180;
  if (a === -180) a = 180;
  return a;
};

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
      kind: 'stamp';
      id: string;
      mode: 'move' | 'resize';
      startX: number;
      startY: number;
      orig: NormalizedRect;
      origRotation: number;
    }
  | {
      kind: 'stamp' | 'field';
      id: string;
      mode: 'rotate';
      centerX: number;
      centerY: number;
      startPointerAngle: number;
      origRotation: number;
    };

export const PageOverlay: React.FC<PageOverlayProps> = ({
  pageIndex, pageWidthPx, pageHeightPx, fields, stamps, activeFieldId, selectedStampId, tool,
  defaultDateFormat, onClickHotspot, onDismissHotspot, onUpdateField, onSelectStamp, onUpdateStamp,
  onBeginTransform, onDeleteStamp, onManualPlace,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredFieldId, setHoveredFieldId] = useState<string | null>(null);
  const [editingStampId, setEditingStampId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || pageWidthPx <= 0 || pageHeightPx <= 0) return;

      if (d.mode === 'rotate') {
        suppressClickRef.current = true;
        const curAngle = (Math.atan2(e.clientY - d.centerY, e.clientX - d.centerX) * 180) / Math.PI;
        const wrapped = wrapAngle(d.origRotation + (curAngle - d.startPointerAngle));
        const snapped = e.shiftKey
          ? wrapAngle(Math.round(wrapped / 15) * 15)
          : Math.abs(wrapped) < 0.35
            ? 0
            : Number(wrapped.toFixed(1));
        if (d.kind === 'stamp') onUpdateStamp(d.id, { rotation: snapped });
        else onUpdateField(d.id, { rotation: snapped });
        return;
      }

      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 3) {
        suppressClickRef.current = true;
      }

      if (d.mode === 'move') {
        const dx = (e.clientX - d.startX) / pageWidthPx;
        const dy = (e.clientY - d.startY) / pageHeightPx;
        const rect: NormalizedRect = {
          ...d.orig,
          x: clamp(d.orig.x + dx, 0, 1 - d.orig.width),
          y: clamp(d.orig.y + dy, 0, 1 - d.orig.height),
        };
        onUpdateStamp(d.id, { rect });
        return;
      }

      // Rotated resize: project pointer delta onto the rotated box's local axes while keeping top-left anchored
      const dxPx = e.clientX - d.startX;
      const dyPx = e.clientY - d.startY;
      const rad = (d.origRotation * Math.PI) / 180;
      const cosA = Math.cos(rad), sinA = Math.sin(rad);
      const localDxPx = dxPx * cosA + dyPx * sinA;
      const localDyPx = -dxPx * sinA + dyPx * cosA;
      const origWPx = d.orig.width * pageWidthPx;
      const origHPx = d.orig.height * pageHeightPx;
      const newWPx = clamp(origWPx + localDxPx, 0.028 * pageWidthPx, pageWidthPx);
      const newHPx = clamp(origHPx + localDyPx, 0.016 * pageHeightPx, pageHeightPx);
      const dW = newWPx - origWPx;
      const dH = newHPx - origHPx;
      const dCxPx = dW * 0.5 * cosA - dH * 0.5 * sinA;
      const dCyPx = dW * 0.5 * sinA + dH * 0.5 * cosA;
      const origCxPx = (d.orig.x + d.orig.width * 0.5) * pageWidthPx;
      const origCyPx = (d.orig.y + d.orig.height * 0.5) * pageHeightPx;
      const width = newWPx / pageWidthPx;
      const height = newHPx / pageHeightPx;
      const rect: NormalizedRect = {
        x: clamp((origCxPx + dCxPx - newWPx * 0.5) / pageWidthPx, 0, Math.max(0, 1 - width)),
        y: clamp((origCyPx + dCyPx - newHPx * 0.5) / pageHeightPx, 0, Math.max(0, 1 - height)),
        width,
        height,
      };
      onUpdateStamp(d.id, { rect });
    };

    const onUp = () => {
      if (suppressClickRef.current) {
        window.setTimeout(() => { suppressClickRef.current = false; }, 120);
      }
      dragRef.current = null;
      setRotatingId(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [pageWidthPx, pageHeightPx, onUpdateStamp, onUpdateField]);

  const pendingFields = fields.filter((f) => f.status === 'pending');
  const hoveredField = pendingFields.find((f) => f.id === hoveredFieldId) ?? null;
  const linkedField = hoveredField?.pairedFieldId
    ? pendingFields.find((f) => f.id === hoveredField.pairedFieldId) ?? null
    : null;

  const startDrag = (e: React.PointerEvent, stamp: PlacedStamp, mode: 'move' | 'resize') => {
    e.stopPropagation();
    onSelectStamp(stamp.id);
    onBeginTransform?.();
    dragRef.current = {
      kind: 'stamp',
      id: stamp.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...stamp.rect },
      origRotation: stamp.rotation ?? 0,
    };
  };

  const startRotate = (e: React.PointerEvent, kind: 'stamp' | 'field', id: string, rect: NormalizedRect, rotation = 0) => {
    e.stopPropagation();
    e.preventDefault();
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    if (kind === 'stamp') onSelectStamp(id);
    onBeginTransform?.();
    const centerX = bounds.left + (rect.x + rect.width * 0.5) * bounds.width;
    const centerY = bounds.top + (rect.y + rect.height * 0.5) * bounds.height;
    const startPointerAngle = (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;
    setRotatingId(id);
    dragRef.current = { kind, id, mode: 'rotate', centerX, centerY, startPointerAngle, origRotation: rotation };
  };

  const nudgeStampRotation = (stamp: PlacedStamp, delta: number) => {
    onBeginTransform?.();
    const next = wrapAngle((stamp.rotation ?? 0) + delta);
    onUpdateStamp(stamp.id, { rotation: Math.abs(next) < 0.05 ? 0 : Number(next.toFixed(1)) });
  };

  const resetRotation = (kind: 'stamp' | 'field', id: string) => {
    onBeginTransform?.();
    if (kind === 'stamp') onUpdateStamp(id, { rotation: 0 });
    else onUpdateField(id, { rotation: 0 });
  };

  return (
    <div
      ref={containerRef}
      onClick={(e) => {
        if (e.target !== containerRef.current) return;
        setEditingStampId(null);
        onSelectStamp(null);
        if (tool !== 'auto' && containerRef.current) {
          const b = containerRef.current.getBoundingClientRect();
          onManualPlace(pageIndex, clamp((e.clientX - b.left) / b.width, 0.02, 0.92), clamp((e.clientY - b.top) / b.height, 0.02, 0.94));
        }
      }}
      className={`absolute inset-0 select-none ${tool !== 'auto' ? 'cursor-crosshair' : ''}`}
    >
      {hoveredField && linkedField && (
        <svg className="pointer-events-none absolute inset-0 w-full h-full z-10 overflow-visible">
          <line
            x1={`${(hoveredField.rect.x + hoveredField.rect.width / 2) * 100}%`}
            y1={`${(hoveredField.rect.y + hoveredField.rect.height / 2) * 100}%`}
            x2={`${(linkedField.rect.x + linkedField.rect.width / 2) * 100}%`}
            y2={`${(linkedField.rect.y + linkedField.rect.height / 2) * 100}%`}
            stroke="#f59e0b"
            strokeWidth="1.75"
            strokeDasharray="4 4"
            strokeOpacity="0.85"
          />
        </svg>
      )}

      {pendingFields.map((field) => {
        const isSig = field.kind === 'signature';
        const isInit = field.kind === 'initials';
        const isActive = field.id === activeFieldId;
        const isRotating = field.id === rotatingId;
        const rot = field.rotation ?? 0;
        const isPairedHighlight = hoveredField?.pairedFieldId === field.id || hoveredField?.id === field.id;
        const hasPairedDate = isSig && Boolean(field.pairedFieldId && pendingFields.some((o) => o.id === field.pairedFieldId));
        const boxPxW = field.rect.width * pageWidthPx;
        const compactInit = isInit && boxPxW < 64;

        return (
          <div
            key={field.id}
            data-field-id={field.id}
            onMouseEnter={() => setHoveredFieldId(field.id)}
            onMouseLeave={() => setHoveredFieldId(null)}
            style={boxStyle(field.rect, rot)}
            className="absolute z-20 group"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (suppressClickRef.current) return;
                onClickHotspot(field);
              }}
              title={
                isSig
                  ? hasPairedDate ? 'Click to stamp signature and today’s date' : 'Click to stamp signature'
                  : isInit
                    ? `Click to stamp initials (${field.labelText || 'Initials'})`
                    : `Paired date (${getTodayFormatted(field.dateFormatHint ?? defaultDateFormat)})`
              }
              className={`w-full h-full relative rounded transition-all flex items-center justify-center ${
                isSig
                  ? `border border-dashed border-amber-500/75 ${isActive ? 'bg-amber-300/25 hotspot-pulse' : isPairedHighlight ? 'bg-amber-300/30' : 'bg-amber-200/18 hover:bg-amber-300/28'}`
                  : isInit
                    ? `border border-dashed border-violet-500/80 ${isActive ? 'bg-violet-300/30 hotspot-pulse' : 'bg-violet-200/22 hover:bg-violet-300/35'}`
                    : isPairedHighlight ? 'bg-amber-200/40 border border-dashed border-amber-500/60' : 'bg-sky-200/25 hover:bg-sky-200/45 border border-dashed border-sky-400/50'
              }`}
            >
              {isSig ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-sign-gold group-hover:bg-sign-goldHover text-slate-950 font-bold text-xs shadow-hotspot transform group-hover:scale-[1.03] transition">
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Sign</span>
                  {hasPairedDate && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold bg-slate-950/12 px-1.5 py-0.5 rounded">
                      <Link2 className="w-2.5 h-2.5" />
                      +Date
                    </span>
                  )}
                </span>
              ) : isInit ? (
                <span className={`inline-flex items-center justify-center rounded bg-violet-600 group-hover:bg-violet-500 text-white font-bold shadow-sm transform group-hover:scale-[1.04] transition leading-none whitespace-nowrap ${compactInit ? 'px-1 py-0.5 text-[9px]' : 'px-1.5 py-0.5 text-[10px]'}`}>
                  {compactInit ? 'Init' : 'Initial'}
                </span>
              ) : (
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold shadow-sm transition ${isPairedHighlight ? 'bg-amber-400 text-slate-950' : 'bg-white/95 text-sky-900'}`}>
                  <Calendar className="w-3 h-3" />
                  <span>Date</span>
                </span>
              )}
            </button>

            <div
              className={`absolute -top-7 left-1/2 -translate-x-1/2 flex flex-col items-center transition z-30 ${
                isRotating ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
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
                onPointerDown={(e) => startRotate(e, 'field', field.id, field.rect, rot)}
                onDoubleClick={(e) => { e.stopPropagation(); resetRotation('field', field.id); }}
                onClick={(e) => e.stopPropagation()}
                title="Drag to rotate field (Shift snaps 15°, double-click resets)"
                aria-label="Rotate field"
                className="w-5 h-5 rounded-full bg-white border border-amber-500 text-amber-700 hover:bg-amber-500 hover:text-slate-950 flex items-center justify-center shadow cursor-grab active:cursor-grabbing transition"
              >
                <RotateCw className="w-3 h-3" />
              </button>
              <div className="w-px h-2 bg-amber-500/75 pointer-events-none" />
            </div>

            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onDismissHotspot(field.id); }}
              title="Dismiss hotspot"
              aria-label="Dismiss hotspot"
              className="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 w-4 h-4 rounded-full bg-slate-800/90 text-white hover:bg-rose-600 flex items-center justify-center shadow transition z-30"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          </div>
        );
      })}

      {stamps.map((stamp) => {
        const isSelected = stamp.id === selectedStampId;
        const isEditing = stamp.id === editingStampId;
        const isRotating = stamp.id === rotatingId;
        const rot = stamp.rotation ?? 0;
        const fontSizePx = Math.max(10, Math.round((stamp.fontSizeRatio ?? 0.0145) * pageHeightPx));
        const textStyle = { fontSize: `${fontSizePx}px`, color: stamp.fontColor || '#172542' };

        return (
          <div
            key={stamp.id}
            data-stamp-id={stamp.id}
            style={boxStyle(stamp.rect, rot)}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressClickRef.current) return;
              onSelectStamp(stamp.id);
              if (stamp.kind === 'date' || stamp.kind === 'text') setEditingStampId(stamp.id);
            }}
            onPointerDown={(e) => { if (!isEditing) startDrag(e, stamp, 'move'); }}
            className={`absolute z-30 group rounded transition-shadow ${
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

            {(stamp.kind === 'date' || stamp.kind === 'text') && (
              <div className="w-full h-full flex items-end pb-0.5 px-0.5">
                {isEditing ? (
                  <div className="relative w-full" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                    <input
                      autoFocus
                      type="text"
                      value={stamp.text ?? ''}
                      onChange={(e) => onUpdateStamp(stamp.id, { text: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setEditingStampId(null); }}
                      style={textStyle}
                      className="w-full bg-white/95 rounded px-1 py-0 ring-1 ring-blue-500 outline-none font-sans leading-tight shadow-sm"
                    />
                    {stamp.kind === 'date' && (
                      <div className={`absolute top-full mt-1.5 z-50 w-56 rounded-lg bg-slate-900 text-white p-3 shadow-floating ${stamp.rect.x > 0.52 ? 'right-0' : 'left-0'}`}>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Edit Date</span>
                          <button type="button" onClick={() => setEditingStampId(null)} className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-400 hover:text-emerald-300">
                            <Check className="w-3 h-3" /> Done
                          </button>
                        </div>
                        <input
                          type="date"
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const [yy, mm, dd] = e.target.value.split('-').map(Number);
                            onUpdateStamp(stamp.id, { text: formatDate(new Date(yy, mm - 1, dd), defaultDateFormat) });
                          }}
                          className="w-full mb-2.5 px-2 py-1 text-xs rounded bg-slate-800 text-white outline-none focus:ring-1 focus:ring-amber-400"
                        />
                        <div className="grid grid-cols-2 gap-1">
                          {QUICK_DATE_FORMATS.map(([fmt, label]) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => onUpdateStamp(stamp.id, { text: getTodayFormatted(fmt) })}
                              title={getTodayFormatted(fmt)}
                              className="text-left px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 transition truncate"
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={textStyle} title="Click to edit, or drag to move" className="w-full truncate font-sans leading-tight tracking-tight">
                    {stamp.text}
                  </div>
                )}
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
                    onPointerDown={(e) => startRotate(e, 'stamp', stamp.id, stamp.rect, rot)}
                    onDoubleClick={(e) => { e.stopPropagation(); resetRotation('stamp', stamp.id); }}
                    onClick={(e) => e.stopPropagation()}
                    title="Drag to rotate (Shift snaps 15°, double-click resets)"
                    aria-label="Rotate stamp"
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
                  title="Remove stamp"
                  aria-label="Remove stamp"
                  className={`absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow transition z-40 ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <X className="w-2.5 h-2.5" />
                </button>

                <div
                  onPointerDown={(e) => startDrag(e, stamp, 'resize')}
                  title="Resize"
                  className={`absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-full bg-blue-600 cursor-nwse-resize shadow transition z-40 ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                />

                {isSelected && !isRotating && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    style={{ transform: `translateX(-50%) rotate(${-rot}deg)` }}
                    className="absolute -bottom-8 left-1/2 z-50 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-900/95 text-white shadow-floating whitespace-nowrap"
                  >
                    <button
                      type="button"
                      onClick={(e) => nudgeStampRotation(stamp, e.shiftKey ? -5 : -0.5)}
                      title="Rotate counter-clockwise 0.5° (Shift: 5°)"
                      aria-label="Rotate left"
                      className="p-0.5 rounded hover:bg-white/15 text-slate-300 hover:text-white transition"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-1 text-[10px] font-mono text-slate-100 min-w-[34px] text-center">{formatAngle(rot)}</span>
                    <button
                      type="button"
                      onClick={(e) => nudgeStampRotation(stamp, e.shiftKey ? 5 : 0.5)}
                      title="Rotate clockwise 0.5° (Shift: 5°)"
                      aria-label="Rotate right"
                      className="p-0.5 rounded hover:bg-white/15 text-slate-300 hover:text-white transition"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    {Math.abs(rot) >= 0.05 && (
                      <button
                        type="button"
                        onClick={() => resetRotation('stamp', stamp.id)}
                        title="Reset rotation to 0°"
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
