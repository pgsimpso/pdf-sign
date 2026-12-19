import type { AppSettings, DesktopApi, LoadedSession, PersistedStore, SessionSaveRequest, SessionSummary } from '../types';
import {
  DEFAULT_TEXT_COLOR,
  FALLBACK_TEXT_SIZE_PT,
  sanitizeTextColor,
  sanitizeTextFont,
  sanitizeTextSizeMode,
  sanitizeTextSizePt,
} from '../lib/textStyleUtils';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY',
  defaultTextSizeMode: 'auto',
  defaultTextSizePt: FALLBACK_TEXT_SIZE_PT,
  defaultTextFont: 'sans',
  defaultTextColor: DEFAULT_TEXT_COLOR,
  defaultTextBold: false,
  defaultTextItalic: false,
  activeSignatureId: null,
  activeInitialsId: null,
  autoCheckUpdates: false,
  updateChannel: 'stable',
  saveSessions: true,
  clearSessionOnExport: true,
  flattenOnExport: false,
};

const sanitize = (raw?: Partial<AppSettings>): AppSettings => ({
  defaultDateFormat: raw?.defaultDateFormat ?? DEFAULT_SETTINGS.defaultDateFormat,
  defaultTextSizeMode: sanitizeTextSizeMode(raw?.defaultTextSizeMode),
  defaultTextSizePt: sanitizeTextSizePt(raw?.defaultTextSizePt, DEFAULT_SETTINGS.defaultTextSizePt),
  defaultTextFont: sanitizeTextFont(raw?.defaultTextFont),
  defaultTextColor: sanitizeTextColor(raw?.defaultTextColor),
  defaultTextBold: typeof raw?.defaultTextBold === 'boolean' ? raw.defaultTextBold : false,
  defaultTextItalic: typeof raw?.defaultTextItalic === 'boolean' ? raw.defaultTextItalic : false,
  activeSignatureId: typeof raw?.activeSignatureId === 'string' ? raw.activeSignatureId : null,
  activeInitialsId: typeof raw?.activeInitialsId === 'string' ? raw.activeInitialsId : null,
  autoCheckUpdates: typeof raw?.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : false,
  updateChannel: raw?.updateChannel === 'beta' ? 'beta' : 'stable',
  saveSessions: typeof raw?.saveSessions === 'boolean' ? raw.saveSessions : true,
  clearSessionOnExport: typeof raw?.clearSessionOnExport === 'boolean' ? raw.clearSessionOnExport : true,
  flattenOnExport: typeof raw?.flattenOnExport === 'boolean' ? raw.flattenOnExport : false,
});

const sanitizeWebStamps = (stamps: SessionSaveRequest['stamps']): SessionSaveRequest['stamps'] =>
  stamps.map((stamp) => {
    if (!stamp.signatureDataUrl) return stamp;
    if (stamp.signatureDataUrl.startsWith('data:image/png;base64,')) return stamp;
    const { signatureDataUrl: _omitted, ...rest } = stamp;
    return rest;
  });

const STORAGE_KEY = 'yellowtab_desktop_fallback_store_v1';
const WEB_SESSION_DB = 'yellowtab_sessions_v1';
const WEB_SESSION_STORE = 'sessions';
const WEB_MAX_SESSIONS = 10;

interface WebSessionRecord {
  id: string;
  summary: SessionSummary;
  pdfBytes: Uint8Array;
  stamps: SessionSaveRequest['stamps'];
  zoom?: number;
  scrollTop?: number;
}

function openWebSessionDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(WEB_SESSION_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(WEB_SESSION_STORE)) {
          db.createObjectStore(WEB_SESSION_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function webListSessions(): Promise<SessionSummary[]> {
  const db = await openWebSessionDb();
  if (!db) return [];
  try {
    const tx = db.transaction(WEB_SESSION_STORE, 'readonly');
    const all = (await idbReq(tx.objectStore(WEB_SESSION_STORE).getAll())) as WebSessionRecord[];
    return all
      .map((r) => r.summary)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  } catch {
    return [];
  } finally {
    db.close();
  }
}

async function webSaveSession(request: SessionSaveRequest): Promise<SessionSummary> {
  const now = new Date().toISOString();
  const stampCount = request.stamps.filter((s) => s.kind !== 'text' || Boolean(s.text?.trim())).length;
  const fallbackSummary: SessionSummary = {
    id: request.id,
    fileName: request.fileName,
    pageCount: request.pageCount,
    stampCount,
    createdAt: now,
    updatedAt: now,
    lastExportedAt: request.lastExportedAt ?? null,
    hasUnsavedChanges: request.hasUnsavedChanges,
  };
  const db = await openWebSessionDb();
  if (!db) return fallbackSummary;
  try {
    const tx = db.transaction(WEB_SESSION_STORE, 'readwrite');
    const store = tx.objectStore(WEB_SESSION_STORE);
    const existing = (await idbReq(store.get(request.id))) as WebSessionRecord | undefined;
    const pdfBytes = request.pdfBytes ? new Uint8Array(request.pdfBytes) : existing?.pdfBytes;
    if (!pdfBytes) throw new Error('Missing PDF bytes for new session.');
    const summary: SessionSummary = {
      ...fallbackSummary,
      createdAt: existing?.summary.createdAt ?? now,
      lastExportedAt: request.lastExportedAt !== undefined ? request.lastExportedAt : (existing?.summary.lastExportedAt ?? null),
    };
    const record: WebSessionRecord = {
      id: request.id,
      summary,
      pdfBytes,
      stamps: sanitizeWebStamps(request.stamps),
      zoom: request.zoom ?? existing?.zoom,
      scrollTop: request.scrollTop ?? existing?.scrollTop,
    };
    await idbReq(store.put(record));

    const all = (await idbReq(store.getAll())) as WebSessionRecord[];
    if (all.length > WEB_MAX_SESSIONS) {
      const candidates = all
        .filter((r) => r.id !== request.id)
        .sort((a, b) => {
          const aClean = !a.summary.hasUnsavedChanges && Boolean(a.summary.lastExportedAt) ? 0 : 1;
          const bClean = !b.summary.hasUnsavedChanges && Boolean(b.summary.lastExportedAt) ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return Date.parse(a.summary.updatedAt) - Date.parse(b.summary.updatedAt);
        });
      for (const victim of candidates.slice(0, all.length - WEB_MAX_SESSIONS)) {
        await idbReq(store.delete(victim.id));
      }
    }
    return summary;
  } finally {
    db.close();
  }
}

async function webLoadSession(sessionId: string): Promise<LoadedSession | null> {
  const db = await openWebSessionDb();
  if (!db) return null;
  try {
    const tx = db.transaction(WEB_SESSION_STORE, 'readonly');
    const record = (await idbReq(tx.objectStore(WEB_SESSION_STORE).get(sessionId))) as WebSessionRecord | undefined;
    if (!record) return null;
    return {
      summary: record.summary,
      pdfBytes: new Uint8Array(record.pdfBytes),
      stamps: record.stamps,
      zoom: record.zoom,
      scrollTop: record.scrollTop,
    };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function webDeleteSession(sessionId: string): Promise<void> {
  const db = await openWebSessionDb();
  if (!db) return;
  try {
    const tx = db.transaction(WEB_SESSION_STORE, 'readwrite');
    await idbReq(tx.objectStore(WEB_SESSION_STORE).delete(sessionId));
  } catch {
    // ignore
  } finally {
    db.close();
  }
}

async function webClearSessions(): Promise<void> {
  const db = await openWebSessionDb();
  if (!db) return;
  try {
    const tx = db.transaction(WEB_SESSION_STORE, 'readwrite');
    await idbReq(tx.objectStore(WEB_SESSION_STORE).clear());
  } catch {
    // ignore
  } finally {
    db.close();
  }
}

async function webPurgeSignatureIds(signatureIds: string[]): Promise<void> {
  if (signatureIds.length === 0) return;
  const deleted = new Set(signatureIds);
  const db = await openWebSessionDb();
  if (!db) return;
  try {
    const tx = db.transaction(WEB_SESSION_STORE, 'readwrite');
    const store = tx.objectStore(WEB_SESSION_STORE);
    const all = (await idbReq(store.getAll())) as WebSessionRecord[];
    for (const record of all) {
      const filtered = record.stamps.filter((s) => !s.signatureId || !deleted.has(s.signatureId));
      if (filtered.length !== record.stamps.length) {
        await idbReq(store.put({
          ...record,
          stamps: filtered,
          summary: {
            ...record.summary,
            stampCount: filtered.filter((s) => s.kind !== 'text' || Boolean(s.text?.trim())).length,
          },
        }));
      }
    }
  } catch {
    // ignore
  } finally {
    db.close();
  }
}

const createWebFallbackApi = (): DesktopApi => ({
  isElectron: false,
  openPdfDialog: () =>
    new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.pdf,application/pdf' });
      input.onchange = async () => {
        const f = input.files?.[0];
        resolve(f ? { fileName: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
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
    const nextIds = new Set(signatures.map((s) => s.id));
    const deletedIds = cur.signatures.map((s) => s.id).filter((id) => !nextIds.has(id));
    const nextInit = activeInitialsId !== undefined ? activeInitialsId : (cur.settings.activeInitialsId ?? null);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ signatures, settings: { ...cur.settings, activeSignatureId, activeInitialsId: nextInit } }));
    if (deletedIds.length > 0) {
      await webPurgeSignatureIds(deletedIds);
    }
  },
  async saveSettings(settings) {
    const cur = await this.loadStore();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...cur, settings: sanitize(settings) }));
  },
  listSessions: webListSessions,
  saveSession: webSaveSession,
  loadSession: webLoadSession,
  deleteSession: webDeleteSession,
  clearSessions: webClearSessions,
});

let cachedApi: DesktopApi | null = null;
export const getDesktopApi = (): DesktopApi =>
  (cachedApi ??= typeof window !== 'undefined' && window.electronAPI ? window.electronAPI : createWebFallbackApi());
