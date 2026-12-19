import React, { useEffect, useRef, useState } from 'react';
import { X, Upload, Trash2, Check, RotateCcw, Image as ImageIcon } from 'lucide-react';
import type { AssetKind, InkColorPreset, SignatureAsset } from '../types';
import {
  deriveSignatureLabelFromFileName,
  extractSignatureFromDataUrl,
  getImageFileFromClipboardData,
  isImageFile,
  readFileAsDataUrl,
} from '../lib/signatureExtractor';

interface SignatureStudioModalProps {
  signatures: SignatureAsset[];
  activeSignatureId: string | null;
  activeInitialsId: string | null;
  initialMode?: AssetKind;
  onSelectSignature: (id: string, kind: AssetKind) => void;
  onSaveSignature: (sig: SignatureAsset) => void;
  onDeleteSignature: (id: string) => void;
  onClose: () => void;
}

type InitialsFontStyle = 'script' | 'serif' | 'clean';

const DRAW_INK_OPTIONS: Array<{ id: Exclude<InkColorPreset, 'original'>; label: string; hex: string }> = [
  { id: 'navy', label: 'Navy', hex: '#142454' },
  { id: 'black', label: 'Black', hex: '#0f172a' },
  { id: 'blue', label: 'Blue', hex: '#183ea8' },
];
const DRAW_HEX: Record<Exclude<InkColorPreset, 'original'>, string> = {
  black: '#0f172a',
  blue: '#183ea8',
  navy: '#142454',
};
const FONT_STYLES: Array<{ id: InitialsFontStyle; label: string; cssFont: string }> = [
  { id: 'script', label: 'Script', cssFont: 'italic 700 132px "Segoe Script", "Bradley Hand", "Brush Script MT", Georgia, cursive' },
  { id: 'serif', label: 'Serif', cssFont: 'italic 600 138px Georgia, "Times New Roman", serif' },
  { id: 'clean', label: 'Clean', cssFont: '600 132px "Segoe UI", Helvetica, Arial, sans-serif' },
];
const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color']);
const PASTE_SHORTCUT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ? '⌘V'
    : 'Ctrl+V';

function isTextInputElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const type = ((target as HTMLInputElement).type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function renderTypedInitialsPng(
  text: string,
  ink: Exclude<InkColorPreset, 'original'>,
  style: InitialsFontStyle
): { dataUrl: string; width: number; height: number } | null {
  const clean = text.trim().slice(0, 5);
  if (!clean || typeof document === 'undefined') return null;
  const c = Object.assign(document.createElement('canvas'), { width: 560, height: 240 });
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const preset = FONT_STYLES.find((f) => f.id === style) ?? FONT_STYLES[0];
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.font = preset.cssFont;
  ctx.fillStyle = DRAW_HEX[ink];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, c.width / 2, c.height / 2 + 4);

  const img = ctx.getImageData(0, 0, c.width, c.height);
  let minX = c.width, minY = c.height, maxX = -1, maxY = -1;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      if (img.data[(y * c.width + x) * 4 + 3] > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const pad = 10;
  const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad);
  const w = Math.min(c.width - x0, maxX - minX + 1 + pad * 2);
  const h = Math.min(c.height - y0, maxY - minY + 1 + pad * 2);
  const out = Object.assign(document.createElement('canvas'), { width: w, height: h });
  out.getContext('2d')!.drawImage(c, x0, y0, w, h, 0, 0, w, h);
  return { dataUrl: out.toDataURL('image/png'), width: w, height: h };
}

