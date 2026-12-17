import React from 'react';
import {
  FolderOpen, Save, PenTool, Calendar, Type, MousePointerClick, CaseSensitive,
  ZoomIn, ZoomOut, Settings, ScanSearch, Undo2, Loader2,
} from 'lucide-react';
import type { SignatureAsset } from '../types';
import type { PlacementTool } from './PageOverlay';

interface TopBarProps {
  fileName: string | null;
  hasDocument: boolean;
  isScanning: boolean;
  scanProgressText: string;
  totalSigFields: number;
  signedSigFields: number;
  totalStamps: number;
  activeSignature: SignatureAsset | null;
  activeInitials: SignatureAsset | null;
  tool: PlacementTool;
  zoom: number;
  canUndo: boolean;
  isSaving: boolean;
  onOpenPdf: () => void;
  onSavePdf: () => void;
  onOpenSignatureStudio: (mode?: 'signature' | 'initials') => void;
  onOpenSettings: () => void;
  onRescan: () => void;
  onSetTool: (tool: PlacementTool) => void;
  onZoomChange: (next: number) => void;
  onUndo: () => void;
  onJumpNext: () => void;
}

const TOOLS: Array<{ id: PlacementTool; label: string; title: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'auto', label: 'Auto Sign', title: 'Click detected hotspots to sign or initial', Icon: MousePointerClick },
  { id: 'signature', label: '+ Sign', title: 'Place signature anywhere manually', Icon: PenTool },
  { id: 'initials', label: '+ Initial', title: 'Place initials anywhere manually', Icon: CaseSensitive },
  { id: 'date', label: '+ Date', title: 'Place editable date anywhere', Icon: Calendar },
  { id: 'text', label: '+ Text', title: 'Place custom text anywhere', Icon: Type },
];

export const TopBar: React.FC<TopBarProps> = ({
  fileName, hasDocument, isScanning, scanProgressText, totalSigFields, signedSigFields, totalStamps,
  activeSignature, activeInitials, tool, zoom, canUndo, isSaving, onOpenPdf, onSavePdf, onOpenSignatureStudio,
  onOpenSettings, onRescan, onSetTool, onZoomChange, onUndo, onJumpNext,
}) => {
  const allSigned = totalSigFields > 0 && signedSigFields >= totalSigFields;

  return (
    <header className="h-14 shrink-0 bg-[#152238] text-white px-5 flex items-center justify-between gap-4 z-30 overflow-hidden">
      <div className="flex items-center gap-4 shrink-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-md bg-sign-gold text-slate-950 flex items-center justify-center">
            <PenTool className="w-3.5 h-3.5 stroke-[2.5]" />
          </div>
          <span className="font-semibold text-sm tracking-tight whitespace-nowrap hidden md:inline">Yellowtab</span>
        </div>

        <button type="button" onClick={onOpenPdf} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition shrink-0 whitespace-nowrap">
          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Open PDF</span>
        </button>

        {fileName && (
          <span className="hidden 2xl:inline text-xs text-slate-400 truncate max-w-[180px]" title={fileName}>{fileName}</span>
        )}
      </div>

      {hasDocument && (
        <div className="flex items-center gap-4 shrink-0">
          <div className="inline-flex items-center rounded-md bg-white/[0.06] p-0.5 shrink-0">
            {TOOLS.map(({ id, label, title, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => onSetTool(id)}
                title={title}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition ${
                  tool === id
                    ? id === 'auto' ? 'bg-sign-gold text-slate-950 font-semibold' : id === 'initials' ? 'bg-violet-500 text-white font-semibold' : 'bg-white text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            ))}
          </div>

          {isScanning ? (
            <div className="inline-flex items-center gap-1.5 text-amber-300 text-xs font-medium whitespace-nowrap shrink-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="hidden lg:inline">{scanProgressText || 'Scanning…'}</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={totalSigFields > 0 && !allSigned ? onJumpNext : onRescan}
              className="inline-flex items-center gap-2 px-2 py-1 rounded-md text-xs font-medium text-slate-200 hover:bg-white/[0.08] whitespace-nowrap shrink-0 transition"
              title={allSigned ? 'All detected fields completed' : totalSigFields > 0 ? 'Jump to next unsigned or uninitialed field' : 'Re-run Vision/ML field detection'}
            >
              {allSigned ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  <span className="text-emerald-300 font-semibold">All Done</span>
                </>
              ) : totalSigFields > 0 ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                  <span>
                    <strong className="text-white font-semibold">{`${signedSigFields}/${totalSigFields}`}</strong>{' '}
                    <span className="text-slate-400">Done</span>
                  </span>
                </>
              ) : (
                <>
                  <ScanSearch className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="hidden lg:inline text-slate-300">Re-scan</span>
                </>
              )}
            </button>
          )}

          <div className="hidden lg:inline-flex items-center gap-0.5 shrink-0 text-slate-300">
            <button type="button" onClick={() => onZoomChange(Math.max(0.6, Number((zoom - 0.15).toFixed(2))))} className="p-1 hover:text-white hover:bg-white/[0.08] rounded transition" title="Zoom out" aria-label="Zoom out">
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono text-slate-300 w-10 text-center whitespace-nowrap">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => onZoomChange(Math.min(2.2, Number((zoom + 0.15).toFixed(2))))} className="p-1 hover:text-white hover:bg-white/[0.08] rounded transition" title="Zoom in" aria-label="Zoom in">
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
            className={`ml-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-bold transition whitespace-nowrap shrink-0 ${allSigned || totalStamps > 0 ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950' : 'bg-sign-gold hover:bg-sign-goldHover text-slate-950'} disabled:opacity-50`}
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Save className="w-3.5 h-3.5 shrink-0" />}
            <span>Save PDF</span>
          </button>
        )}
      </div>
    </header>
  );
};
