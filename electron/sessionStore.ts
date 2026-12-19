import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { MAX_SESSION_JSON_BYTES, isValidPngDataUrl } from './security';
import { PRIVATE_DIR_MODE, type VaultCipher, writeFileAtomic, writeFileAtomicSync } from './vaultCrypto';

export interface StoredRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StoredStamp {
  id: string;
  pageIndex: number;
  kind: 'signature' | 'initials' | 'date' | 'text';
  rect: StoredRect;
  rotation?: number;
  signatureId?: string;
  signatureDataUrl?: string;
  text?: string;
  fontSizeRatio?: number;
  fontColor?: string;
  fontFamily?: 'sans' | 'serif' | 'mono';
  fontBold?: boolean;
  fontItalic?: boolean;
}

export interface SessionSummary {
  id: string;
  fileName: string;
  sourceFilePath?: string;
  pageCount: number;
  stampCount: number;
  createdAt: string;
  updatedAt: string;
  lastExportedAt?: string | null;
  hasUnsavedChanges: boolean;
}

export interface SessionSaveRequest {
  id: string;
  fileName: string;
  sourceFilePath?: string;
  pageCount: number;
  stamps: StoredStamp[];
  zoom?: number;
  scrollTop?: number;
  lastExportedAt?: string | null;
  hasUnsavedChanges: boolean;
  pdfBytes?: Uint8Array | number[];
}

export interface LoadedSession {
  summary: SessionSummary;
  pdfBytes: Uint8Array;
  stamps: StoredStamp[];
  zoom?: number;
  scrollTop?: number;
}

type PersistedStamp = Omit<StoredStamp, 'signatureDataUrl'> & {
  signatureDataUrl?: string;
  assetKey?: string;
};

interface PersistedSessionFile {
  version: 1;
  summary: SessionSummary;
  stamps: PersistedStamp[];
  assets: Record<string, string>;
  zoom?: number;
  scrollTop?: number;
}

const MAX_PDF_BYTES = 100 * 1024 * 1024; // 100 MB safety ceiling
const DEFAULT_MAX_SESSIONS = 10;
const SESSION_META_FILE = 'session.json';
const SESSION_PDF_FILE = 'source.pdf';

export function sanitizeSessionId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Invalid session identifier.');
  }
  return cleaned.slice(0, 120);
}

function toBuffer(bytes: Uint8Array | number[]): Buffer {
  return bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes);
}

function packStamps(stamps: StoredStamp[]): { stamps: PersistedStamp[]; assets: Record<string, string> } {
  const assets: Record<string, string> = {};
  const urlToKey = new Map<string, string>();
  let nextIdx = 0;

  const packed: PersistedStamp[] = stamps.map((stamp) => {
    const { signatureDataUrl, ...rest } = stamp;
    if (!signatureDataUrl || !isValidPngDataUrl(signatureDataUrl)) {
      return { ...rest, rect: { ...stamp.rect } };
    }
    let key = urlToKey.get(signatureDataUrl);
    if (!key) {
      key = `a${nextIdx++}`;
      urlToKey.set(signatureDataUrl, key);
      assets[key] = signatureDataUrl;
    }
    return { ...rest, rect: { ...stamp.rect }, assetKey: key };
  });

  return { stamps: packed, assets };
}

function unpackStamps(stamps: PersistedStamp[], assets: Record<string, string> | undefined): StoredStamp[] {
  return stamps.map((stamp) => {
    const { assetKey, signatureDataUrl, ...rest } = stamp;
    const rawDataUrl =
      assetKey && assets && Object.prototype.hasOwnProperty.call(assets, assetKey)
        ? assets[assetKey]
        : signatureDataUrl;
    const validDataUrl = rawDataUrl && isValidPngDataUrl(rawDataUrl) ? rawDataUrl : undefined;
    return validDataUrl
      ? { ...rest, rect: { ...stamp.rect }, signatureDataUrl: validDataUrl }
      : { ...rest, rect: { ...stamp.rect } };
  });
}

function countMeaningfulStamps(stamps: StoredStamp[]): number {
  return stamps.filter((s) => s.kind !== 'text' || Boolean(s.text?.trim())).length;
}

