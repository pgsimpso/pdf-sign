import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Upload,
  PenTool,
  Sparkles,
  Trash2,
  Check,
  Wand2,
  RotateCcw,
  Image as ImageIcon,
} from 'lucide-react';
import type { InkColorPreset, SignatureAsset } from '../types';
import {
  extractSignatureFromDataUrl,
  readFileAsDataUrl,
} from '../lib/signatureExtractor';

interface SignatureStudioModalProps {
  signatures: SignatureAsset[];
  activeSignatureId: string | null;
  onSelectSignature: (id: string) => void;
  onSaveSignature: (sig: SignatureAsset) => void;
  onDeleteSignature: (id: string) => void;
  onClose: () => void;
}

const INK_PRESETS: Array<{ id: InkColorPreset; label: string; swatch: string }> = [
  { id: 'original', label: 'Original Ink', swatch: 'bg-gradient-to-br from-slate-800 to-blue-700' },
  { id: 'black', label: 'Ink Black', swatch: 'bg-slate-900' },
  { id: 'blue', label: 'Classic Blue', swatch: 'bg-blue-700' },
  { id: 'navy', label: 'Executive Navy', swatch: 'bg-indigo-950' },
];

/**
 * Generates a realistic "smartphone photo of a blue-ink signature on unevenly-lit warm paper"
 * so users can test the auto-extraction pipeline with one click even before photographing theirs.
 */
