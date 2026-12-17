import type {
  AppSettings,
  DesktopApi,
  OpenPdfResult,
  PersistedStore,
  SavePdfResult,
  SignatureAsset,
  VlmDetectRequest,
  VlmDetectResponse,
} from '../types';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY',
  visionProvider: 'local-ml',
  visionApiKey: '',
  visionModel: '',
  ollamaBaseUrl: 'http://localhost:11434',
  autoDetectOnLoad: true,
  enableOcrFallback: true,
  detectionThreshold: 0.52,
  activeSignatureId: null,
};

const WEB_STORAGE_KEY = 'signflow_desktop_fallback_store_v1';

function createWebFallbackApi(): DesktopApi {
  return {
    isElectron: false,
    async openPdfDialog(): Promise<OpenPdfResult | null> {
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.pdf,application/pdf';
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file) {
            resolve(null);
            return;
          }
          const buf = await file.arrayBuffer();
          resolve({
            filePath: file.name,
            fileName: file.name,
            bytes: new Uint8Array(buf),
          });
        };
        input.click();
      });
    },
    async readPdfPath(): Promise<OpenPdfResult | null> {
      return null;
    },
    async savePdfDialog(defaultName: string, bytes: Uint8Array): Promise<SavePdfResult> {
      try {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = defaultName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return { saved: true, filePath: defaultName };
      } catch (err) {
        return {
          saved: false,
          error: err instanceof Error ? err.message : 'Download failed',
        };
      }
    },
    async revealInFolder(): Promise<void> {},
    async openPath(): Promise<void> {},
    async loadStore(): Promise<PersistedStore> {
      try {
        const raw = localStorage.getItem(WEB_STORAGE_KEY);
        if (!raw) return { signatures: [], settings: { ...DEFAULT_SETTINGS } };
        const parsed = JSON.parse(raw) as Partial<PersistedStore>;
        return {
          signatures: Array.isArray(parsed.signatures) ? parsed.signatures : [],
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        };
      } catch {
        return { signatures: [], settings: { ...DEFAULT_SETTINGS } };
      }
    },
    async saveSignatures(
      signatures: SignatureAsset[],
      activeSignatureId: string | null
    ): Promise<void> {
      const current = await this.loadStore();
      current.signatures = signatures;
      current.settings.activeSignatureId = activeSignatureId;
      localStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(current));
    },
    async saveSettings(settings: AppSettings): Promise<void> {
      const current = await this.loadStore();
      current.settings = { ...DEFAULT_SETTINGS, ...settings };
      localStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(current));
    },
    async detectWithVlm(_req: VlmDetectRequest): Promise<VlmDetectResponse> {
      return {
        ok: false,
        error: 'Cloud Vision LLM requires the Electron desktop runtime to avoid browser CORS restrictions.',
      };
    },
  };
}

let cachedApi: DesktopApi | null = null;

export function getDesktopApi(): DesktopApi {
  if (cachedApi) return cachedApi;
  if (typeof window !== 'undefined' && window.electronAPI) {
    cachedApi = window.electronAPI;
  } else {
    cachedApi = createWebFallbackApi();
  }
  return cachedApi;
}
