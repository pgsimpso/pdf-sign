import React, { useState } from 'react';
import { X, Check, RefreshCw, Download, ExternalLink, Loader2 } from 'lucide-react';
import type { AppSettings, DateFormatOption, UpdateChannel, UpdateState } from '../types';
import { getTodayFormatted } from '../lib/dateUtils';

interface SettingsModalProps {
  settings: AppSettings;
  isDesktop: boolean;
  updateState: UpdateState | null;
  sessionCount: number;
  onClearSessions: () => void;
  onSave: (next: AppSettings) => void;
  onCheckUpdates: (channel?: UpdateChannel) => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onClose: () => void;
}

const DATE_FORMATS: DateFormatOption[] = ['MM/DD/YYYY', 'YYYY-MM-DD', 'MMM D, YYYY', 'DD/MM/YYYY'];
const UPDATE_CHANNELS: Array<{ id: UpdateChannel; label: string; tag: string; description: string }> = [
  { id: 'stable', label: 'Stable', tag: 'Default', description: 'Tested official releases' },
  { id: 'beta', label: 'Beta', tag: 'Opt-in', description: 'Early preview builds' },
];

function formatUpdateStatus(state: UpdateState | null): string {
  if (!state) return 'Desktop auto-updates are active in installed builds.';
  const trackLabel = state.channel === 'beta' ? 'Beta' : 'Stable';
  switch (state.phase) {
    case 'checking':
      return `Checking GitHub Releases (${trackLabel.toLowerCase()} track)…`;
    case 'available':
      if (state.isDowngrade) {
        return `Stable v${state.latestVersion ?? ''} is available to switch back to.`;
      }
      if (state.latestIsPrerelease) {
        return `Beta v${state.latestVersion ?? ''} is available to download.`;
      }
      return `Version v${state.latestVersion ?? ''} is available to download.`;
    case 'not-available':
      return `You are up to date on ${trackLabel} (v${state.currentVersion}).`;
    case 'downloading':
      return `Downloading v${state.latestVersion ?? ''} (${state.percent ?? 0}%)…`;
    case 'downloaded':
      if (state.isDowngrade) {
        return `Stable v${state.latestVersion ?? ''} is downloaded and ready to install.`;
      }
      return `Version v${state.latestVersion ?? ''} is downloaded and ready to install.`;
    case 'unsupported':
      return state.error || 'Auto-updates run in packaged installer builds.';
    case 'error':
      return state.error || 'Could not reach update server.';
    default:
      return `Installed v${state.currentVersion} (${trackLabel} track).`;
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  isDesktop,
  updateState,
  sessionCount,
  onClearSessions,
  onSave,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const phase = updateState?.phase ?? 'idle';
  const canAutoDownload = updateState?.canAutoDownload ?? true;
  const pendingTrackSwitch =
    updateState != null && draft.updateChannel !== updateState.channel && phase !== 'downloading';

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
            <p className="text-xs text-slate-500 mt-1">Date format, privacy, and app updates.</p>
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
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Privacy</h3>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-[13px] font-medium text-slate-900">Save local drafts</div>
                <div className="text-xs text-slate-500">Keep encrypted drafts on this device to resume unfinished PDFs.</div>
              </div>
              <input
                type="checkbox"
                checked={draft.saveSessions}
                onChange={(e) => setDraft((p) => ({ ...p, saveSessions: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            <label className={`flex items-center justify-between gap-4 ${draft.saveSessions ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
              <div>
                <div className="text-[13px] font-medium text-slate-900">Clear after export</div>
                <div className="text-xs text-slate-500">Delete the local draft immediately after saving a signed PDF.</div>
              </div>
              <input
                type="checkbox"
                disabled={!draft.saveSessions}
                checked={draft.clearSessionOnExport}
                onChange={(e) => setDraft((p) => ({ ...p, clearSessionOnExport: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-[13px] font-medium text-slate-900">Flatten exported PDF</div>
                <div className="text-xs text-slate-500">Bake signatures into page images and strip hidden PDF metadata.</div>
              </div>
              <input
                type="checkbox"
                checked={draft.flattenOnExport}
                onChange={(e) => setDraft((p) => ({ ...p, flattenOnExport: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            {sessionCount > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-100/80 px-3.5 py-2.5">
                <div className="text-xs text-slate-600">
                  {sessionCount === 1 ? '1 local draft stored.' : `${sessionCount} local drafts stored.`}
                </div>
                <button
                  type="button"
                  onClick={onClearSessions}
                  className="px-3 py-1.5 rounded-md bg-white hover:bg-rose-50 border border-slate-200 text-rose-600 text-xs font-medium shrink-0 transition"
                >
                  Clear Drafts
                </button>
              </div>
            )}
          </section>

          <section className="space-y-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Updates</h3>

            <fieldset className="space-y-2">
              <div className="text-[13px] font-medium text-slate-900">Release track</div>
              <div className="grid grid-cols-2 gap-2">
                {UPDATE_CHANNELS.map(({ id, label, tag, description }) => {
                  const active = draft.updateChannel === id;
                  return (
                    <label
                      key={id}
                      className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg cursor-pointer transition ${
                        active ? 'bg-sign-navy text-white' : 'bg-slate-100/75 hover:bg-slate-100 text-slate-800'
                      }`}
                    >
                      <input
                        type="radio"
                        name="updateChannel"
                        value={id}
                        checked={active}
                        onChange={() => setDraft((p) => ({ ...p, updateChannel: id }))}
                        className="sr-only"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold">{label}</span>
                          <span
                            className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                              active
                                ? id === 'beta'
                                  ? 'bg-amber-400/20 text-amber-300'
                                  : 'bg-white/15 text-slate-200'
                                : 'bg-slate-200/80 text-slate-600'
                            }`}
                          >
                            {tag}
                          </span>
                        </div>
                        <div className={`text-xs mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                          {description}
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 text-amber-400 shrink-0" />}
                    </label>
                  );
                })}
              </div>
              {draft.updateChannel === 'beta' && (
                <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
                  Opt-in preview builds may include experimental changes. You can switch back to Stable anytime.
                </p>
              )}
            </fieldset>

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
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Yellowtab v{updateState?.currentVersion ?? '1.2.3'}
                    </span>
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                        (updateState?.currentIsPrerelease || draft.updateChannel === 'beta')
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-200/90 text-slate-600'
                      }`}
                    >
                      {updateState?.currentIsPrerelease ? 'Beta' : draft.updateChannel === 'beta' ? 'Beta Track' : 'Stable'}
                    </span>
                  </div>
                  <div className={`text-xs mt-0.5 break-words ${!pendingTrackSwitch && phase === 'error' ? 'text-rose-600' : 'text-slate-500'}`}>
                    {pendingTrackSwitch
                      ? `Track changed to ${draft.updateChannel === 'beta' ? 'Beta' : 'Stable'}. Click Check Now or Save to apply.`
                      : formatUpdateStatus(updateState)}
                  </div>
                </div>

                {!pendingTrackSwitch && phase === 'available' ? (
                  <button
                    type="button"
                    onClick={onDownloadUpdate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-semibold shrink-0 transition"
                  >
                    {canAutoDownload ? <Download className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
                    <span>{canAutoDownload ? 'Download' : 'Open Release'}</span>
                  </button>
                ) : !pendingTrackSwitch && phase === 'downloaded' ? (
                  <button
                    type="button"
                    onClick={onInstallUpdate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0 transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Restart &amp; Update</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={phase === 'checking' || phase === 'downloading'}
                    onClick={() => onCheckUpdates(draft.updateChannel)}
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
