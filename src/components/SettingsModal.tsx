import React, { useState } from 'react';
import { X, Check, RefreshCw, Download, ExternalLink, Loader2 } from 'lucide-react';
import type { AppSettings, DateFormatOption, UpdateChannel, UpdateState } from '../types';
import { DATE_FORMAT_OPTIONS } from '../../shared/settings';
import { getTodayFormatted } from '../lib/dateUtils';
import type { TextStyleDefaults } from '../lib/textStyleUtils';
import { TextStyleControls } from './TextStyleControls';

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

const UPDATE_CHANNELS: Array<{ id: UpdateChannel; label: string; note: string }> = [
  { id: 'stable', label: 'Stable', note: 'Official' },
  { id: 'beta', label: 'Beta', note: 'Preview' },
];

const FALLBACK_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

function formatUpdateStatus(state: UpdateState | null): string {
  if (!state) return '';
  switch (state.phase) {
    case 'checking':
      return 'Checking…';
    case 'available':
      return state.isDowngrade
        ? `Stable v${state.latestVersion ?? ''}`
        : `v${state.latestVersion ?? ''} available`;
    case 'not-available':
      return 'Up to date';
    case 'downloading':
      return `Downloading ${state.percent ?? 0}%`;
    case 'downloaded':
      return `v${state.latestVersion ?? ''} ready`;
    case 'unsupported':
      return state.error || 'Installer builds only';
    case 'error':
      return state.error || 'Check failed';
    default:
      return '';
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
  const [confirmClear, setConfirmClear] = useState(false);
  const phase = updateState?.phase ?? 'idle';
  const canAutoDownload = updateState?.canAutoDownload ?? true;
  const pendingTrackSwitch =
    updateState != null && draft.updateChannel !== updateState.channel && phase !== 'downloading';

  const textStyleValue: TextStyleDefaults = {
    sizeMode: draft.defaultTextSizeMode,
    sizePt: draft.defaultTextSizePt,
    font: draft.defaultTextFont,
    color: draft.defaultTextColor,
    bold: draft.defaultTextBold,
    italic: draft.defaultTextItalic,
  };

  const handleTextStyleChange = (patch: Partial<TextStyleDefaults>) => {
    setDraft((p) => ({
      ...p,
      ...(patch.sizeMode !== undefined ? { defaultTextSizeMode: patch.sizeMode } : {}),
      ...(patch.sizePt !== undefined ? { defaultTextSizePt: patch.sizePt } : {}),
      ...(patch.font !== undefined ? { defaultTextFont: patch.font } : {}),
      ...(patch.color !== undefined ? { defaultTextColor: patch.color } : {}),
      ...(patch.bold !== undefined ? { defaultTextBold: patch.bold } : {}),
      ...(patch.italic !== undefined ? { defaultTextItalic: patch.italic } : {}),
    }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
          onClose();
        }}
        className="w-full max-w-xl rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="flex items-center justify-between px-8 pt-6 pb-2">
          <h2 id="settings-modal-title" className="text-lg font-semibold text-slate-950 tracking-tight">Settings</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-8 py-5 space-y-7 overflow-y-auto">
          <fieldset className="space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Date</h3>
            <div className="grid grid-cols-2 gap-2">
              {DATE_FORMAT_OPTIONS.map((fmt: DateFormatOption) => {
                const active = draft.defaultDateFormat === fmt;
                return (
                  <label key={fmt} className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg cursor-pointer transition ${active ? 'bg-sign-navy text-white' : 'bg-slate-100/75 hover:bg-slate-100 text-slate-800'}`}>
                    <input type="radio" name="dateFormat" value={fmt} checked={active} onChange={() => setDraft((p) => ({ ...p, defaultDateFormat: fmt }))} className="sr-only" />
                    <div>
                      <div className={`text-xs font-semibold ${active ? 'text-white' : 'text-slate-900'}`}>{getTodayFormatted(fmt)}</div>
                      <div className={`text-[11px] font-mono mt-0.5 ${active ? 'text-slate-300' : 'text-slate-400'}`}>{fmt}</div>
                    </div>
                    {active && <Check className="w-4 h-4 text-amber-400" />}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Text</h3>
            <TextStyleControls
              layout="settings"
              value={textStyleValue}
              onChange={handleTextStyleChange}
            />
          </section>

          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Privacy</h3>

            <label className="flex items-center justify-between gap-4 cursor-pointer" title="Encrypted locally">
              <span className="text-[13px] font-medium text-slate-900">Auto-save drafts</span>
              <input
                type="checkbox"
                checked={draft.saveSessions}
                onChange={(e) => setDraft((p) => ({ ...p, saveSessions: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            <label className={`flex items-center justify-between gap-4 ${draft.saveSessions ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
              <span className="text-[13px] font-medium text-slate-900">Clear after export</span>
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
                <div className="text-[13px] font-medium text-slate-900">Flatten PDF</div>
                <div className="text-xs text-slate-400">Locked pages, no metadata</div>
              </div>
              <input
                type="checkbox"
                checked={draft.flattenOnExport}
                onChange={(e) => setDraft((p) => ({ ...p, flattenOnExport: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            {sessionCount > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-100/80 px-3.5 py-2">
                <div className="text-xs text-slate-600">
                  {sessionCount === 1 ? '1 draft' : `${sessionCount} drafts`}
                </div>
                {confirmClear ? (
                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-2.5 py-1 rounded-md text-xs font-medium text-slate-500 hover:text-slate-900 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(false);
                        onClearSessions();
                      }}
                      className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition"
                    >
                      Confirm
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="px-3 py-1 rounded-md bg-white hover:bg-rose-50 border border-slate-200 text-rose-600 text-xs font-medium shrink-0 transition"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Updates</h3>

            <div className="grid grid-cols-2 gap-2">
              {UPDATE_CHANNELS.map(({ id, label, note }) => {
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
                    <div className="flex items-baseline gap-2">
                      <span className="text-xs font-semibold">{label}</span>
                      <span className={`text-[11px] ${active ? 'text-slate-300' : 'text-slate-400'}`}>{note}</span>
                    </div>
                    {active && <Check className="w-4 h-4 text-amber-400 shrink-0" />}
                  </label>
                );
              })}
            </div>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <span className="text-[13px] font-medium text-slate-900">Check on launch</span>
              <input
                type="checkbox"
                checked={draft.autoCheckUpdates}
                onChange={(e) => setDraft((p) => ({ ...p, autoCheckUpdates: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded shrink-0"
              />
            </label>

            {isDesktop && (() => {
              const statusText = pendingTrackSwitch
                ? `Switch to ${draft.updateChannel === 'beta' ? 'Beta' : 'Stable'}`
                : formatUpdateStatus(updateState);
              return (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-100/80 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold font-mono text-slate-800">
                        v{updateState?.currentVersion ?? FALLBACK_VERSION}
                      </span>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                          updateState?.currentIsPrerelease
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200/90 text-slate-600'
                        }`}
                      >
                        {updateState?.currentIsPrerelease ? 'Beta' : 'Stable'}
                      </span>
                    </div>
                    {statusText && (
                      <div className={`text-xs mt-0.5 break-words ${!pendingTrackSwitch && phase === 'error' ? 'text-rose-600' : 'text-slate-500'}`}>
                        {statusText}
                      </div>
                    )}
                  </div>

                  {!pendingTrackSwitch && phase === 'available' ? (
                    <button
                      type="button"
                      onClick={onDownloadUpdate}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-semibold shrink-0 transition"
                    >
                      {canAutoDownload ? <Download className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
                      <span>{canAutoDownload ? 'Download' : 'Open'}</span>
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
                      <span>{phase === 'checking' ? 'Checking…' : 'Check'}</span>
                    </button>
                  )}
                </div>
              );
            })()}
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