export const SignatureStudioModal: React.FC<SignatureStudioModalProps> = ({
  signatures,
  activeSignatureId,
  activeInitialsId,
  initialMode = 'signature',
  onSelectSignature,
  onSaveSignature,
  onDeleteSignature,
  onClose,
}) => {
  const [assetKind, setAssetKind] = useState<AssetKind>(initialMode);
  const [tab, setTab] = useState<'type' | 'draw' | 'extract'>(initialMode === 'initials' ? 'type' : 'extract');
  const [sigName, setSigName] = useState(initialMode === 'initials' ? 'My Initials' : 'My Signature');
  const [typedText, setTypedText] = useState('AB');
  const [typedStyle, setTypedStyle] = useState<InitialsFontStyle>('script');
  const [rawImageUrl, setRawImageUrl] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<{ url: string; w: number; h: number } | null>(null);
  const [sensitivity, setSensitivity] = useState(0.55);
  const [strokeWeight, setStrokeWeight] = useState(0.58);
  const [inkColor, setInkColor] = useState<InkColorPreset>('original');
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [drawInk, setDrawInk] = useState<Exclude<InkColorPreset, 'original'>>('navy');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastPtRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const filteredSaved = signatures.filter((s) => (s.assetKind ?? 'signature') === assetKind);
  const currentActiveId = assetKind === 'initials' ? activeInitialsId : activeSignatureId;
  const typedPreview = assetKind === 'initials' && tab === 'type' ? renderTypedInitialsPng(typedText, drawInk, typedStyle) : null;

  const switchMode = (nextKind: AssetKind) => {
    setAssetKind(nextKind);
    setRawImageUrl(null);
    setExtracted(null);
    setHasDrawn(false);
    setExtractError(null);
    setSigName(nextKind === 'initials' ? 'My Initials' : 'My Signature');
    setTab(nextKind === 'initials' ? 'type' : 'extract');
  };

  useEffect(() => {
    if (!rawImageUrl) return;
    let cancelled = false;
    setIsExtracting(true);
    setExtractError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await extractSignatureFromDataUrl(rawImageUrl, { sensitivity, strokeWeight, inkColor, autoCrop: true });
        if (!cancelled) setExtracted({ url: res.dataUrl, w: res.width, h: res.height });
      } catch (err) {
        if (!cancelled) setExtractError(err instanceof Error ? err.message : 'Extraction failed.');
      } finally {
        if (!cancelled) setIsExtracting(false);
      }
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [rawImageUrl, sensitivity, strokeWeight, inkColor]);

  const handleImageFile = async (file: File, options?: { fromClipboard?: boolean }) => {
    if (!isImageFile(file)) return setExtractError('Unsupported image.');
    setExtractError(null);
    try {
      setRawImageUrl(await readFileAsDataUrl(file));
      const derived = deriveSignatureLabelFromFileName(file.name, options?.fromClipboard);
      if (derived) setSigName(derived);
    } catch {
      setExtractError('Unreadable image.');
    }
  };

  const pasteHandlerRef = useRef<(e: ClipboardEvent) => void>(() => {});
  pasteHandlerRef.current = (e) => {
    const inTextInput = isTextInputElement(e.target);
    const imageFile = getImageFileFromClipboardData(e.clipboardData);
    const hasPlainText = Boolean(e.clipboardData?.getData('text/plain')?.trim());

    if (inTextInput && (!imageFile || hasPlainText)) return;

    if (imageFile) {
      e.preventDefault();
      void handleImageFile(imageFile, { fromClipboard: true });
    } else if (!inTextInput) {
      setExtractError('No clipboard image.');
    }
  };

  useEffect(() => {
    if (tab !== 'extract') return;
    const listener = (e: ClipboardEvent) => pasteHandlerRef.current(e);
    window.addEventListener('paste', listener);
    return () => window.removeEventListener('paste', listener);
  }, [tab]);

  const toCanvasPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = drawCanvasRef.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, time: performance.now() };
  };

  const onDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = drawCanvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    c.setPointerCapture(e.pointerId);
    const pt = toCanvasPt(e);
    lastPtRef.current = pt;
    ctx.fillStyle = DRAW_HEX[drawInk];
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
    setHasDrawn(true);
  };

  const onDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = drawCanvasRef.current;
    const prev = lastPtRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !prev || !ctx) return;
    const curr = toCanvasPt(e);
    const speed = Math.hypot(curr.x - prev.x, curr.y - prev.y) / Math.max(1, curr.time - prev.time);
    ctx.strokeStyle = DRAW_HEX[drawInk];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2.2, Math.min(5.8, 5.2 - speed * 1.4));
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(curr.x, curr.y);
    ctx.stroke();
    lastPtRef.current = curr;
  };

  const handleSave = async () => {
    const id = `${assetKind === 'initials' ? 'init' : 'sig'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    const fallbackLabel = assetKind === 'initials' ? (typedText.trim().toUpperCase() || 'My Initials') : 'My Signature';
    if (tab === 'type' && assetKind === 'initials') {
      if (!typedPreview) return;
      onSaveSignature({
        id, name: sigName.trim() || fallbackLabel, dataUrl: typedPreview.dataUrl,
        width: typedPreview.width, height: typedPreview.height, createdAt,
        sourceType: 'typed', inkColor: drawInk, assetKind: 'initials',
      });
    } else if (tab === 'extract') {
      if (!extracted) return;
      onSaveSignature({
        id, name: sigName.trim() || fallbackLabel, dataUrl: extracted.url,
        width: extracted.w || 400, height: extracted.h || 140, createdAt,
        sourceType: 'image', inkColor, assetKind,
      });
    } else {
      const c = drawCanvasRef.current;
      if (!c || !hasDrawn) return;
      const cropped = await extractSignatureFromDataUrl(c.toDataURL('image/png'), { inkColor: drawInk, strokeWeight: 0.6, autoCrop: true });
      onSaveSignature({
        id, name: sigName.trim() || fallbackLabel, dataUrl: cropped.dataUrl,
        width: cropped.width, height: cropped.height, createdAt,
        sourceType: 'drawn', inkColor: drawInk, assetKind,
      });
    }
    onClose();
  };

  const canSave =
    tab === 'type' ? Boolean(typedPreview) : tab === 'extract' ? Boolean(extracted) && !isExtracting : hasDrawn;

  const tabs: Array<['type' | 'draw' | 'extract', string]> =
    assetKind === 'initials'
      ? [['type', 'Type'], ['draw', 'Draw'], ['extract', 'Image']]
      : [['extract', 'Image'], ['draw', 'Draw']];

  const sliders: Array<[string, number, (v: number) => void, number, number, string, string]> = [
    ['Sensitivity', sensitivity, setSensitivity, 0.15, 0.88, 'Dark ink', 'Faint ink'],
    ['Weight', strokeWeight, setStrokeWeight, 0.15, 0.9, 'Thin', 'Bold'],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-6">
      <div className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-start justify-between px-8 pt-7 pb-2 gap-4">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-950 tracking-tight">Signatures</h2>
            <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5">
              {([['signature', 'Signature'], ['initials', 'Initials']] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => switchMode(k)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition ${
                    assetKind === k
                      ? k === 'initials' ? 'bg-violet-600 text-white shadow-sm' : 'bg-sign-navy text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-8 py-6 overflow-y-auto flex-1 space-y-8">
          {filteredSaved.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-baseline justify-between">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">
                  Saved
                </h3>
                <span className="text-[11px] font-mono text-slate-400">{filteredSaved.length}</span>
              </div>
              <div className="flex items-center gap-3 overflow-x-auto pb-1">
                {filteredSaved.map((sig) => {
                  const active = sig.id === currentActiveId;
                  return (
                    <div
                      key={sig.id}
                      onClick={() => { onSelectSignature(sig.id, assetKind); onClose(); }}
                      className={`group relative shrink-0 flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition ${active ? (assetKind === 'initials' ? 'bg-violet-50 ring-1 ring-violet-200' : 'bg-amber-50 ring-1 ring-amber-200') : 'bg-slate-100/70 hover:bg-slate-100'}`}
                    >
                      <div className={`${assetKind === 'initials' ? 'w-14' : 'w-20'} h-9 checkerboard-bg rounded flex items-center justify-center p-1 overflow-hidden`}>
                        <img src={sig.dataUrl} alt={sig.name} className="max-w-full max-h-full object-contain" />
                      </div>
                      <div className="pr-5 flex items-center gap-1.5">
                        <div className="text-xs font-semibold text-slate-900 max-w-[110px] truncate">{sig.name}</div>
                        {active && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onDeleteSignature(sig.id); }}
                        aria-label="Delete"
                        title="Delete"
                        className="opacity-0 group-hover:opacity-100 absolute top-1.5 right-1.5 p-1 rounded text-slate-400 hover:text-rose-600 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex items-center gap-6">
              {tabs.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => { setTab(id); setExtractError(null); }}
                  className={`pb-1.5 text-sm font-semibold transition relative ${
                    tab === id
                      ? `text-slate-950 after:absolute after:left-0 after:right-0 after:bottom-0 after:h-0.5 ${assetKind === 'initials' ? 'after:bg-violet-500' : 'after:bg-sign-gold'}`
                      : 'text-slate-400 hover:text-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Name</label>
              <input
                type="text"
                value={sigName}
                onChange={(e) => setSigName(e.target.value)}
                className="w-40 px-2.5 py-1.5 text-xs rounded-md bg-slate-100/90 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 transition"
                placeholder={assetKind === 'initials' ? 'Initials' : 'Signature'}
              />
            </div>
          </div>

          {tab === 'type' && assetKind === 'initials' ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-end">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Initials</label>
                  <input
                    type="text"
                    maxLength={5}
                    value={typedText}
                    onChange={(e) => setTypedText(e.target.value)}
                    placeholder="AB"
                    className="w-full px-3.5 py-2.5 text-lg font-semibold tracking-widest uppercase rounded-lg bg-slate-100 text-slate-950 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-400 transition"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    {FONT_STYLES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setTypedStyle(st.id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${typedStyle === st.id ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'}`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {DRAW_INK_OPTIONS.map((c) => {
                      const active = drawInk === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setDrawInk(c.id)}
                          title={c.label}
                          aria-label={c.label}
                          aria-pressed={active}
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
                </div>
              </div>

              <div className="h-36 rounded-lg checkerboard-bg flex items-center justify-center p-4">
                {typedPreview ? (
                  <img src={typedPreview.dataUrl} alt="Initials preview" className="max-h-full max-w-full object-contain" />
                ) : (
                  <span className="text-xs text-slate-400">Type initials</span>
                )}
              </div>
            </div>
          ) : tab === 'extract' ? (
            <div className="space-y-7">
              {!rawImageUrl ? (
                <div
                  data-empty-state="signature-upload"
                  onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleImageFile(f);
                  }}
                  className={`rounded-lg py-12 px-8 text-center transition-all space-y-4 ${isDragOver ? 'bg-amber-50 ring-2 ring-amber-400' : 'bg-slate-100/80'}`}
                >
                  <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImageFile(f); }} />
                  <Upload className="w-7 h-7 mx-auto text-slate-700 stroke-[1.75]" />
                  <p className="text-sm font-semibold text-slate-900">
                    Drop or paste{' '}
                    <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-xs font-medium text-slate-700 shadow-sm">
                      {PASTE_SHORTCUT}
                    </kbd>
                  </p>
                  <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-sign-navy hover:bg-slate-800 text-white text-xs font-semibold transition">
                    <ImageIcon className="w-3.5 h-3.5" />
                    Upload
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div className="space-y-2.5">
                      <div className="flex items-baseline justify-between">
                        <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Original</h3>
                        <button type="button" onClick={() => { setRawImageUrl(null); setExtracted(null); setExtractError(null); }} className="text-xs font-medium text-amber-700 hover:text-amber-900 transition">Replace</button>
                      </div>
                      <div className="h-44 rounded-lg bg-slate-100 flex items-center justify-center p-4">
                        <img src={rawImageUrl} alt="Original upload" className="max-w-full max-h-full object-contain rounded-sm" />
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex items-baseline justify-between">
                        <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-700">Preview</h3>
                        {extracted && <span className="font-mono text-[11px] text-slate-400">{extracted.w}×{extracted.h}px</span>}
                      </div>
                      <div className="h-44 rounded-lg checkerboard-bg flex items-center justify-center p-4 relative">
                        {isExtracting && <div className="absolute inset-0 bg-white/60 flex items-center justify-center text-xs font-medium text-slate-700">Extracting…</div>}
                        {extracted && <img src={extracted.url} alt="Extracted transparent asset" className="max-w-full max-h-full object-contain" />}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-6 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Ink</h3>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setInkColor('original')}
                          aria-pressed={inkColor === 'original'}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition ${
                            inkColor === 'original' ? 'bg-sign-navy text-white' : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/70'
                          }`}
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-br from-slate-800 to-blue-700" />
                          Original
                        </button>
                        <div className="flex items-center gap-2">
                          {DRAW_INK_OPTIONS.map((c) => {
                            const active = inkColor === c.id;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => setInkColor(c.id)}
                                title={c.label}
                                aria-label={c.label}
                                aria-pressed={active}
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
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
                      {sliders.map(([label, val, setter, min, max, low, high]) => (
                        <div key={label} className="space-y-1.5">
                          <div className="flex justify-between text-xs font-medium text-slate-700">
                            <span>{label}</span>
                            <span className="font-mono text-slate-400">{Math.round(val * 100)}%</span>
                          </div>
                          <input type="range" min={min} max={max} step={0.01} value={val} onChange={(e) => setter(parseFloat(e.target.value))} className="w-full accent-sign-navy" />
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>{low}</span>
                            <span>{high}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
              {extractError && <div className="text-xs font-medium text-rose-700 bg-rose-50 rounded-md px-3.5 py-2.5">{extractError}</div>}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {DRAW_INK_OPTIONS.map((c) => {
                    const active = drawInk === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDrawInk(c.id)}
                        title={c.label}
                        aria-label={c.label}
                        aria-pressed={active}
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
                <button
                  type="button"
                  onClick={() => {
                    const c = drawCanvasRef.current;
                    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
                    setHasDrawn(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>

              <div className="relative rounded-lg checkerboard-bg overflow-hidden">
                <canvas
                  ref={drawCanvasRef}
                  width={assetKind === 'initials' ? 540 : 900}
                  height={280}
                  onPointerDown={onDrawDown}
                  onPointerMove={onDrawMove}
                  onPointerUp={() => { lastPtRef.current = null; }}
                  onPointerLeave={() => { lastPtRef.current = null; }}
                  className="w-full h-56 touch-none cursor-crosshair block"
                />
                {!hasDrawn && (
                  <div data-empty-state="signature-draw" className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                    <p className="text-sm font-medium">Draw here</p>
                    <div className="w-2/3 h-px bg-slate-300/80 mt-10" />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-8 py-4 bg-slate-50/80">
          <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 rounded-md transition">Cancel</button>
          <button
            type="button"
            disabled={!canSave}
            onClick={() => void handleSave()}
            className={`inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold rounded-md disabled:opacity-40 disabled:cursor-not-allowed transition ${
              assetKind === 'initials'
                ? 'bg-violet-600 hover:bg-violet-500 text-white'
                : 'bg-sign-gold hover:bg-sign-goldHover text-slate-950'
            }`}
          >
            <Check className="w-4 h-4" />
            Save
          </button>
        </div>
      </div>
    </div>
  );
};
