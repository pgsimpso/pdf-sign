import React, { useState } from 'react';
import { X, Check, RefreshCw, Download, ExternalLink, Loader2, Sparkles, Minus, Plus } from 'lucide-react';
import type { AppSettings, DateFormatOption, UpdateChannel, UpdateState } from '../types';
import { getTodayFormatted } from '../lib/dateUtils';
import {
  FALLBACK_TEXT_SIZE_PT,
  MAX_TEXT_SIZE_PT,
  MIN_TEXT_SIZE_PT,
  TEXT_COLOR_PRESETS,
  TEXT_FONT_OPTIONS,
  TEXT_SIZE_PRESETS,
  getCssFontFamily,
  sanitizeTextSizePt,
  stepTextSizePt,
} from '../lib/textStyleUtils';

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
const UPDATE_CHANNELS: Array<{ id: UpdateChannel; label: string; note: string }> = [
  { id: 'stable', label: 'Stable', note: 'Official' },
  { id: 'beta', label: 'Beta', note: 'Preview' },
];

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
  const [sizeInput, setSizeInput] = useState(String(settings.defaultTextSizePt));
  const phase = updateState?.phase ?? 'idle';
  const canAutoDownload = updateState?.canAutoDownload ?? true;
  const pendingTrackSwitch =
    updateState != null && draft.updateChannel !== updateState.channel && phase !== 'downloading';

  const commitSizeInput = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setSizeInput(String(draft.defaultTextSizePt));
      return;
    }
    const clamped = sanitizeTextSizePt(parsed, draft.defaultTextSizePt);
    setSizeInput(String(clamped));
    setDraft((p) => ({ ...p, defaultTextSizeMode: 'fixed', defaultTextSizePt: clamped }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const parsedSize = Number.parseInt(sizeInput, 10);
          const nextDraft =
            draft.defaultTextSizeMode === 'fixed' && Number.isFinite(parsedSize)
              ? { ...draft, defaultTextSizePt: sanitizeTextSizePt(parsedSize, draft.defaultTextSizePt) }
              : draft;
          onSave(nextDraft);
          onClose();
        }}
        className="w-full max-w-xl rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="flex items-center justify-between px-8 pt-6 pb-2">
          <h2 className="text-lg font-semibold text-slate-950 tracking-tight">Settings</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 -mr-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-8 py-5 space-y-7 overflow-y-auto">
          <fieldset className="space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-400">Date</h3>
            <div className="grid grid-cols-2 gap-2">
              {DATE_FORMATS.map((fmt) => {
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

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  title="Match each PDF's font size"
                  aria-pressed={draft.defaultTextSizeMode === 'auto'}
                  onClick={() => setDraft((p) => ({ ...p, defaultTextSizeMode: 'auto' }))}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition shrink-0 ${
                    draft.defaultTextSizeMode === 'auto'
                      ? 'bg-sign-navy text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                  }`}
                >
                  <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>Match PDF</span>
                </button>
                <div
                  className={`inline-flex items-center rounded-md border border-slate-200 bg-slate-50 overflow-hidden transition-opacity ${
                    draft.defaultTextSizeMode === 'auto' ? 'opacity-60 hover:opacity-100 focus-within:opacity-100' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const next = stepTextSizePt(draft.defaultTextSizePt, -1);
                      setSizeInput(String(next));
                      setDraft((p) => ({
                        ...p,
                        defaultTextSizeMode: 'fixed',
                        defaultTextSizePt: next,
                      }));
                    }}
                    aria-label="Decrease font size"
                    className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 transition"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex items-center gap-0.5 px-1.5">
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
                          setDraft((p) => ({
                            ...p,
                            defaultTextSizeMode: 'fixed',
                            defaultTextSizePt: n,
                          }));
                        }
                      }}
                      onBlur={() => commitSizeInput(sizeInput)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitSizeInput(sizeInput);
                        }
                      }}
                      className="w-9 bg-transparent text-center text-xs font-mono font-semibold text-slate-900 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <span className="text-[11px] font-mono text-slate-400">pt</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = stepTextSizePt(draft.defaultTextSizePt, 1);
                      setSizeInput(String(next));
                      setDraft((p) => ({
                        ...p,
                        defaultTextSizeMode: 'fixed',
                        defaultTextSizePt: next,
                      }));
                    }}
                    aria-label="Increase font size"
                    className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-8 gap-1">
                {TEXT_SIZE_PRESETS.map((pt) => {
                  const active = draft.defaultTextSizeMode === 'fixed' && draft.defaultTextSizePt === pt;
                  return (
                    <button
                      key={pt}
                      type="button"
                      onClick={() => {
                        setSizeInput(String(pt));
                        setDraft((p) => ({ ...p, defaultTextSizeMode: 'fixed', defaultTextSizePt: pt }));
                      }}
                      className={`py-1 rounded text-xs font-mono transition ${
                        active
                          ? 'bg-sign-navy text-white font-semibold'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200/75'
                      }`}
                    >
                      {pt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2">
                <div className="inline-flex items-center rounded-md bg-slate-100 p-0.5">
                  {TEXT_FONT_OPTIONS.map((opt) => {
                    const active = draft.defaultTextFont === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, defaultTextFont: opt.id }))}
                        style={{ fontFamily: opt.css }}
                        className={`px-2.5 py-1 rounded text-xs transition ${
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
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, defaultTextBold: !p.defaultTextBold }))}
                  aria-label="Bold"
                  aria-pressed={draft.defaultTextBold}
                  className={`w-7 h-7 rounded-md text-xs font-bold transition flex items-center justify-center ${
                    draft.defaultTextBold
                      ? 'bg-sign-navy text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                  }`}
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, defaultTextItalic: !p.defaultTextItalic }))}
                  aria-label="Italic"
                  aria-pressed={draft.defaultTextItalic}
                  className={`w-7 h-7 rounded-md text-xs italic font-serif transition flex items-center justify-center ${
                    draft.defaultTextItalic
                      ? 'bg-sign-navy text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                  }`}
                >
                  I
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  {TEXT_COLOR_PRESETS.map((c) => {
                    const active = draft.defaultTextColor.toLowerCase() === c.hex.toLowerCase();
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, defaultTextColor: c.hex }))}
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
                <div className="h-8 min-w-[44px] rounded-md bg-slate-50 border border-slate-200/80 px-2 flex items-center justify-center">
                  <span
                    style={{
                      fontFamily: getCssFontFamily(draft.defaultTextFont),
                      fontWeight: draft.defaultTextBold ? 700 : 400,
                      fontStyle: draft.defaultTextItalic ? 'italic' : 'normal',
                      color: draft.defaultTextColor,
                      fontSize: `${Math.min(
                        20,
                        Math.max(
                          11,
                          draft.defaultTextSizeMode === 'auto' ? FALLBACK_TEXT_SIZE_PT : draft.defaultTextSizePt
                        )
                      )}px`,
                    }}
                    className="leading-none select-none"
                  >
                    Aa
                  </span>
                </div>
              </div>
            </div>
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
                <button
                  type="button"
                  onClick={onClearSessions}
                  className="px-3 py-1 rounded-md bg-white hover:bg-rose-50 border border-slate-200 text-rose-600 text-xs font-medium shrink-0 transition"
                >
                  Clear
                </button>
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
                        v{updateState?.currentVersion ?? '1.2.4'}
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
