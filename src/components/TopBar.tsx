import React, { useRef, useState } from 'react';
import {
  Menu, FolderOpen, Save, PenTool, Calendar, Type, CaseSensitive,
  ZoomIn, ZoomOut, RotateCcw, Maximize2, Settings, RefreshCw, LogOut, Undo2, Redo2, Loader2, X, History,
  ChevronDown,
} from 'lucide-react';
import type { SessionSummary, SignatureAsset } from '../types';
import { formatRelativeTime } from '../lib/sessionUtils';
import { IS_MAC, MOD_KEY_LABEL } from '../lib/platform';
import type { TextStyleDefaults } from '../lib/textStyleUtils';
import { useOutsideDismiss } from '../hooks/useOutsideDismiss';
import type { PlacementTool } from './PageOverlay';
import { TextStyleControls } from './TextStyleControls';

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
  canRedo?: boolean;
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
  onRedo?: () => void;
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

const MENU_ITEM_CLS =
  'w-full px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2.5 text-left transition';

export const TopBar: React.FC<TopBarProps> = ({
  fileName, hasDocument, isDesktop, isBetaBuild, totalStamps, activeSignature, activeInitials, tool, zoom,
  canUndo, canRedo = false, isSaving, sessions, activeSessionId, onOpenPdf, onSavePdf, onCloseDocument, onResumeSession,
  onOpenSignatureStudio, onOpenSettings,
  onCheckUpdates, onToggleFullscreen, onQuitApp, onSelectTool, onZoomChange, onUndo, onRedo,
  textDefaults, docBaselineTextSizePt, textStampCount, onChangeTextDefaults, onApplyTextDefaultsToAll,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [textMenuOpen, setTextMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const textMenuRef = useRef<HTMLDivElement | null>(null);

  const effectiveTextSizePt =
    textDefaults.sizeMode === 'auto' ? docBaselineTextSizePt : textDefaults.sizePt;
  const isTextMenuVisible = textMenuOpen && hasDocument && (tool === 'text' || tool === 'select');

  useOutsideDismiss([menuRef], menuOpen, () => setMenuOpen(false));
  useOutsideDismiss([textMenuRef], isTextMenuVisible, () => setTextMenuOpen(false));

  const runAction = (fn?: () => void) => {
    setMenuOpen(false);
    fn?.();
  };

  const zoomOut = () => onZoomChange(Math.max(0.6, Number((zoom - 0.15).toFixed(2))));
  const zoomIn = () => onZoomChange(Math.min(2.2, Number((zoom + 0.15).toFixed(2))));

  return (
    <header className="relative h-14 shrink-0 bg-[#152238] text-white px-5 flex items-center justify-between gap-4 z-40">
      <div className="flex items-center gap-3.5 shrink-0 min-w-0">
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
                <span data-shortcut={`${MOD_KEY_LABEL}O`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument || isSaving} onClick={() => runAction(onSavePdf)} className={MENU_ITEM_CLS}>
                <Save className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Save</span>
                <span data-shortcut={`${MOD_KEY_LABEL}S`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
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
                        <button
                          key={s.id}
                          type="button"
                          role="menuitem"
                          onClick={() => runAction(() => { if (!isCurrent) onResumeSession(s.id); })}
                          className={`w-full px-3 py-1.5 text-xs flex items-center gap-2 text-left transition outline-none focus-visible:bg-slate-100 ${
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
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="my-1.5 border-t border-slate-100" />

              <button type="button" role="menuitem" disabled={!hasDocument || !canUndo} onClick={() => runAction(onUndo)} className={MENU_ITEM_CLS}>
                <Undo2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Undo</span>
                <span data-shortcut={`${MOD_KEY_LABEL}Z`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              {onRedo && (
                <button type="button" role="menuitem" disabled={!hasDocument || !canRedo} onClick={() => runAction(onRedo)} className={MENU_ITEM_CLS}>
                  <Redo2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>Redo</span>
                  <span data-shortcut={IS_MAC ? '⇧⌘Z' : 'Ctrl+Y'} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
                </button>
              )}
              <button type="button" role="menuitem" disabled={!hasDocument} onClick={() => runAction(zoomIn)} className={MENU_ITEM_CLS}>
                <ZoomIn className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Zoom In</span>
                <span data-shortcut={`${MOD_KEY_LABEL}+`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument} onClick={() => runAction(zoomOut)} className={MENU_ITEM_CLS}>
                <ZoomOut className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Zoom Out</span>
                <span data-shortcut={`${MOD_KEY_LABEL}-`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
              </button>
              <button type="button" role="menuitem" disabled={!hasDocument} onClick={() => runAction(() => onZoomChange(1))} className={MENU_ITEM_CLS}>
                <RotateCcw className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Reset Zoom</span>
                <span data-shortcut={`${MOD_KEY_LABEL}0`} className="ml-auto text-[11px] font-mono text-slate-400 menu-shortcut" aria-hidden="true" />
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

        <button
          type="button"
          disabled={!hasDocument}
          onClick={onCloseDocument}
          title={hasDocument ? 'Back to Home' : undefined}
          className={`flex items-center gap-2.5 shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
            hasDocument ? 'cursor-pointer hover:opacity-85 transition' : 'cursor-default'
          }`}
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
        </button>

        <button type="button" onClick={onOpenPdf} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition shrink-0 whitespace-nowrap">
          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Open</span>
        </button>

        {fileName && (
          <span className="hidden xl:inline text-xs text-slate-400 truncate max-w-[180px]" title={fileName}>{fileName}</span>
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
                        : isTextMenuVisible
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
                        } else if (isTextMenuVisible) {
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
                      aria-expanded={isTextMenuVisible}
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
                      <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${isTextMenuVisible ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {isTextMenuVisible && (
                    <div
                      role="dialog"
                      aria-label="Text style"
                      className="absolute right-0 top-full mt-2 w-72 rounded-xl bg-white text-slate-800 shadow-xl ring-1 ring-slate-950/10 p-3 z-50 space-y-2.5"
                    >
                      <TextStyleControls
                        layout="popover"
                        value={textDefaults}
                        docBaselineTextSizePt={docBaselineTextSizePt}
                        onChange={onChangeTextDefaults}
                      />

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
          <div className="inline-flex items-center gap-0.5 shrink-0">
            <button type="button" disabled={!canUndo} onClick={onUndo} title={`Undo (${MOD_KEY_LABEL}Z)`} aria-label="Undo" className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 transition shrink-0">
              <Undo2 className="w-4 h-4" />
            </button>
            {onRedo && (
              <button type="button" disabled={!canRedo} onClick={onRedo} title={`Redo (${IS_MAC ? '⇧⌘Z' : 'Ctrl+Y'})`} aria-label="Redo" className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 transition shrink-0">
                <Redo2 className="w-4 h-4" />
              </button>
            )}
          </div>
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
            title={`Save (${MOD_KEY_LABEL}S)`}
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
