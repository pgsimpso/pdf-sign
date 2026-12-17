import React from 'react';
import {
  FolderOpen,
  Save,
  PenTool,
  Calendar,
  Type,
  MousePointerClick,
  ZoomIn,
  ZoomOut,
  Settings,
  ScanSearch,
  Undo2,
  CheckCircle2,
  Loader2,
  Sparkles,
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
  tool: PlacementTool;
  zoom: number;
  canUndo: boolean;
  isSaving: boolean;
  onOpenPdf: () => void;
  onSavePdf: () => void;
  onOpenSignatureStudio: () => void;
  onOpenSettings: () => void;
  onRescan: () => void;
  onSetTool: (tool: PlacementTool) => void;
  onZoomChange: (next: number) => void;
  onUndo: () => void;
  onJumpNext: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  fileName,
  hasDocument,
  isScanning,
  scanProgressText,
  totalSigFields,
  signedSigFields,
  totalStamps,
  activeSignature,
  tool,
  zoom,
  canUndo,
  isSaving,
  onOpenPdf,
  onSavePdf,
  onOpenSignatureStudio,
  onOpenSettings,
  onRescan,
  onSetTool,
  onZoomChange,
  onUndo,
  onJumpNext,
}) => {
  const allSigned = totalSigFields > 0 && signedSigFields >= totalSigFields;

  return (
    <header className="h-14 shrink-0 bg-sign-navy text-white px-3.5 flex items-center justify-between gap-2 border-b border-slate-800 shadow-sm z-30 overflow-hidden">
      {/* Left: Brand & Open Document */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-sign-gold text-slate-950 flex items-center justify-center shadow-sm">
            <PenTool className="w-4 h-4 stroke-[2.5]" />
          </div>
          <span className="font-bold text-sm tracking-tight whitespace-nowrap hidden md:inline">
            SignFlow
          </span>
        </div>

        <div className="h-5 w-px bg-slate-700 hidden md:block" />

        <button
          type="button"
          onClick={onOpenPdf}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 border border-slate-700 transition shrink-0 whitespace-nowrap"
        >
          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Open PDF</span>
        </button>

        {fileName && (
          <span
            className="hidden 2xl:inline text-xs font-medium text-slate-300 truncate max-w-[170px]"
            title={fileName}
          >
            {fileName}
          </span>
        )}
      </div>

      {/* Center: Mode Tools & Detection Status */}
      {hasDocument && (
        <div className="flex items-center gap-2 shrink-0">
          {/* Placement Tool Strip */}
          <div className="inline-flex items-center rounded-lg bg-slate-900/70 p-0.5 border border-slate-700/80 shrink-0">
            <button
              type="button"
              onClick={() => onSetTool('auto')}
              title="Click detected hotspots to sign"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium whitespace-nowrap transition ${
                tool === 'auto'
                  ? 'bg-sign-gold text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <MousePointerClick className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Click-to-Sign</span>
            </button>
            <button
              type="button"
              onClick={() => onSetTool('signature')}
              title="Place signature anywhere manually"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium whitespace-nowrap transition ${
                tool === 'signature'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">+ Sign</span>
            </button>
            <button
              type="button"
              onClick={() => onSetTool('date')}
              title="Place editable date anywhere"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium whitespace-nowrap transition ${
                tool === 'date'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">+ Date</span>
            </button>
            <button
              type="button"
              onClick={() => onSetTool('text')}
              title="Place custom text anywhere"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium whitespace-nowrap transition ${
                tool === 'text'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Type className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">+ Text</span>
            </button>
          </div>

          {/* Vision/ML Progress Pill */}
          {isScanning ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-medium whitespace-nowrap shrink-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="hidden lg:inline">{scanProgressText || 'Scanning PDF...'}</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={totalSigFields > 0 && !allSigned ? onJumpNext : onRescan}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition ${
                allSigned
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                  : totalSigFields > 0
                    ? 'bg-amber-400/20 border-amber-400/40 text-amber-200 hover:bg-amber-400/30'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
              title={
                allSigned
                  ? 'All detected signature blanks are signed!'
                  : totalSigFields > 0
                    ? 'Click to jump to next unsigned blank'
                    : 'Re-run Vision/ML field detection'
              }
            >
              {allSigned ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>All {totalSigFields} Signed</span>
                </>
              ) : totalSigFields > 0 ? (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>
                    {signedSigFields}/{totalSigFields} Signed
                  </span>
                </>
              ) : (
                <>
                  <ScanSearch className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden lg:inline">Re-scan</span>
                </>
              )}
            </button>
          )}

          {/* Zoom Controls */}
          <div className="hidden lg:inline-flex items-center rounded-lg bg-slate-800/90 border border-slate-700 px-1 py-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onZoomChange(Math.max(0.6, Number((zoom - 0.15).toFixed(2))))}
              className="p-1 text-slate-300 hover:text-white rounded"
              title="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono text-slate-200 w-11 text-center whitespace-nowrap">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => onZoomChange(Math.min(2.2, Number((zoom + 0.15).toFixed(2))))}
              className="p-1 text-slate-300 hover:text-white rounded"
              title="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Right: Active Signature Pill, Undo, Settings, Save */}
      <div className="flex items-center gap-1.5 shrink-0">
        {hasDocument && (
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 transition shrink-0"
          >
            <Undo2 className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSignatureStudio}
          title="Manage or extract transparent signature"
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 transition whitespace-nowrap shrink-0"
        >
          {activeSignature ? (
            <>
              <div className="h-6 w-14 rounded bg-white/95 px-1 flex items-center justify-center overflow-hidden shrink-0">
                <img
                  src={activeSignature.dataUrl}
                  alt={activeSignature.name}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <span className="text-[11px] font-medium text-slate-200 hidden xl:inline">
                Signature
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 py-0.5">
              <PenTool className="w-3.5 h-3.5 shrink-0" />
              <span>Set Up Signature</span>
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Vision/ML & Date Settings"
          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition shrink-0"
        >
          <Settings className="w-4 h-4" />
        </button>

        {hasDocument && (
          <button
            type="button"
            disabled={isSaving}
            onClick={onSavePdf}
            title="Save signed PDF (Ctrl+S)"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold shadow-sm transition whitespace-nowrap shrink-0 ${
              allSigned || totalStamps > 0
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-sign-gold hover:bg-sign-goldHover text-slate-950'
            } disabled:opacity-50`}
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Save className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Save PDF</span>
          </button>
        )}
      </div>
    </header>
  );
};
