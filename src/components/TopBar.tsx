import React, { useEffect, useRef, useState } from 'react';
import {
  Menu, FolderOpen, Save, PenTool, Calendar, Type, CaseSensitive,
  ZoomIn, ZoomOut, RotateCcw, Maximize2, Settings, RefreshCw, LogOut, Undo2, Loader2, X, History,
} from 'lucide-react';
import type { SessionSummary, SignatureAsset } from '../types';
import { formatRelativeTime } from '../lib/sessionUtils';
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
}

const TOOLS: Array<{ id: ActivePlacementTool; label: string; title: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'signature', label: 'Sign', title: 'Place signature (S)', Icon: PenTool },
  { id: 'initials', label: 'Initial', title: 'Place initials (I)', Icon: CaseSensitive },
  { id: 'date', label: 'Date', title: 'Place date (D)', Icon: Calendar },
  { id: 'text', label: 'Text', title: 'Place custom text (T)', Icon: Type },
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
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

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
                <span>Open PDF</span>
                <span data-shortcut={`${MOD}O`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument || isSaving} onClick={() => runAction(onSavePdf)} className={MENU_ITEM_CLS}>
                <Save className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Save PDF</span>
                <span data-shortcut={`${MOD}S`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              {hasDocument && (
                <button type="button" role="menuitem" onClick={() => runAction(onCloseDocument)} className={MENU_ITEM_CLS}>
                  <X className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Close PDF</span>
                </button>
              )}

              {sessions.length > 0 && (
                <>
                  <div className="my-1.5 border-t border-slate-100" />
                  <div className="px-3 pt-1 pb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                    <History className="w-3 h-3" />
                    <span>Recent Sessions</span>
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
                  <span>Check Updates</span>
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
          <span>Open PDF</span>
        </button>

        {fileName && (
          <span className="hidden 2xl:inline text-xs text-slate-400 truncate max-w-[200px]" title={fileName}>{fileName}</span>
        )}
      </div>

      {hasDocument && (
        <div className="flex items-center gap-4 shrink-0">
          <div className="inline-flex items-center rounded-md bg-white/[0.06] p-0.5 shrink-0">
            {TOOLS.map(({ id, label, title, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTool(id)}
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
            ))}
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
          <button type="button" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)" aria-label="Undo" className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 transition shrink-0">
            <Undo2 className="w-4 h-4" />
          </button>
        )}

        <button type="button" onClick={() => onOpenSignatureStudio('signature')} title="Manage signature and initials" className="inline-flex items-center gap-2 px-2 py-1 rounded-md hover:bg-white/[0.08] transition whitespace-nowrap shrink-0">
          {activeSignature ? (
            <>
              <div className="h-6 w-14 rounded bg-white/95 px-1 flex items-center justify-center overflow-hidden shrink-0">
                <img src={activeSignature.dataUrl} alt={activeSignature.name} className="max-h-full max-w-full object-contain" />
              </div>
              <span className="text-xs font-medium text-slate-300 hidden xl:inline">Signature</span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 py-0.5">
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Add Signature</span>
            </span>
          )}
        </button>

        <button type="button" onClick={() => onOpenSignatureStudio('initials')} title="Manage initials" className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-white/[0.08] transition whitespace-nowrap shrink-0">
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
            title="Save signed PDF (Ctrl+S)"
            className={`ml-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-bold transition whitespace-nowrap shrink-0 ${totalStamps > 0 ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950' : 'bg-sign-gold hover:bg-sign-goldHover text-slate-950'} disabled:opacity-50`}
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Save className="w-3.5 h-3.5 shrink-0" />}
            <span>Save PDF</span>
          </button>
        )}
      </div>
    </header>
  );
};
