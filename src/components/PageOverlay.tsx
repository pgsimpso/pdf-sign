import React, { useEffect, useRef, useState } from 'react';
import { PenTool, Calendar, X, Link2, GripVertical, Check } from 'lucide-react';
import type {
  DateFormatOption,
  DetectedField,
  NormalizedRect,
  PlacedStamp,
} from '../types';
import { formatDate, getTodayFormatted } from '../lib/dateUtils';

export type PlacementTool = 'auto' | 'signature' | 'date' | 'text';

interface PageOverlayProps {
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
  onSelectStamp: (stampId: string | null) => void;
  onUpdateStamp: (stampId: string, patch: Partial<PlacedStamp>) => void;
  onDeleteStamp: (stampId: string) => void;
  onManualPlace: (pageIndex: number, normX: number, normY: number) => void;
}

const QUICK_DATE_FORMATS: DateFormatOption[] = [
  'MM/DD/YYYY',
  'YYYY-MM-DD',
  'MMM D, YYYY',
  'DD/MM/YYYY',
];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export const PageOverlay: React.FC<PageOverlayProps> = ({
  pageIndex,
  pageWidthPx,
  pageHeightPx,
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredFieldId, setHoveredFieldId] = useState<string | null>(null);
  const [editingStampId, setEditingStampId] = useState<string | null>(null);

  // Drag / Resize state
  const dragRef = useRef<{
    stampId: string;
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    origRect: NormalizedRect;
    aspect: number;
  } | null>(null);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || pageWidthPx <= 0 || pageHeightPx <= 0) return;

      const dxNorm = (e.clientX - drag.startClientX) / pageWidthPx;
      const dyNorm = (e.clientY - drag.startClientY) / pageHeightPx;

      if (drag.mode === 'move') {
        const nextX = clamp(drag.origRect.x + dxNorm, 0, 1 - drag.origRect.width);
        const nextY = clamp(drag.origRect.y + dyNorm, 0, 1 - drag.origRect.height);
        onUpdateStamp(drag.stampId, {
          rect: { ...drag.origRect, x: nextX, y: nextY },
        });
      } else {
        const nextW = clamp(drag.origRect.width + dxNorm, 0.05, 1 - drag.origRect.x);
        const nextH = clamp(drag.origRect.height + dyNorm, 0.018, 1 - drag.origRect.y);
        onUpdateStamp(drag.stampId, {
          rect: { ...drag.origRect, width: nextW, height: nextH },
        });
      }
    };

    const handlePointerUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [pageWidthPx, pageHeightPx, onUpdateStamp]);

  const pendingFields = fields.filter((f) => f.status === 'pending');

  // Identify hovered pair for visual connector line
  const hoveredField = pendingFields.find((f) => f.id === hoveredFieldId) ?? null;
  const linkedField =
    hoveredField?.pairedFieldId
      ? pendingFields.find((f) => f.id === hoveredField.pairedFieldId) ?? null
      : null;

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== containerRef.current) return;
    setEditingStampId(null);
    onSelectStamp(null);

    if (tool !== 'auto' && containerRef.current) {
      const bounds = containerRef.current.getBoundingClientRect();
      const nx = clamp((e.clientX - bounds.left) / bounds.width, 0.02, 0.92);
      const ny = clamp((e.clientY - bounds.top) / bounds.height, 0.02, 0.94);
      onManualPlace(pageIndex, nx, ny);
    }
  };

  const startDrag = (
    e: React.PointerEvent,
    stamp: PlacedStamp,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    onSelectStamp(stamp.id);
    dragRef.current = {
      stampId: stamp.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origRect: { ...stamp.rect },
      aspect: stamp.rect.width / Math.max(0.001, stamp.rect.height),
    };
  };

  return (
    <div
      ref={containerRef}
      onClick={handleBackdropClick}
      className={`absolute inset-0 select-none ${
        tool !== 'auto' ? 'cursor-crosshair' : ''
      }`}
    >
      {/* Visual SVG Pairing Connector Line when hovering a signature <-> date pair */}
      {hoveredField && linkedField && (
        <svg className="pointer-events-none absolute inset-0 w-full h-full z-10 overflow-visible">
          <line
            x1={`${(hoveredField.rect.x + hoveredField.rect.width / 2) * 100}%`}
            y1={`${(hoveredField.rect.y + hoveredField.rect.height / 2) * 100}%`}
            x2={`${(linkedField.rect.x + linkedField.rect.width / 2) * 100}%`}
            y2={`${(linkedField.rect.y + linkedField.rect.height / 2) * 100}%`}
            stroke="#f59e0b"
            strokeWidth="2"
            strokeDasharray="5 4"
            strokeOpacity="0.85"
          />
        </svg>
      )}

      {/* Pending Detected Hotspots */}
      {pendingFields.map((field) => {
        const isSig = field.kind === 'signature';
        const isActive = field.id === activeFieldId;
        const isPairedHighlight =
          hoveredField?.pairedFieldId === field.id || hoveredField?.id === field.id;
        const hasPairedDate =
          isSig &&
          Boolean(
            field.pairedFieldId &&
              pendingFields.some((other) => other.id === field.pairedFieldId)
          );

        return (
          <div
            key={field.id}
            data-field-id={field.id}
            onMouseEnter={() => setHoveredFieldId(field.id)}
            onMouseLeave={() => setHoveredFieldId(null)}
            style={{
              left: `${field.rect.x * 100}%`,
              top: `${field.rect.y * 100}%`,
              width: `${field.rect.width * 100}%`,
              height: `${field.rect.height * 100}%`,
            }}
            className="absolute z-20 group"
          >
            {isSig ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClickHotspot(field);
                }}
                title={
                  hasPairedDate
                    ? 'One-click sign: stamps signature & today’s date'
                    : 'Click to stamp signature'
                }
                className={`w-full h-full relative rounded-md border-2 border-dashed transition-all flex items-center justify-center ${
                  isActive
                    ? 'border-amber-500 bg-amber-300/30 hotspot-pulse ring-2 ring-amber-400/70'
                    : isPairedHighlight
                      ? 'border-amber-500 bg-amber-300/35 shadow-hotspot'
                      : 'border-amber-400/90 bg-amber-200/20 hover:bg-amber-300/30 hover:border-amber-500'
                }`}
              >
                {/* Iconic DocuSign-style golden Sign badge */}
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sign-gold group-hover:bg-sign-goldHover text-slate-950 font-bold text-xs shadow-hotspot border border-amber-600/30 transform group-hover:scale-[1.03] transition">
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Sign</span>
                  {hasPairedDate && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold bg-slate-950/15 px-1.5 py-0.5 rounded">
                      <Link2 className="w-2.5 h-2.5" />
                      +Date
                    </span>
                  )}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClickHotspot(field);
                }}
                title="Paired date field — fills automatically on sign, or click to stamp today’s date now"
                className={`w-full h-full relative rounded-md border-2 border-dashed transition-all flex items-center justify-center ${
                  isPairedHighlight
                    ? 'border-amber-500 bg-amber-200/45 ring-2 ring-amber-300'
                    : 'border-sky-400/80 bg-sky-100/25 hover:bg-sky-200/40 hover:border-sky-500'
                }`}
              >
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold shadow-sm transition ${
                    isPairedHighlight
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-white/95 text-sky-900 border border-sky-300'
                  }`}
                >
                  <Calendar className="w-3 h-3" />
                  <span>{getTodayFormatted(field.dateFormatHint ?? defaultDateFormat)}</span>
                </span>
              </button>
            )}

            {/* Dismiss false-positive button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismissHotspot(field.id);
              }}
              title="Dismiss hotspot"
              className="opacity-0 group-hover:opacity-100 absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-slate-800 text-white hover:bg-rose-600 flex items-center justify-center shadow transition z-30"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      })}

      {/* Stamped Signatures, Editable Dates, and Text */}
      {stamps.map((stamp) => {
        const isSelected = stamp.id === selectedStampId;
        const isEditing = stamp.id === editingStampId;
        const fontSizePx = Math.max(
          10,
          Math.round((stamp.fontSizeRatio ?? 0.0145) * pageHeightPx)
        );

        return (
          <div
            key={stamp.id}
            style={{
              left: `${stamp.rect.x * 100}%`,
              top: `${stamp.rect.y * 100}%`,
              width: `${stamp.rect.width * 100}%`,
              height: `${stamp.rect.height * 100}%`,
            }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectStamp(stamp.id);
              if (stamp.kind === 'date' || stamp.kind === 'text') {
                setEditingStampId(stamp.id);
              }
            }}
            onPointerDown={(e) => {
              if (isEditing) return;
              startDrag(e, stamp, 'move');
            }}
            className={`absolute z-30 group rounded transition ${
              isSelected || isEditing
                ? 'ring-2 ring-blue-500 bg-blue-50/15'
                : 'hover:ring-1 hover:ring-blue-400/75 hover:bg-blue-50/10'
            } ${isEditing ? 'cursor-text' : 'cursor-move'}`}
          >
            {/* Signature Stamp Content */}
            {stamp.kind === 'signature' && stamp.signatureDataUrl && (
              <div className="w-full h-full flex items-end justify-center pointer-events-none p-0.5">
                <img
                  src={stamp.signatureDataUrl}
                  alt="Stamped signature"
                  draggable={false}
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            )}

            {/* Editable Date or Text Stamp Content */}
            {(stamp.kind === 'date' || stamp.kind === 'text') && (
              <div className="w-full h-full flex items-end pb-0.5 px-0.5">
                {isEditing ? (
                  <div
                    className="relative w-full"
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <input
                      autoFocus
                      type="text"
                      value={stamp.text ?? ''}
                      onChange={(e) => onUpdateStamp(stamp.id, { text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Escape') {
                          setEditingStampId(null);
                        }
                      }}
                      style={{
                        fontSize: `${fontSizePx}px`,
                        color: stamp.fontColor || '#172542',
                      }}
                      className="w-full bg-white/95 rounded px-1 py-0 border border-blue-500 outline-none font-sans leading-tight shadow-sm"
                    />

                    {/* Quick Date Format & Picker Popover (auto-flips to right-aligned on right half of page) */}
                    {stamp.kind === 'date' && (
                      <div
                        className={`absolute top-full mt-1.5 z-50 w-60 rounded-xl bg-slate-900 text-white p-2.5 shadow-floating border border-slate-700 ${
                          stamp.rect.x > 0.52 ? 'right-0' : 'left-0'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Edit Date or Format
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingStampId(null)}
                            className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-400 hover:text-emerald-300"
                          >
                            <Check className="w-3 h-3" /> Done
                          </button>
                        </div>
                        <input
                          type="date"
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const [yy, mm, dd] = e.target.value.split('-').map(Number);
                            const picked = new Date(yy, mm - 1, dd);
                            onUpdateStamp(stamp.id, {
                              text: formatDate(picked, defaultDateFormat),
                            });
                          }}
                          className="w-full mb-2 px-2 py-1 text-xs rounded bg-slate-800 border border-slate-600 text-white"
                        />
                        <div className="grid grid-cols-2 gap-1">
                          {QUICK_DATE_FORMATS.map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() =>
                                onUpdateStamp(stamp.id, { text: getTodayFormatted(fmt) })
                              }
                              className="text-left px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 transition truncate"
                            >
                              {getTodayFormatted(fmt)}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    style={{
                      fontSize: `${fontSizePx}px`,
                      color: stamp.fontColor || '#172542',
                    }}
                    title="Click to edit date inline, or drag to reposition"
                    className="w-full truncate font-sans leading-tight tracking-tight"
                  >
                    {stamp.text}
                  </div>
                )}
              </div>
            )}

            {/* Floating Action Controls (Move hint, Delete, Resize handle) */}
            {!isEditing && (
              <>
                <div
                  className={`absolute -top-6 right-0 flex items-center gap-1 transition ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-900/90 text-white text-[10px] font-medium shadow">
                    <GripVertical className="w-2.5 h-2.5 text-slate-400" />
                    {stamp.kind === 'date' ? 'Click to edit' : 'Drag'}
                  </span>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteStamp(stamp.id);
                    }}
                    title="Remove stamp"
                    className="w-5 h-5 rounded bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>

                {/* Bottom-Right Resize Handle */}
                <div
                  onPointerDown={(e) => startDrag(e, stamp, 'resize')}
                  title="Drag to resize"
                  className={`absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-blue-600 cursor-nwse-resize shadow transition ${
                    isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
