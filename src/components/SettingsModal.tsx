import React, { useState } from 'react';
import { X, Cpu, Calendar, Sparkles, Sliders, Check } from 'lucide-react';
import type { AppSettings, DateFormatOption, VisionProvider } from '../types';
import { getTodayFormatted } from '../lib/dateUtils';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

const DATE_FORMATS: DateFormatOption[] = [
  'MM/DD/YYYY',
  'YYYY-MM-DD',
  'MMM D, YYYY',
  'DD/MM/YYYY',
];

const PROVIDERS: Array<{
  id: VisionProvider;
  label: string;
  desc: string;
  defaultModel: string;
  needsKey: boolean;
}> = [
  {
    id: 'local-ml',
    label: 'Built-in Local Vision + ML',
    desc: 'Offline visual line detector + neural MLP classifier + Tesseract OCR fallback. Instant & private.',
    defaultModel: '',
    needsKey: false,
  },
  {
    id: 'gemini',
    label: 'Google Gemini Vision',
    desc: 'Multimodal vision model for complex or hand-formatted layouts (auto-snaps to visual baselines).',
    defaultModel: 'gemini-2.5-flash',
    needsKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI Vision',
    desc: 'Uses GPT-4o / GPT-4o-mini Vision to locate signature & date blanks on arbitrary forms.',
    defaultModel: 'gpt-4o-mini',
    needsKey: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude Vision',
    desc: 'Uses Claude Vision to detect fields on dense legal/medical documents.',
    defaultModel: 'claude-3-5-sonnet-latest',
    needsKey: true,
  },
  {
    id: 'ollama',
    label: 'Local Ollama Vision',
    desc: 'Runs a local Vision LLM via Ollama (e.g. qwen2.5vl or llama3.2-vision) completely on-device.',
    defaultModel: 'qwen2.5vl',
    needsKey: false,
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onSave, onClose }) => {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const selectedProvider = PROVIDERS.find((p) => p.id === draft.visionProvider) ?? PROVIDERS[0];

  const handleProviderChange = (provider: VisionProvider) => {
    const info = PROVIDERS.find((p) => p.id === provider);
    setDraft((prev) => ({
      ...prev,
      visionProvider: provider,
      visionModel: info?.defaultModel ?? '',
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sign-navy text-white flex items-center justify-center">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Preferences & Vision/ML Engine</h2>
              <p className="text-xs text-slate-500">Configure date formatting and hotspot detection</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto">
          {/* Date Format */}
          <div>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 mb-2.5">
              <Calendar className="w-4 h-4 text-sign-navy" />
              Default Today&apos;s Date Format
            </label>
            <div className="grid grid-cols-2 gap-2">
              {DATE_FORMATS.map((fmt) => {
                const active = draft.defaultDateFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, defaultDateFormat: fmt }))}
                    className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition ${
                      active
                        ? 'border-sign-navy bg-slate-900 text-white shadow-sm'
                        : 'border-slate-200 hover:border-slate-300 bg-white text-slate-800'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">{fmt}</div>
                      <div className={`text-xs mt-0.5 ${active ? 'text-amber-300' : 'text-slate-500'}`}>
                        {getTodayFormatted(fmt)}
                      </div>
                    </div>
                    {active && <Check className="w-4 h-4 text-amber-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Vision / ML Engine */}
          <div>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 mb-2.5">
              <Cpu className="w-4 h-4 text-sign-navy" />
              Field Detection Engine (Vision / ML)
            </label>
            <div className="space-y-2">
              {PROVIDERS.map((p) => {
                const active = draft.visionProvider === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleProviderChange(p.id)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition flex items-start justify-between gap-3 ${
                      active
                        ? 'border-amber-400 bg-amber-50/70 ring-1 ring-amber-400'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        {p.id === 'local-ml' && <Sparkles className="w-3.5 h-3.5 text-amber-600" />}
                        {p.label}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{p.desc}</p>
                    </div>
                    <div
                      className={`w-4 h-4 mt-0.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        active ? 'border-amber-500 bg-amber-500' : 'border-slate-300'
                      }`}
                    >
                      {active && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                    </div>
                  </button>
                );
              })}
            </div>

            {draft.visionProvider !== 'local-ml' && (
              <div className="mt-3 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                {selectedProvider.needsKey && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      API Key
                    </label>
                    <input
                      type="password"
                      value={draft.visionApiKey}
                      onChange={(e) => setDraft((p) => ({ ...p, visionApiKey: e.target.value }))}
                      placeholder="Paste API key (stored locally on this device)"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
                    />
                  </div>
                )}

                {draft.visionProvider === 'ollama' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ollama Base URL
                    </label>
                    <input
                      type="text"
                      value={draft.ollamaBaseUrl}
                      onChange={(e) => setDraft((p) => ({ ...p, ollamaBaseUrl: e.target.value }))}
                      placeholder="http://localhost:11434"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Vision Model Name
                  </label>
                  <input
                    type="text"
                    value={draft.visionModel}
                    onChange={(e) => setDraft((p) => ({ ...p, visionModel: e.target.value }))}
                    placeholder={selectedProvider.defaultModel}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  If the Vision LLM is unreachable, SignFlow automatically falls back to Built-in Local Vision + ML.
                </p>
              </div>
            )}
          </div>

          {/* Local ML Controls */}
          <div className="space-y-3 pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-800">Auto-detect hotspots on PDF load</div>
                <div className="text-xs text-slate-500">Immediately surface signature & date fields when opening a document</div>
              </div>
              <input
                type="checkbox"
                checked={draft.autoDetectOnLoad}
                onChange={(e) => setDraft((p) => ({ ...p, autoDetectOnLoad: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded"
              />
            </div>

            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-slate-800">Neural OCR fallback for scanned PDFs</div>
                <div className="text-xs text-slate-500">Run local Tesseract LSTM OCR automatically on image-only pages</div>
              </div>
              <input
                type="checkbox"
                checked={draft.enableOcrFallback}
                onChange={(e) => setDraft((p) => ({ ...p, enableOcrFallback: e.target.checked }))}
                className="w-4 h-4 accent-sign-navy rounded"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-sm font-medium text-slate-800 mb-1">
                <span>ML Confidence Threshold</span>
                <span className="text-xs font-mono text-slate-500">
                  {Math.round(draft.detectionThreshold * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.35}
                max={0.8}
                step={0.01}
                value={draft.detectionThreshold}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, detectionThreshold: parseFloat(e.target.value) }))
                }
                className="w-full accent-sign-navy"
              />
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>More sensitive (catches subtle blanks)</span>
                <span>Stricter (fewer false positives)</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 px-6 py-3.5 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 text-sm font-semibold text-white bg-sign-navy hover:bg-slate-800 rounded-lg shadow-sm transition"
          >
            Save Preferences
          </button>
        </div>
      </form>
    </div>
  );
};
