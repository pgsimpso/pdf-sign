import React, { useState } from 'react';
import { X, Check, RefreshCw, Download, ExternalLink, Loader2 } from 'lucide-react';
import type { AppSettings, DateFormatOption, UpdateState } from '../types';
import { getTodayFormatted } from '../lib/dateUtils';

interface SettingsModalProps {
  settings: AppSettings;
  isDesktop: boolean;
  updateState: UpdateState | null;
  onSave: (next: AppSettings) => void;
  onCheckUpdates: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onClose: () => void;
}

const DATE_FORMATS: DateFormatOption[] = ['MM/DD/YYYY', 'YYYY-MM-DD', 'MMM D, YYYY', 'DD/MM/YYYY'];
const TOGGLES: Array<{ key: 'autoDetectOnLoad' | 'enableOcrFallback'; title: string; desc: string }> = [
  { key: 'autoDetectOnLoad', title: 'Auto-detect on load', desc: 'Surface signature and paired date hotspots automatically.' },
  { key: 'enableOcrFallback', title: 'OCR fallback', desc: 'Run local Tesseract OCR on scanned pages.' },
];

function formatUpdateStatus(state: UpdateState | null): string {
  if (!state) return 'Desktop auto-updates are active in installed builds.';
  switch (state.phase) {
    case 'checking':
      return 'Checking GitHub Releases for a newer version…';
    case 'available':
      return `Version v${state.latestVersion ?? ''} is available to download.`;
    case 'not-available':
      return `You are up to date (v${state.currentVersion}).`;
    case 'downloading':
      return `Downloading v${state.latestVersion ?? ''} (${state.percent ?? 0}%)…`;
    case 'downloaded':
      return `Version v${state.latestVersion ?? ''} is downloaded and ready to install.`;
    case 'unsupported':
      return state.error || 'Auto-updates run in packaged installer builds.';
    case 'error':
      return state.error || 'Could not reach update server.';
    default:
      return `Installed version v${state.currentVersion}.`;
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  isDesktop,
  updateState,
  onSave,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const phase = updateState?.phase ?? 'idle';
  const canAutoDownload = updateState?.canAutoDownload ?? true;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
          onClose();
        }}
        className="w-full max-w-xl rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="flex items-start justify-between px-8 pt-7 pb-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-950 tracking-tight">Settings</h2>
            <p className="text-xs text-slate-500 mt-1">Date format, local offline detection, and app updates.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-8 py-6 space-y-8 overflow-y-auto">
          <fieldset className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Date Format</h3>
            <div className="grid grid-cols-2 gap-2">
              {DATE_FORMATS.map((fmt) => {
                const active = draft.defaultDateFormat === fmt;
                return (
                  <label key={fmt} className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg cursor-pointer transition ${active ? 'bg-sign-navy text-white' : 'bg-slate-100/75 hover:bg-slate-100 text-slate-800'}`}>
                    <input type="radio" name="dateFormat" value={fmt} checked={active} onChange={() => setDraft((p) => ({ ...p, defaultDateFormat: fmt }))} className="sr-only" />
                    <div>
                      <div className="text-xs font-semibold">{fmt}</div>
                      <div className={`text-xs mt-0.5 ${active ? 'text-amber-300' : 'text-slate-500'}`}>{getTodayFormatted(fmt)}</div>
                    </div>
                    {active && <Check className="w-4 h-4 text-amber-400" />}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <section className="space-y-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Detection</h3>
            {TOGGLES.map(({ key, title, desc }) => (
              <label key={key} className="flex items-center justify-between gap-4 cursor-pointer">
                <div>
                  <div className="text-[13px] font-medium text-slate-900">{title}</div>
                  <div className="text-xs text-slate-500">{desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={draft[key]}
                  onChange={(e) => setDraft((p) => ({ ...p, [key]: e.target.checked }))}
                  className="w-4 h-4 accent-sign-navy rounded shrink-0"
                />
              </label>
            ))}

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[13px] font-medium text-slate-900">
                <span>Threshold</span>
                <span className="text-xs font-mono text-slate-400">{Math.round(draft.detectionThreshold * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.35}
                max={0.8}
                step={0.01}
                value={draft.detectionThreshold}
                onChange={(e) => setDraft((p) => ({ ...p, detectionThreshold: parseFloat(e.target.value) }))}
                className="w-full accent-sign-navy"
              />
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>More sensitive</span>
                <span>Stricter</span>
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Updates</h3>
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-[13px] font-medium text-slate-900">Check on launch</div>
                <div className="text-xs text-slate-500">Look for new Yellowtab releases automatically when opening the app.</div>
              </div>
              <input
                type="checkbox"
                checked={draft.autoCheckUpdates}
                onChange={(e) => setDraft((p) => ({ ...p, autoCheckUpdates: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            {isDesktop && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-100/80 px-3.5 py-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800">
                    Yellowtab v{updateState?.currentVersion ?? '1.0.0'}
                  </div>
                  <div className={`text-xs mt-0.5 break-words ${phase === 'error' ? 'text-rose-600' : 'text-slate-500'}`}>
                    {formatUpdateStatus(updateState)}
                  </div>
                </div>

                {phase === 'available' ? (
                  <button
                    type="button"
                    onClick={onDownloadUpdate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-semibold shrink-0 transition"
                  >
                    {canAutoDownload ? <Download className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
                    <span>{canAutoDownload ? 'Download' : 'Open Release'}</span>
                  </button>
                ) : phase === 'downloaded' ? (
                  <button
                    type="button"
                    onClick={onInstallUpdate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0 transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Restart Now</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={phase === 'checking' || phase === 'downloading'}
                    onClick={onCheckUpdates}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-medium disabled:opacity-50 shrink-0 transition"
                  >
                    {phase === 'checking' || phase === 'downloading' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{phase === 'checking' ? 'Checking…' : 'Check Now'}</span>
                  </button>
                )}
              </div>
            )}
          </section>
        </div>

        <div className="flex items-center justify-end gap-3 px-8 py-4 bg-slate-50/80">
          <button type="button" onClick={onClose} className="px-3.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 rounded-md transition">Cancel</button>
          <button type="submit" className="px-5 py-2 text-xs font-semibold text-white bg-sign-navy hover:bg-slate-800 rounded-md transition">Save</button>
        </div>
      </form>
    </div>
  );
};
