import React, { useEffect, useRef, useState } from 'react';
import {
  Menu, FolderOpen, Save, PenTool, Calendar, Type, CaseSensitive,
  ZoomIn, ZoomOut, RotateCcw, Maximize2, Settings, RefreshCw, LogOut, Undo2, Loader2, X, History,
  ChevronDown, Minus, Plus, Sparkles, Check,
} from 'lucide-react';
import type { SessionSummary, SignatureAsset } from '../types';
import { formatRelativeTime } from '../lib/sessionUtils';
import {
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
import type { PlacementTool } from './PageOverlay';

export type ActivePlacementTool = Exclude<PlacementTool, 'select'>;

interface TopBarProps {
  fileName: string | null;
  hasDocument: boolean;
  isDesktop: boolean;
  isBetaBuild?: boolean;
  totalStamps: number;
  activeSignature: SignatureAsset | null;
  activeInitials: SignatureAsset | null;
  tool: PlacementTool;
  zoom: number;
  canUndo: boolean;
  isSaving: boolean;
  sessions: SessionSummary[];
  activeSessionId: string | null;
  onOpenPdf: () => void;
  onSavePdf: () => void;
  onCloseDocument: () => void;
  onResumeSession: (sessionId: string) => void;
  onOpenSignatureStudio: (mode?: 'signature' | 'initials') => void;
  onOpenSettings: () => void;
  onCheckUpdates?: () => void;
  onToggleFullscreen?: () => void;
  onQuitApp?: () => void;
  onSelectTool: (tool: ActivePlacementTool) => void;
  onZoomChange: (next: number) => void;
  onUndo: () => void;
  textDefaults: TextStyleDefaults;
  docBaselineTextSizePt: number;
  textStampCount: number;
  onChangeTextDefaults: (patch: Partial<TextStyleDefaults>) => void;
  onApplyTextDefaultsToAll: () => void;
}

const TOOLS: Array<{ id: ActivePlacementTool; label: string; title: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'signature', label: 'Sign', title: 'Signature (S)', Icon: PenTool },
  { id: 'initials', label: 'Initial', title: 'Initials (I)', Icon: CaseSensitive },
  { id: 'date', label: 'Date', title: 'Date (D)', Icon: Calendar },
  { id: 'text', label: 'Text', title: 'Text (T)', Icon: Type },
];

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);
const MOD = IS_MAC ? '⌘' : 'Ctrl+';

const MENU_ITEM_CLS =
  'w-full px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2.5 text-left transition';