function isValidSummary(raw: unknown): raw is SessionSummary {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Partial<SessionSummary>;
  return (
    typeof s.id === 'string' &&
    s.id.length > 0 &&
    typeof s.fileName === 'string' &&
    s.fileName.length > 0 &&
    typeof s.pageCount === 'number' &&
    typeof s.stampCount === 'number' &&
    typeof s.createdAt === 'string' &&
    typeof s.updatedAt === 'string' &&
    typeof s.hasUnsavedChanges === 'boolean'
  );
}

function stripSummaryPath(summary: SessionSummary, id: string): SessionSummary {
  const { sourceFilePath: _omitted, ...rest } = summary;
  return { ...rest, id };
}

export class SessionStore {
  private readonly rootDir: string;
  private readonly maxSessions: number;
  private readonly cipher: VaultCipher | null;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(rootDir: string, options?: { maxSessions?: number; cipher?: VaultCipher | null }) {
    this.rootDir = rootDir;
    this.maxSessions = options?.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.cipher = options?.cipher ?? null;
  }

  private sessionDir(safeId: string): string {
    return path.join(this.rootDir, safeId);
  }

  private encodeBytes(plain: Buffer): Buffer {
    return this.cipher ? this.cipher.encrypt(plain) : plain;
  }

  private decodeBytes(raw: Buffer): Buffer {
    return this.cipher ? this.cipher.decrypt(raw) : raw;
  }

  private serializePayload(payload: PersistedSessionFile): Buffer {
    const jsonBuf = Buffer.from(JSON.stringify(payload), 'utf-8');
    if (jsonBuf.byteLength > MAX_SESSION_JSON_BYTES) {
      throw new Error('Session data exceeds maximum allowed size.');
    }
    return this.encodeBytes(jsonBuf);
  }

