import React from 'react';
import { Download, RefreshCw, ExternalLink, X, Loader2 } from 'lucide-react';
import type { UpdateState } from '../types';

interface UpdateBannerProps {
  updateState: UpdateState | null;
  dismissedVersion: string | null;
  onDownload: () => void;
  onInstall: () => void;
  onDismiss: (version: string) => void;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  updateState,
  dismissedVersion,
  onDownload,
  onInstall,
  onDismiss,
}) => {
  if (!updateState) return null;
  const { phase, latestVersion, latestIsPrerelease, isDowngrade, percent, canAutoDownload } = updateState;
  const versionKey = latestVersion || 'latest';

  if (phase !== 'available' && phase !== 'downloading' && phase !== 'downloaded') {
    return null;
  }
  if (phase !== 'downloading' && dismissedVersion === versionKey) {
    return null;
  }

  return (
    <div className="shrink-0 bg-[#1B2A4A] border-t border-white/10 text-white px-5 py-2 flex items-center justify-between gap-4 z-20">
      <div className="flex items-center gap-3 min-w-0 text-xs">
        {phase === 'downloading' ? (
          <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-sign-gold shrink-0" />
        )}

        {latestIsPrerelease && (
          <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
            Beta
          </span>
        )}

        {phase === 'available' && (
          <span className="truncate text-slate-100">
            {isDowngrade ? (
              <>
                Stable <strong className="text-white font-semibold">v{versionKey}</strong> is available (switch from beta).
              </>
            ) : (
              <>
                {latestIsPrerelease ? 'Beta update' : 'Update'}{' '}
                <strong className="text-white font-semibold">v{versionKey}</strong> is available.
              </>
            )}
          </span>
        )}

        {phase === 'downloading' && (
          <div className="flex items-center gap-3 min-w-0">
            <span className="whitespace-nowrap text-slate-100">
              Downloading <strong className="text-white font-semibold">v{versionKey}</strong>
            </span>
            <div className="w-36 h-1.5 rounded-full bg-white/15 overflow-hidden shrink-0">
              <div
                className="h-full bg-sign-gold transition-all duration-200"
                style={{ width: `${percent ?? 0}%` }}
              />
            </div>
            <span className="font-mono text-[11px] text-amber-300 shrink-0">{percent ?? 0}%</span>
          </div>
        )}

        {phase === 'downloaded' && (
          <span className="truncate text-slate-100">
            {isDowngrade ? 'Stable' : latestIsPrerelease ? 'Beta update' : 'Update'}{' '}
            <strong className="text-white font-semibold">v{versionKey}</strong> is ready to install (also installs on quit).
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {phase === 'available' && (
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-semibold transition"
          >
            {canAutoDownload ? <Download className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
            <span>{canAutoDownload ? 'Download' : 'Open Release'}</span>
          </button>
        )}

        {phase === 'downloaded' && (
          <button
            type="button"
            onClick={onInstall}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Restart &amp; Update</span>
          </button>
        )}

        {phase !== 'downloading' && (
          <button
            type="button"
            onClick={() => onDismiss(versionKey)}
            aria-label="Dismiss update banner"
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