function createSampleSignaturePhotoDataUrl(): string {
  const c = document.createElement('canvas');
  c.width = 760;
  c.height = 280;
  const ctx = c.getContext('2d')!;

  // Warm uneven paper lighting gradient (simulating desk shadow + lamp glow)
  const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
  grad.addColorStop(0, '#e9e2d2');
  grad.addColorStop(0.5, '#f6f2e8');
  grad.addColorStop(1, '#d5cebe');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle paper grain
  for (let i = 0; i < 1800; i++) {
    const x = (i * 197) % c.width;
    const y = (i * 97) % c.height;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(120,110,95,0.06)' : 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Flowing cursive pen signature in blue ballpoint ink
  ctx.strokeStyle = '#1b3d8f';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5.2;

  ctx.beginPath();
  ctx.moveTo(95, 195);
  ctx.bezierCurveTo(130, 55, 175, 42, 175, 175);
  ctx.bezierCurveTo(175, 198, 128, 152, 198, 132);
  ctx.bezierCurveTo(235, 122, 232, 185, 260, 176);
  ctx.bezierCurveTo(285, 168, 290, 118, 315, 124);
  ctx.bezierCurveTo(336, 130, 326, 182, 354, 174);
  ctx.bezierCurveTo(378, 168, 392, 95, 412, 90);
  ctx.bezierCurveTo(422, 88, 396, 184, 434, 176);
  ctx.bezierCurveTo(465, 170, 476, 126, 502, 134);
  ctx.bezierCurveTo(525, 140, 514, 180, 550, 172);
  ctx.bezierCurveTo(582, 165, 610, 132, 650, 146);
  ctx.stroke();

  // Signature flourish underline
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(118, 214);
  ctx.quadraticCurveTo(360, 192, 618, 206);
  ctx.stroke();

  return c.toDataURL('image/jpeg', 0.88);
}

export const SignatureStudioModal: React.FC<SignatureStudioModalProps> = ({
  signatures,
  activeSignatureId,
  onSelectSignature,
  onSaveSignature,
  onDeleteSignature,
  onClose,
}) => {
  const [tab, setTab] = useState<'extract' | 'draw'>('extract');
  const [sigName, setSigName] = useState('My Signature');

  // Image extraction state
  const [rawImageUrl, setRawImageUrl] = useState<string | null>(null);
  const [extractedUrl, setExtractedUrl] = useState<string | null>(null);
  const [extractedSize, setExtractedSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [sensitivity, setSensitivity] = useState(0.55);
  const [strokeWeight, setStrokeWeight] = useState(0.58);
  const [inkColor, setInkColor] = useState<InkColorPreset>('original');
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Draw pad state
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [drawInk, setDrawInk] = useState<Exclude<InkColorPreset, 'original'>>('navy');

  // Re-run auto-extraction whenever raw image or refinement sliders change
  useEffect(() => {
    if (!rawImageUrl) return;
    let cancelled = false;
    setIsExtracting(true);
    setExtractError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await extractSignatureFromDataUrl(rawImageUrl, {
          sensitivity,
          strokeWeight,
          inkColor,
          autoCrop: true,
        });
        if (!cancelled) {
          setExtractedUrl(res.dataUrl);
          setExtractedSize({ w: res.width, h: res.height });
        }
      } catch (err) {
        if (!cancelled) {
          setExtractError(err instanceof Error ? err.message : 'Extraction failed.');
        }
      } finally {
        if (!cancelled) setIsExtracting(false);
      }
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [rawImageUrl, sensitivity, strokeWeight, inkColor]);

  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setExtractError('Please upload an image file (PNG, JPG, WebP, or BMP).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setRawImageUrl(dataUrl);
      const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (baseName) setSigName(baseName.slice(0, 32));
    } catch {
      setExtractError('Could not read the selected image.');
    }
  };

  const handleSaveExtracted = () => {
    if (!extractedUrl) return;
    const asset: SignatureAsset = {
      id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: sigName.trim() || 'My Signature',
      dataUrl: extractedUrl,
      width: extractedSize.w || 400,
      height: extractedSize.h || 140,
      createdAt: new Date().toISOString(),
      sourceType: 'image',
      inkColor,
    };
    onSaveSignature(asset);
    onClose();
  };

  // --- Draw Pad Handlers ---
  const getDrawColorHex = (preset: Exclude<InkColorPreset, 'original'>): string => {
    if (preset === 'black') return '#0f172a';
    if (preset === 'blue') return '#183ea8';
    return '#142454';
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      time: performance.now(),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = getDrawColorHex(drawInk);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasDrawn(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = drawCanvasRef.current;
    const prev = lastPtRef.current;
    if (!canvas || !prev) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const curr = getCanvasPoint(e);
    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const dt = Math.max(1, curr.time - prev.time);
    const speed = dist / dt;
    // Pressure-like velocity width modulation
    const lineWidth = Math.max(2.2, Math.min(5.8, 5.2 - speed * 1.4));

    ctx.strokeStyle = getDrawColorHex(drawInk);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;

    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(curr.x, curr.y);
    ctx.stroke();

    lastPtRef.current = curr;
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPtRef.current = null;
  };

  const clearDrawCanvas = () => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  };

  const handleSaveDrawn = async () => {
    const canvas = drawCanvasRef.current;
    if (!canvas || !hasDrawn) return;
    const rawUrl = canvas.toDataURL('image/png');
    // Auto-crop cleanly using the same transparent extractor
    const cropped = await extractSignatureFromDataUrl(rawUrl, {
      inkColor: drawInk,
      strokeWeight: 0.6,
      autoCrop: true,
    });
    const asset: SignatureAsset = {
      id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: sigName.trim() || 'Drawn Signature',
      dataUrl: cropped.dataUrl,
      width: cropped.width,
      height: cropped.height,
      createdAt: new Date().toISOString(),
      sourceType: 'drawn',
      inkColor: drawInk,
    };
    onSaveSignature(asset);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-sign-gold text-slate-950 flex items-center justify-center shadow-sm">
              <PenTool className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Signature Studio</h2>
              <p className="text-xs text-slate-500">
                Auto-extract a crisp transparent signature from any photo or scan — saved locally across launches
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Saved Signatures Vault Strip */}
        {signatures.length > 0 && (
          <div className="px-6 py-3 bg-slate-50/70 border-b border-slate-200">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Saved Signatures ({signatures.length})
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {signatures.map((sig) => {
                const isActive = sig.id === activeSignatureId;
                return (
                  <div
                    key={sig.id}
                    onClick={() => {
                      onSelectSignature(sig.id);
                      onClose();
                    }}
                    className={`group relative shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-xl border cursor-pointer transition ${
                      isActive
                        ? 'border-sign-navy bg-white ring-2 ring-amber-400 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="w-24 h-10 checkerboard-bg rounded-md flex items-center justify-center p-1 overflow-hidden">
                      <img
                        src={sig.dataUrl}
                        alt={sig.name}
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                    <div className="pr-4">
                      <div className="text-xs font-semibold text-slate-800 max-w-[110px] truncate">
                        {sig.name}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {isActive ? 'Active' : 'Click to use'}
                      </div>
                    </div>
                    {isActive && (
                      <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSignature(sig.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 absolute top-1 right-1 p-1 rounded bg-white/90 text-slate-400 hover:text-rose-600 transition"
                      title="Delete signature"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Mode Tabs */}
        <div className="px-6 pt-4 flex items-center justify-between gap-4">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
            <button
              type="button"
              onClick={() => setTab('extract')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === 'extract'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              Auto-Extract from Image
            </button>
            <button
              type="button"
              onClick={() => setTab('draw')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === 'draw'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3.5 h-3.5 text-slate-500" />
              Draw Signature
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-500">Label:</label>
            <input
              type="text"
              value={sigName}
              onChange={(e) => setSigName(e.target.value)}
              className="w-40 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="Primary Signature"
            />
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1">
          {tab === 'extract' ? (
            <div className="space-y-5">
              {!rawImageUrl ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) handleImageFile(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition ${
                    isDragOver
                      ? 'border-amber-400 bg-amber-50/70'
                      : 'border-slate-300 bg-slate-50/80 hover:border-slate-400 hover:bg-slate-50'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImageFile(file);
                    }}
                  />
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-white shadow-sm border border-slate-200 flex items-center justify-center text-sign-navy mb-3">
                    <Upload className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    Drop any photo, scan, or screenshot of your signature
                  </div>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    SignFlow automatically removes uneven paper lighting, shadows, and backgrounds, preserves crisp anti-aliased ink, and auto-crops to transparent PNG.
                  </p>
                  <div className="mt-4 flex items-center justify-center gap-3">
                    <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sign-navy text-white text-xs font-semibold shadow-sm">
                      <ImageIcon className="w-3.5 h-3.5" />
                      Choose Image File
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRawImageUrl(createSampleSignaturePhotoDataUrl());
                        setSigName('Sample Signature');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-semibold transition"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-amber-600" />
                      Try Sample Paper Photo
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Before / After Preview */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-100">
                      <div className="flex items-center justify-between px-3 py-1.5 bg-white border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                        <span>Original Uploaded Image</span>
                        <button
                          type="button"
                          onClick={() => {
                            setRawImageUrl(null);
                            setExtractedUrl(null);
                          }}
                          className="text-amber-700 hover:underline font-medium"
                        >
                          Replace Image
                        </button>
                      </div>
                      <div className="h-44 flex items-center justify-center p-3">
                        <img
                          src={rawImageUrl}
                          alt="Original upload"
                          className="max-w-full max-h-full object-contain rounded shadow-sm"
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border-2 border-emerald-400/70 overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-1.5 bg-emerald-50 border-b border-emerald-200 text-[11px] font-semibold text-emerald-800">
                        <span className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          Extracted Transparent PNG
                        </span>
                        {extractedSize.w > 0 && (
                          <span className="font-mono text-[10px] text-emerald-700">
                            {extractedSize.w}×{extractedSize.h}px
                          </span>
                        )}
                      </div>
                      <div className="h-44 checkerboard-bg flex items-center justify-center p-4 relative">
                        {isExtracting && (
                          <div className="absolute inset-0 bg-white/50 flex items-center justify-center text-xs font-medium text-slate-700">
                            Extracting ink...
                          </div>
                        )}
                        {extractedUrl && (
                          <img
                            src={extractedUrl}
                            alt="Extracted transparent signature"
                            className="max-w-full max-h-full object-contain"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Refinement Controls */}
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">Ink Finish</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {INK_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setInkColor(preset.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
                              inkColor === preset.id
                                ? 'border-sign-navy bg-sign-navy text-white shadow-sm'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                            }`}
                          >
                            <span className={`w-2.5 h-2.5 rounded-full ${preset.swatch} ring-1 ring-white/40`} />
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <div className="flex justify-between text-xs font-medium text-slate-700 mb-1">
                          <span>Background Removal Sensitivity</span>
                          <span className="font-mono text-slate-500">{Math.round(sensitivity * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0.15}
                          max={0.88}
                          step={0.01}
                          value={sensitivity}
                          onChange={(e) => setSensitivity(parseFloat(e.target.value))}
                          className="w-full accent-sign-navy"
                        />
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>Strip heavy shadows</span>
                          <span>Keep faint pen</span>
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-medium text-slate-700 mb-1">
                          <span>Ink Crispness &amp; Weight</span>
                          <span className="font-mono text-slate-500">{Math.round(strokeWeight * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0.15}
                          max={0.9}
                          step={0.01}
                          value={strokeWeight}
                          onChange={(e) => setStrokeWeight(parseFloat(e.target.value))}
                          className="w-full accent-sign-navy"
                        />
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>Lighter / finer</span>
                          <span>Bolder / darker</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {extractError && (
                <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {extractError}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {(['navy', 'black', 'blue'] as const).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDrawInk(preset)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium border capitalize transition ${
                        drawInk === preset
                          ? 'border-sign-navy bg-sign-navy text-white'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {preset} ink
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={clearDrawCanvas}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Clear Pad
                </button>
              </div>

              <div className="relative rounded-2xl border-2 border-slate-200 checkerboard-bg overflow-hidden">
                <canvas
                  ref={drawCanvasRef}
                  width={900}
                  height={280}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerLeave={handlePointerUp}
                  className="w-full h-56 touch-none cursor-crosshair block"
                />
                {!hasDrawn && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                    <span className="text-sm font-medium">Sign smoothly with mouse, trackpad, or stylus</span>
                    <div className="w-2/3 border-b border-dashed border-slate-300 mt-10" />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 border-t border-slate-200 bg-slate-50">
          <div className="text-xs text-slate-500">
            Stored locally in your desktop vault for instant one-click signing.
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-200/60 rounded-lg transition"
            >
              Cancel
            </button>
            {tab === 'extract' ? (
              <button
                type="button"
                disabled={!extractedUrl || isExtracting}
                onClick={handleSaveExtracted}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-sign-gold hover:bg-sign-goldHover text-slate-950 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <Check className="w-4 h-4" />
                Save &amp; Use Signature
              </button>
            ) : (
              <button
                type="button"
                disabled={!hasDrawn}
                onClick={handleSaveDrawn}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-sign-gold hover:bg-sign-goldHover text-slate-950 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <Check className="w-4 h-4" />
                Save &amp; Use Drawn Signature
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
