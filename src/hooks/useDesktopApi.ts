import type { AppSettings, DesktopApi, PersistedStore } from '../types';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY',
  activeSignatureId: null,
  activeInitialsId: null,
  autoCheckUpdates: true,
  updateChannel: 'stable',
};

const sanitize = (raw?: Partial<AppSettings>): AppSettings => ({
  defaultDateFormat: raw?.defaultDateFormat ?? DEFAULT_SETTINGS.defaultDateFormat,
  activeSignatureId: typeof raw?.activeSignatureId === 'string' ? raw.activeSignatureId : null,
  activeInitialsId: typeof raw?.activeInitialsId === 'string' ? raw.activeInitialsId : null,
  autoCheckUpdates: typeof raw?.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : true,
  updateChannel: raw?.updateChannel === 'beta' ? 'beta' : 'stable',
});

const STORAGE_KEY = 'yellowtab_desktop_fallback_store_v1';

const createWebFallbackApi = (): DesktopApi => ({
  isElectron: false,
  openPdfDialog: () =>
    new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.pdf,application/pdf' });
      input.onchange = async () => {
        const f = input.files?.[0];
        resolve(f ? { filePath: f.name, fileName: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
      };
      input.click();
    }),
  async savePdfDialog(defaultName, bytes) {
    try {
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: defaultName });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { saved: true, filePath: defaultName };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : 'Download failed' };
    }
  },
  revealInFolder: async () => {},
  openPath: async () => {},
  async loadStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Partial<PersistedStore>;
      return { signatures: Array.isArray(parsed.signatures) ? parsed.signatures : [], settings: sanitize(parsed.settings) };
    } catch {
      return { signatures: [], settings: { ...DEFAULT_SETTINGS } };
    }
  },
  async saveSignatures(signatures, activeSignatureId, activeInitialsId) {
    const cur = await this.loadStore();
    const nextInit = activeInitialsId !== undefined ? activeInitialsId : (cur.settings.activeInitialsId ?? null);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ signatures, settings: { ...cur.settings, activeSignatureId, activeInitialsId: nextInit } }));
  },
  async saveSettings(settings) {
    const cur = await this.loadStore();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...cur, settings: sanitize(settings) }));
  },
});

let cachedApi: DesktopApi | null = null;
export const getDesktopApi = (): DesktopApi =>
  (cachedApi ??= typeof window !== 'undefined' && window.electronAPI ? window.electronAPI : createWebFallbackApi());
