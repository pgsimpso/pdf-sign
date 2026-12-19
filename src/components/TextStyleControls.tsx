import React, { useState } from 'react';
import { Check, Minus, Plus, Sparkles } from 'lucide-react';
import {
  FALLBACK_TEXT_SIZE_PT,
  MAX_TEXT_SIZE_PT,
  MIN_TEXT_SIZE_PT,
  TEXT_COLOR_PRESETS,
  TEXT_FONT_OPTIONS,
  TEXT_SIZE_PRESETS,
  getCssFontFamily,
  sanitizeTextSizePt,
  stepTextSizePt,
  type TextStyleDefaults,
} from '../lib/textStyleUtils';

interface TextStyleControlsProps {
  value: TextStyleDefaults;
  onChange: (patch: Partial<TextStyleDefaults>) => void;
  layout: 'popover' | 'settings';
  docBaselineTextSizePt?: number;
}

export const TextStyleControls: React.FC<TextStyleControlsProps> = ({
  value,
  onChange,
  layout,
  docBaselineTextSizePt,
}) => {
  const isPopover = layout === 'popover';
  const displayedPt =
    isPopover && value.sizeMode === 'auto'
      ? (docBaselineTextSizePt ?? FALLBACK_TEXT_SIZE_PT)
      : value.sizePt;
  const previewPt =
    value.sizeMode === 'auto'
      ? (isPopover ? (docBaselineTextSizePt ?? FALLBACK_TEXT_SIZE_PT) : FALLBACK_TEXT_SIZE_PT)
      : value.sizePt;
  const maxPreviewPx = isPopover ? 22 : 20;

  const [draftInput, setDraftInput] = useState<string | null>(null);
  const inputValue = draftInput ?? String(displayedPt);

  const commitSizeInput = (raw: string) => {
    setDraftInput(null);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = sanitizeTextSizePt(parsed, displayedPt);
    onChange({ sizeMode: 'fixed', sizePt: clamped });
  };

  return (
    <div className={isPopover ? 'space-y-2.5' : 'space-y-3'}>
      <div className={isPopover ? 'space-y-1.5' : 'space-y-2'}>
        <div className={isPopover ? 'flex items-center gap-1.5' : 'flex items-center gap-2'}>
          <button
            type="button"
            title={
              isPopover
                ? `Match PDF (${docBaselineTextSizePt ?? FALLBACK_TEXT_SIZE_PT}pt)`
                : "Match each PDF's font size"
            }
            aria-pressed={value.sizeMode === 'auto'}
            onClick={() => {
              setDraftInput(null);
              onChange({ sizeMode: 'auto' });
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition shrink-0 ${
              value.sizeMode === 'auto'
                ? 'bg-sign-navy text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
            }`}
          >
            <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
            <span>Match PDF</span>
          </button>

          <div
            className={`${isPopover ? 'flex-1 bg-slate-50/70' : 'bg-slate-50'} inline-flex items-center rounded-md border border-slate-200 overflow-hidden transition-opacity ${
              value.sizeMode === 'auto' ? 'opacity-60 hover:opacity-100 focus-within:opacity-100' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setDraftInput(null);
                onChange({ sizeMode: 'fixed', sizePt: stepTextSizePt(displayedPt, -1) });
              }}
              title="Smaller"
              aria-label="Decrease font size"
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-950 transition"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <div className={isPopover ? 'flex-1 flex items-center justify-center gap-0.5 px-1' : 'flex items-center gap-0.5 px-1.5'}>
              <input
                type="number"
                min={MIN_TEXT_SIZE_PT}
                max={MAX_TEXT_SIZE_PT}
                value={inputValue}
                aria-label="Font size in points"
                onChange={(e) => {
                  const nextRaw = e.target.value;
                  setDraftInput(nextRaw);
                  const n = Number.parseInt(nextRaw, 10);
                  if (Number.isFinite(n) && n >= MIN_TEXT_SIZE_PT && n <= MAX_TEXT_SIZE_PT) {
                    onChange({ sizeMode: 'fixed', sizePt: n });
                  }
                }}
                onBlur={() => commitSizeInput(inputValue)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitSizeInput(inputValue);
                  }
                }}
                className={`${isPopover ? 'w-10' : 'w-9'} bg-transparent text-center text-xs font-mono font-semibold text-slate-900 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
              />
              <span className="text-[11px] font-mono text-slate-400">pt</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setDraftInput(null);
                onChange({ sizeMode: 'fixed', sizePt: stepTextSizePt(displayedPt, 1) });
              }}
              title="Larger"
              aria-label="Increase font size"
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-950 transition"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className={`grid ${isPopover ? 'grid-cols-4' : 'grid-cols-8'} gap-1`}>
          {TEXT_SIZE_PRESETS.map((pt) => {
            const active = value.sizeMode === 'fixed' && value.sizePt === pt;
            return (
              <button
                key={pt}
                type="button"
                onClick={() => {
                  setDraftInput(null);
                  onChange({ sizeMode: 'fixed', sizePt: pt });
                }}
                className={`py-1 rounded text-xs font-mono transition ${
                  active
                    ? 'bg-sign-navy text-white font-semibold'
                    : isPopover
                      ? 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/75'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/75'
                }`}
              >
                {pt}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={
          isPopover
            ? 'border-t border-slate-100 pt-2.5 flex items-center justify-between gap-2'
            : 'flex flex-wrap items-center justify-between gap-3'
        }
      >
        <div className={isPopover ? 'inline-flex items-center rounded-md bg-slate-100 p-0.5' : 'inline-flex items-center gap-2'}>
          <div className={isPopover ? 'inline-flex items-center' : 'inline-flex items-center rounded-md bg-slate-100 p-0.5'}>
            {TEXT_FONT_OPTIONS.map((opt) => {
              const active = value.font === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ font: opt.id })}
                  style={{ fontFamily: opt.css }}
                  className={`${isPopover ? 'px-2' : 'px-2.5'} py-1 rounded text-xs transition ${
                    active ? 'bg-white text-slate-950 font-semibold shadow-sm' : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {!isPopover && (
            <>
              <button
                type="button"
                onClick={() => onChange({ bold: !value.bold })}
                title="Bold"
                aria-label="Bold"
                aria-pressed={value.bold}
                className={`w-7 h-7 rounded-md text-xs font-bold transition flex items-center justify-center ${
                  value.bold ? 'bg-sign-navy text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                }`}
              >
                B
              </button>
              <button
                type="button"
                onClick={() => onChange({ italic: !value.italic })}
                title="Italic"
                aria-label="Italic"
                aria-pressed={value.italic}
                className={`w-7 h-7 rounded-md text-xs italic font-serif transition flex items-center justify-center ${
                  value.italic ? 'bg-sign-navy text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                }`}
              >
                I
              </button>
            </>
          )}
        </div>

        {isPopover ? (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChange({ bold: !value.bold })}
              title="Bold"
              aria-label="Bold"
              aria-pressed={value.bold}
              className={`w-7 h-7 rounded-md text-xs font-bold transition flex items-center justify-center ${
                value.bold ? 'bg-sign-navy text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
              }`}
            >
              B
            </button>
            <button
              type="button"
              onClick={() => onChange({ italic: !value.italic })}
              title="Italic"
              aria-label="Italic"
              aria-pressed={value.italic}
              className={`w-7 h-7 rounded-md text-xs italic font-serif transition flex items-center justify-center ${
                value.italic ? 'bg-sign-navy text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
              }`}
            >
              I
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              {TEXT_COLOR_PRESETS.map((c) => {
                const active = value.color.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onChange({ color: c.hex })}
                    title={c.label}
                    aria-label={c.label}
                    style={{ backgroundColor: c.hex }}
                    className={`w-5 h-5 rounded-full flex items-center justify-center transition ${
                      active ? 'ring-2 ring-offset-2 ring-sign-navy' : 'hover:scale-110'
                    }`}
                  >
                    {active && <Check className="w-3 h-3 text-white stroke-[3]" />}
                  </button>
                );
              })}
            </div>
            <div className="h-8 min-w-[44px] rounded-md bg-slate-50 border border-slate-200/80 px-2 flex items-center justify-center">
              <span
                style={{
                  fontFamily: getCssFontFamily(value.font),
                  fontWeight: value.bold ? 700 : 400,
                  fontStyle: value.italic ? 'italic' : 'normal',
                  color: value.color,
                  fontSize: `${Math.min(maxPreviewPx, Math.max(11, previewPt))}px`,
                }}
                className="leading-none select-none"
              >
                Aa
              </span>
            </div>
          </div>
        )}
      </div>

      {isPopover && (
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5">
            {TEXT_COLOR_PRESETS.map((c) => {
              const active = value.color.toLowerCase() === c.hex.toLowerCase();
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onChange({ color: c.hex })}
                  title={c.label}
                  aria-label={c.label}
                  style={{ backgroundColor: c.hex }}
                  className={`w-5 h-5 rounded-full flex items-center justify-center transition ${
                    active ? 'ring-2 ring-offset-2 ring-sign-navy' : 'hover:scale-110'
                  }`}
                >
                  {active && <Check className="w-3 h-3 text-white stroke-[3]" />}
                </button>
              );
            })}
          </div>

          <div className="flex-1 min-w-[68px] h-9 rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 flex items-center justify-center overflow-hidden">
            <span
              style={{
                fontFamily: getCssFontFamily(value.font),
                fontWeight: value.bold ? 700 : 400,
                fontStyle: value.italic ? 'italic' : 'normal',
                color: value.color,
                fontSize: `${Math.min(maxPreviewPx, Math.max(11, previewPt))}px`,
              }}
              className="leading-none select-none"
            >
              Aa
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