  private enqueue<T>(safeId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(safeId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(task);
    const tracked = next.finally(() => {
      if (this.queues.get(safeId) === tracked) {
        this.queues.delete(safeId);
      }
    });
    this.queues.set(safeId, tracked);
    return next;
  }

  private buildPersistedPayload(
    safeId: string,
    request: SessionSaveRequest,
    existing: PersistedSessionFile | null
  ): PersistedSessionFile {
    const now = new Date().toISOString();
    const { stamps, assets } = packStamps(request.stamps);
    const summary: SessionSummary = {
      id: safeId,
      fileName: request.fileName,
      pageCount: Math.max(0, Math.round(request.pageCount)),
      stampCount: countMeaningfulStamps(request.stamps),
      createdAt: existing?.summary.createdAt ?? now,
      updatedAt: now,
      lastExportedAt: request.lastExportedAt !== undefined ? request.lastExportedAt : (existing?.summary.lastExportedAt ?? null),
      hasUnsavedChanges: Boolean(request.hasUnsavedChanges),
    };
    return {
      version: 1,
      summary,
      stamps,
      assets,
      zoom: typeof request.zoom === 'number' && Number.isFinite(request.zoom) ? request.zoom : existing?.zoom,
      scrollTop: typeof request.scrollTop === 'number' && Number.isFinite(request.scrollTop) ? request.scrollTop : existing?.scrollTop,
    };
  }

  async saveSession(request: SessionSaveRequest): Promise<SessionSummary> {
    const safeId = sanitizeSessionId(request.id);
    return this.enqueue(safeId, async () => {
      const dir = this.sessionDir(safeId);
      await fs.mkdir(this.rootDir, { recursive: true, mode: PRIVATE_DIR_MODE });
      await fs.chmod(this.rootDir, PRIVATE_DIR_MODE).catch(() => {});
      await fs.mkdir(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
      await fs.chmod(dir, PRIVATE_DIR_MODE).catch(() => {});

      const pdfPath = path.join(dir, SESSION_PDF_FILE);
      const metaPath = path.join(dir, SESSION_META_FILE);

      if (request.pdfBytes !== undefined) {
        const buf = toBuffer(request.pdfBytes);
        if (buf.byteLength > MAX_PDF_BYTES) {
          throw new Error('PDF exceeds maximum auto-save size limit.');
        }
        await writeFileAtomic(pdfPath, this.encodeBytes(buf));
      } else {
        try {
          await fs.access(pdfPath);
        } catch {
          throw new Error('Cannot update session without source PDF bytes.');
        }
      }

      let existing: PersistedSessionFile | null = null;
      try {
        const metaRaw = this.decodeBytes(await fs.readFile(metaPath)).toString('utf-8');
        existing = JSON.parse(metaRaw) as PersistedSessionFile;
      } catch {
        existing = null;
      }

      const payload = this.buildPersistedPayload(safeId, request, existing);
      await writeFileAtomic(metaPath, this.serializePayload(payload));
      await this.pruneSessions(safeId);
      return payload.summary;
    });
  }

  saveSessionSync(request: SessionSaveRequest): boolean {
    try {
      const safeId = sanitizeSessionId(request.id);
      const dir = this.sessionDir(safeId);
      fsSync.mkdirSync(this.rootDir, { recursive: true, mode: PRIVATE_DIR_MODE });
      try { fsSync.chmodSync(this.rootDir, PRIVATE_DIR_MODE); } catch {}
      fsSync.mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
      try { fsSync.chmodSync(dir, PRIVATE_DIR_MODE); } catch {}

      const pdfPath = path.join(dir, SESSION_PDF_FILE);
      const metaPath = path.join(dir, SESSION_META_FILE);

      if (request.pdfBytes !== undefined) {
        const buf = toBuffer(request.pdfBytes);
        if (buf.byteLength > MAX_PDF_BYTES) return false;
        writeFileAtomicSync(pdfPath, this.encodeBytes(buf));
      } else if (!fsSync.existsSync(pdfPath)) {
        return false;
      }

      let existing: PersistedSessionFile | null = null;
      try {
        const metaRaw = this.decodeBytes(fsSync.readFileSync(metaPath)).toString('utf-8');
        existing = JSON.parse(metaRaw) as PersistedSessionFile;
      } catch {
        existing = null;
      }

      const payload = this.buildPersistedPayload(safeId, request, existing);
      writeFileAtomicSync(metaPath, this.serializePayload(payload));
      return true;
    } catch {
      return false;
    }
  }

  async listSessions(): Promise<SessionSummary[]> {
    try {
      const entries = await fs.readdir(this.rootDir, { withFileTypes: true });
      const summaries: SessionSummary[] = [];

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(this.rootDir, entry.name);
        const metaPath = path.join(dir, SESSION_META_FILE);
        const pdfPath = path.join(dir, SESSION_PDF_FILE);
        try {
          await fs.access(pdfPath);
          const metaRaw = this.decodeBytes(await fs.readFile(metaPath)).toString('utf-8');
          const parsed = JSON.parse(metaRaw) as Partial<PersistedSessionFile>;
          if (isValidSummary(parsed.summary)) {
            summaries.push(stripSummaryPath(parsed.summary, entry.name));
          }
        } catch {
          // Ignore incomplete or corrupt session folders
        }
      }

      return summaries.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    } catch {
      return [];
    }
  }

  async loadSession(sessionId: string): Promise<LoadedSession | null> {
    let safeId: string;
    try {
      safeId = sanitizeSessionId(sessionId);
    } catch {
      return null;
    }

    const pending = this.queues.get(safeId);
    if (pending) await pending.catch(() => {});

    const dir = this.sessionDir(safeId);
    const metaPath = path.join(dir, SESSION_META_FILE);
    const pdfPath = path.join(dir, SESSION_PDF_FILE);

    try {
      const [metaEnc, pdfEnc] = await Promise.all([
        fs.readFile(metaPath),
        fs.readFile(pdfPath),
      ]);
      const metaBuf = this.decodeBytes(metaEnc);
      if (metaBuf.byteLength > MAX_SESSION_JSON_BYTES) {
        return null;
      }
      const pdfBuf = this.decodeBytes(pdfEnc);
      if (pdfBuf.byteLength > MAX_PDF_BYTES) {
        return null;
      }
      const parsed = JSON.parse(metaBuf.toString('utf-8')) as Partial<PersistedSessionFile>;
      if (!isValidSummary(parsed.summary) || !Array.isArray(parsed.stamps)) {
        return null;
      }
      return {
        summary: stripSummaryPath(parsed.summary, safeId),
        pdfBytes: new Uint8Array(pdfBuf.buffer, pdfBuf.byteOffset, pdfBuf.byteLength),
        stamps: unpackStamps(parsed.stamps, parsed.assets),
        zoom: typeof parsed.zoom === 'number' ? parsed.zoom : undefined,
        scrollTop: typeof parsed.scrollTop === 'number' ? parsed.scrollTop : undefined,
      };
    } catch {
      return null;
    }
  }

  async purgeSignatureIds(signatureIds: Iterable<string>): Promise<void> {
    const deletedSet = new Set<string>();
    for (const raw of signatureIds) {
      if (typeof raw === 'string' && raw.length > 0) deletedSet.add(raw);
    }
    if (deletedSet.size === 0) return;

    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(this.rootDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      let safeId: string;
      try {
        safeId = sanitizeSessionId(entry.name);
      } catch {
        continue;
      }
      if (safeId !== entry.name) continue;

      await this.enqueue(safeId, async () => {
        const metaPath = path.join(this.sessionDir(safeId), SESSION_META_FILE);
        let parsed: PersistedSessionFile;
        try {
          const metaRaw = this.decodeBytes(await fs.readFile(metaPath)).toString('utf-8');
          parsed = JSON.parse(metaRaw) as PersistedSessionFile;
        } catch {
          return;
        }
        if (!isValidSummary(parsed.summary) || !Array.isArray(parsed.stamps)) return;

        const unpacked = unpackStamps(parsed.stamps, parsed.assets);
        const filtered = unpacked.filter((s) => !s.signatureId || !deletedSet.has(s.signatureId));
        if (filtered.length === unpacked.length) return;

        const { stamps, assets } = packStamps(filtered);
        const nextPayload: PersistedSessionFile = {
          ...parsed,
          summary: {
            ...stripSummaryPath(parsed.summary, safeId),
            stampCount: countMeaningfulStamps(filtered),
          },
          stamps,
          assets,
        };
        await writeFileAtomic(metaPath, this.serializePayload(nextPayload));
      });
    }
  }

  async deleteSession(sessionId: string): Promise<void> {
    let safeId: string;
    try {
      safeId = sanitizeSessionId(sessionId);
    } catch {
      return;
    }
    await this.enqueue(safeId, async () => {
      await fs.rm(this.sessionDir(safeId), { recursive: true, force: true }).catch(() => {});
    });
  }

  async clearSessions(): Promise<void> {
    await Promise.all(Array.from(this.queues.values()).map((p) => p.catch(() => {})));
    try {
      const entries = await fs.readdir(this.rootDir, { withFileTypes: true });
      await Promise.all(
        entries
          .filter((e) => e.isDirectory())
          .map((e) => fs.rm(path.join(this.rootDir, e.name), { recursive: true, force: true }).catch(() => {}))
      );
    } catch {
      // Directory may not exist yet
    }
  }

  private async pruneSessions(protectedId?: string): Promise<void> {
    const all = await this.listSessions();
    if (all.length <= this.maxSessions) return;

    const overflow = all.length - this.maxSessions;
    const candidates = all
      .filter((s) => s.id !== protectedId)
      .sort((a, b) => {
        // Evict already-exported clean sessions before in-progress drafts
        const aExportedClean = !a.hasUnsavedChanges && Boolean(a.lastExportedAt) ? 0 : 1;
        const bExportedClean = !b.hasUnsavedChanges && Boolean(b.lastExportedAt) ? 0 : 1;
        if (aExportedClean !== bExportedClean) return aExportedClean - bExportedClean;
        // Evict oldest first
        return Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
      });

    const toRemove = candidates.slice(0, overflow);
    await Promise.all(
      toRemove.map((s) => fs.rm(this.sessionDir(s.id), { recursive: true, force: true }).catch(() => {}))
    );
  }
}