export const TopBar: React.FC<TopBarProps> = ({
  fileName, hasDocument, isDesktop, isBetaBuild, totalStamps, activeSignature, activeInitials, tool, zoom,
  canUndo, isSaving, sessions, activeSessionId, onOpenPdf, onSavePdf, onCloseDocument, onResumeSession,
  onOpenSignatureStudio, onOpenSettings,
  onCheckUpdates, onToggleFullscreen, onQuitApp, onSelectTool, onZoomChange, onUndo,
  textDefaults, docBaselineTextSizePt, textStampCount, onChangeTextDefaults, onApplyTextDefaultsToAll,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [textMenuOpen, setTextMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const textMenuRef = useRef<HTMLDivElement | null>(null);

  const effectiveTextSizePt =
    textDefaults.sizeMode === 'auto' ? docBaselineTextSizePt : textDefaults.sizePt;
  const [sizeInput, setSizeInput] = useState(String(effectiveTextSizePt));

  useEffect(() => {
    setSizeInput(String(effectiveTextSizePt));
  }, [effectiveTextSizePt]);

  useEffect(() => {
    if (!hasDocument) setTextMenuOpen(false);
  }, [hasDocument]);

  useEffect(() => {
    if (tool !== 'text' && tool !== 'select') {
      setTextMenuOpen(false);
    }
  }, [tool]);

  useEffect(() => {
    if (!menuOpen && !textMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (textMenuOpen && textMenuRef.current && !textMenuRef.current.contains(e.target as Node)) {
        setTextMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setTextMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, textMenuOpen]);

  const commitSizeInput = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setSizeInput(String(effectiveTextSizePt));
      return;
    }
    const clamped = sanitizeTextSizePt(parsed, effectiveTextSizePt);
    setSizeInput(String(clamped));
    onChangeTextDefaults({ sizeMode: 'fixed', sizePt: clamped });
  };

  const runAction = (fn?: () => void) => {
    setMenuOpen(false);
    fn?.();
  };

  const zoomOut = () => onZoomChange(Math.max(0.6, Number((zoom - 0.15).toFixed(2))));
  const zoomIn = () => onZoomChange(Math.min(2.2, Number((zoom + 0.15).toFixed(2))));

  return (
    <header className="relative h-14 shrink-0 bg-[#152238] text-white px-5 flex items-center justify-between gap-4 z-30">
      <div className="flex items-center gap-3.5 shrink-0">
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="Menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Menu"
            className={`p-1.5 -ml-1 rounded-md transition ${
              menuOpen
                ? 'bg-white/[0.15] text-white'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            <Menu className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              aria-label="Application menu"
              className="absolute left-0 top-full mt-2 w-56 rounded-xl bg-white text-slate-800 shadow-xl ring-1 ring-slate-950/10 py-1.5 z-50"
            >
              <button type="button" role="menuitem" onClick={() => runAction(onOpenPdf)} className={MENU_ITEM_CLS}>
                <FolderOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Open</span>
                <span data-shortcut={`${MOD}O`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument || isSaving} onClick={() => runAction(onSavePdf)} className={MENU_ITEM_CLS}>
                <Save className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Save</span>
                <span data-shortcut={`${MOD}S`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              {hasDocument && (
                <button type="button" role="menuitem" onClick={() => runAction(onCloseDocument)} className={MENU_ITEM_CLS}>
                  <X className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Close</span>
                </button>
              )}

              {sessions.length > 0 && (
                <>
                  <div className="my-1.5 border-t border-slate-100" />
                  <div className="px-3 pt-1 pb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                    <History className="w-3 h-3" />
                    <span>Recent</span>
                  </div>
                  <div className="max-h-44 overflow-y-auto">
                    {sessions.slice(0, 5).map((s) => {
                      const isCurrent = s.id === activeSessionId && hasDocument;
                      const isExportedClean = !s.hasUnsavedChanges && Boolean(s.lastExportedAt);
                      return (
                        <div
                          key={s.id}
                          role="menuitem"
                          tabIndex={0}
                          onClick={() => runAction(() => { if (!isCurrent) onResumeSession(s.id); })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              runAction(() => { if (!isCurrent) onResumeSession(s.id); });
                            }
                          }}
                          className={`w-full px-3 py-1.5 text-xs flex items-center gap-2 cursor-pointer transition outline-none focus-visible:bg-slate-100 ${
                            isCurrent
                              ? 'bg-amber-50/80 text-slate-950 font-semibold'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950 font-medium'
                          }`}
                          title={`${s.fileName} · ${s.stampCount} ${s.stampCount === 1 ? 'item' : 'items'}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isCurrent
                                ? 'bg-amber-500'
                                : isExportedClean
                                  ? 'bg-emerald-500'
                                  : 'bg-amber-400'
                            }`}
                          />
                          <span className="truncate flex-1">{s.fileName}</span>
                          <span className="text-[10.5px] text-slate-400 shrink-0">
                            {isCurrent ? 'Open' : formatRelativeTime(s.updatedAt)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="my-1.5 border-t border-slate-100" />

              <button type="button" role="menuitem" disabled={!hasDocument || !canUndo} onClick={() => runAction(onUndo)} className={MENU_ITEM_CLS}>
                <Undo2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Undo</span>
                <span data-shortcut={`${MOD}Z`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument} onClick={() => runAction(zoomIn)} className={MENU_ITEM_CLS}>
                <ZoomIn className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Zoom In</span>
                <span data-shortcut={`${MOD}+`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument} onClick={() => runAction(zoomOut)} className={MENU_ITEM_CLS}>
                <ZoomOut className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Zoom Out</span>
                <span data-shortcut={`${MOD}-`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument} onClick={() => runAction(() => onZoomChange(1))} className={MENU_ITEM_CLS}>
                <RotateCcw className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Reset Zoom</span>
                <span data-shortcut={`${MOD}0`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              {isDesktop && onToggleFullscreen && (
                <button type="button" role="menuitem" onClick={() => runAction(onToggleFullscreen)} className={MENU_ITEM_CLS}>
                  <Maximize2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Fullscreen</span>
                  <span data-shortcut={IS_MAC ? '⌃⌘F' : 'F11'} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
                </button>
              )}

              <div className="my-1.5 border-t border-slate-100" />

              <button type="button" role="menuitem" onClick={() => runAction(onOpenSettings)} className={MENU_ITEM_CLS}>
                <Settings className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Settings</span>
              </button>
              {isDesktop && onCheckUpdates && (
                <button type="button" role="menuitem" onClick={() => runAction(onCheckUpdates)} className={MENU_ITEM_CLS}>
                  <RefreshCw className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Updates</span>
                </button>
              )}
              {isDesktop && onQuitApp && (
                <>
                  <div className="my-1.5 border-t border-slate-100" />
                  <button type="button" role="menuitem" onClick={() => runAction(onQuitApp)} className={MENU_ITEM_CLS}>
                    <LogOut className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>Quit</span>
                    <span data-shortcut={IS_MAC ? '⌘Q' : 'Alt+F4'} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div
          onClick={hasDocument ? onCloseDocument : undefined}
          title={hasDocument ? 'Back to Home' : undefined}
          className={`flex items-center gap-2.5 shrink-0 ${hasDocument ? 'cursor-pointer hover:opacity-85 transition' : ''}`}
        >
          <div className="w-7 h-7 rounded-md bg-sign-gold text-slate-950 flex items-center justify-center">
            <PenTool className="w-3.5 h-3.5 stroke-[2.5]" />
          </div>
          <span className="font-semibold text-sm tracking-tight whitespace-nowrap hidden md:inline">Yellowtab</span>
          {isBetaBuild && (
            <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">
              Beta
            </span>
          )}
        </div>

        <button type="button" onClick={onOpenPdf} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition shrink-0 whitespace-nowrap">
          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Open</span>
        </button>

        {fileName && (
          <span className="hidden 2xl:inline text-xs text-slate-400 truncate max-w-[200px]" title={fileName}>{fileName}</span>
        )}
      </div>

      {hasDocument && (
        <div className="flex items-center gap-4 shrink-0">
          <div className="inline-flex items-center rounded-md bg-white/[0.06] p-0.5 shrink-0">
            {TOOLS.map(({ id, label, title, Icon }) => {
              if (id !== 'text') {
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTextMenuOpen(false);
                      onSelectTool(id);
                    }}
                    title={title}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap transition ${
                      tool === id
                        ? id === 'signature'
                          ? 'bg-sign-gold text-slate-950 font-semibold'
                          : id === 'initials'
                            ? 'bg-violet-500 text-white font-semibold'
                            : 'bg-white text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                );
              }

              const isTextActive = tool === 'text';
              return (
                <div key={id} ref={textMenuRef} className="relative inline-flex items-center">
                  <div
                    className={`inline-flex items-center rounded transition ${
                      isTextActive
                        ? 'bg-white text-slate-950 font-semibold'
                        : textMenuOpen
                          ? 'bg-white/[0.14] text-white'
                          : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (!isTextActive) {
                          onSelectTool('text');
                          setTextMenuOpen(true);
                        } else if (textMenuOpen) {
                          setTextMenuOpen(false);
                          onSelectTool('text');
                        } else {
                          setTextMenuOpen(true);
                        }
                      }}
                      title={title}
                      className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 text-xs font-medium whitespace-nowrap"
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTextMenuOpen((o) => !o)}
                      aria-label="Text style"
                      aria-haspopup="dialog"
                      aria-expanded={textMenuOpen}
                      title={
                        textDefaults.sizeMode === 'auto'
                          ? `Match PDF (${effectiveTextSizePt}pt)`
                          : `${effectiveTextSizePt}pt`
                      }
                      className={`inline-flex items-center gap-0.5 pl-1 pr-2 py-1.5 rounded-r text-[11px] font-mono whitespace-nowrap border-l transition ${
                        isTextActive
                          ? 'border-slate-200 text-slate-700 hover:bg-slate-100'
                          : 'border-white/10 text-slate-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      <span>{`${effectiveTextSizePt}pt`}</span>
                      <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${textMenuOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {textMenuOpen && (
                    <div
                      role="dialog"
                      aria-label="Text style"
                      className="absolute right-0 top-full mt-2 w-72 rounded-xl bg-white text-slate-800 shadow-xl ring-1 ring-slate-950/10 p-3 z-50 space-y-2.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onChangeTextDefaults({ sizeMode: 'auto' })}
                            title={`Match PDF (${docBaselineTextSizePt}pt)`}
                            aria-pressed={textDefaults.sizeMode === 'auto'}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition shrink-0 ${
                              textDefaults.sizeMode === 'auto'
                                ? 'bg-sign-navy text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                            }`}
                          >
                            <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                            <span>Match PDF</span>
                          </button>

                          <div
                            className={`flex-1 inline-flex items-center rounded-md border border-slate-200 bg-slate-50/70 overflow-hidden transition-opacity ${
                              textDefaults.sizeMode === 'auto' ? 'opacity-60 hover:opacity-100 focus-within:opacity-100' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                onChangeTextDefaults({
                                  sizeMode: 'fixed',
                                  sizePt: stepTextSizePt(effectiveTextSizePt, -1),
                                })
                              }
                              title="Smaller"
                              aria-label="Decrease font size"
                              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-950 transition"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <div className="flex-1 flex items-center justify-center gap-0.5 px-1">
                              <input
                                type="number"
                                min={MIN_TEXT_SIZE_PT}
                                max={MAX_TEXT_SIZE_PT}
                                value={sizeInput}
                                aria-label="Font size in points"
                                onChange={(e) => {
                                  setSizeInput(e.target.value);
                                  const n = Number.parseInt(e.target.value, 10);
                                  if (Number.isFinite(n) && n >= MIN_TEXT_SIZE_PT && n <= MAX_TEXT_SIZE_PT) {
                                    onChangeTextDefaults({ sizeMode: 'fixed', sizePt: n });
                                  }
                                }}
                                onBlur={() => commitSizeInput(sizeInput)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commitSizeInput(sizeInput);
                                  }
                                }}
                                className="w-10 bg-transparent text-center text-xs font-mono font-semibold text-slate-900 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                              <span className="text-[11px] font-mono text-slate-400">pt</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onChangeTextDefaults({
                                  sizeMode: 'fixed',
                                  sizePt: stepTextSizePt(effectiveTextSizePt, 1),
                                })
                              }
                              title="Larger"
                              aria-label="Increase font size"
                              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-950 transition"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-1">
                          {TEXT_SIZE_PRESETS.map((pt) => {
                            const active = textDefaults.sizeMode === 'fixed' && textDefaults.sizePt === pt;
                            return (
                              <button
                                key={pt}
                                type="button"
                                onClick={() => onChangeTextDefaults({ sizeMode: 'fixed', sizePt: pt })}
                                className={`py-1 rounded text-xs font-mono transition ${
                                  active
                                    ? 'bg-sign-navy text-white font-semibold'
                                    : 'bg-slate-100/80 text-slate-700 hover:bg-slate-200/75'
                                }`}
                              >
                                {pt}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between gap-2">
                        <div className="inline-flex items-center rounded-md bg-slate-100 p-0.5">
                          {TEXT_FONT_OPTIONS.map((opt) => {
                            const active = textDefaults.font === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => onChangeTextDefaults({ font: opt.id })}
                                style={{ fontFamily: opt.css }}
                                className={`px-2 py-1 rounded text-xs transition ${
                                  active
                                    ? 'bg-white text-slate-950 font-semibold shadow-sm'
                                    : 'text-slate-600 hover:text-slate-950'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onChangeTextDefaults({ bold: !textDefaults.bold })}
                            title="Bold"
                            aria-label="Bold"
                            aria-pressed={textDefaults.bold}
                            className={`w-7 h-7 rounded-md text-xs font-bold transition flex items-center justify-center ${
                              textDefaults.bold
                                ? 'bg-sign-navy text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                            }`}
                          >
                            B
                          </button>
                          <button
                            type="button"
                            onClick={() => onChangeTextDefaults({ italic: !textDefaults.italic })}
                            title="Italic"
                            aria-label="Italic"
                            aria-pressed={textDefaults.italic}
                            className={`w-7 h-7 rounded-md text-xs italic font-serif transition flex items-center justify-center ${
                              textDefaults.italic
                                ? 'bg-sign-navy text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                            }`}
                          >
                            I
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-1.5">
                          {TEXT_COLOR_PRESETS.map((c) => {
                            const active = textDefaults.color.toLowerCase() === c.hex.toLowerCase();
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => onChangeTextDefaults({ color: c.hex })}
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
                              fontFamily: getCssFontFamily(textDefaults.font),
                              fontWeight: textDefaults.bold ? 700 : 400,
                              fontStyle: textDefaults.italic ? 'italic' : 'normal',
                              color: textDefaults.color,
                              fontSize: `${Math.min(22, Math.max(11, effectiveTextSizePt))}px`,
                            }}
                            className="leading-none select-none"
                          >
                            Aa
                          </span>
                        </div>
                      </div>

                      {textStampCount > 0 && (
                        <button
                          type="button"
                          title="Apply style to placed text and dates"
                          onClick={() => {
                            onApplyTextDefaultsToAll();
                            setTextMenuOpen(false);
                          }}
                          className="w-full py-1.5 rounded-md bg-slate-100 hover:bg-sign-navy hover:text-white text-slate-800 text-xs font-semibold transition"
                        >
                          {`Restyle (${textStampCount})`}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="hidden lg:inline-flex items-center gap-0.5 shrink-0 text-slate-300">
            <button type="button" onClick={zoomOut} className="p-1 hover:text-white hover:bg-white/[0.08] rounded transition" title="Zoom out" aria-label="Zoom out">
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono text-slate-300 w-10 text-center whitespace-nowrap">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={zoomIn} className="p-1 hover:text-white hover:bg-white/[0.08] rounded transition" title="Zoom in" aria-label="Zoom in">
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 shrink-0">
        {hasDocument && (
          <button type="button" disabled={!canUndo} onClick={onUndo} title={`Undo (${MOD}Z)`} aria-label="Undo" className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 transition shrink-0">
            <Undo2 className="w-4 h-4" />
          </button>
        )}

        <button type="button" onClick={() => onOpenSignatureStudio('signature')} title="Signature" className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-white/[0.08] transition whitespace-nowrap shrink-0">
          {activeSignature ? (
            <div className="h-6 w-14 rounded bg-white/95 px-1 flex items-center justify-center overflow-hidden shrink-0">
              <img src={activeSignature.dataUrl} alt={activeSignature.name} className="max-h-full max-w-full object-contain" />
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 py-0.5">
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Signature</span>
            </span>
          )}
        </button>

        <button type="button" onClick={() => onOpenSignatureStudio('initials')} title="Initials" className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-white/[0.08] transition whitespace-nowrap shrink-0">
          {activeInitials ? (
            <div className="h-6 w-9 rounded bg-violet-50 px-1 flex items-center justify-center overflow-hidden shrink-0">
              <img src={activeInitials.dataUrl} alt={activeInitials.name} className="max-h-full max-w-full object-contain" />
            </div>
          ) : (
            <span className="text-xs font-semibold text-violet-300 py-0.5">Initials</span>
          )}
        </button>

        <button type="button" onClick={onOpenSettings} title="Settings" aria-label="Settings" className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] transition shrink-0">
          <Settings className="w-4 h-4" />
        </button>

        {hasDocument && (
          <button
            type="button"
            disabled={isSaving}
            onClick={onSavePdf}
            title={`Save (${MOD}S)`}
            className={`ml-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-bold transition whitespace-nowrap shrink-0 ${totalStamps > 0 ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950' : 'bg-sign-gold hover:bg-sign-goldHover text-slate-950'} disabled:opacity-50`}
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Save className="w-3.5 h-3.5 shrink-0" />}
            <span>Save</span>
          </button>
        )}
      </div>
    </header>
  );
};
