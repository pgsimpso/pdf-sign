import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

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
    if (!stamp.signatureDataUrl) {
      return { ...stamp, rect: { ...stamp.rect } };
    }
    let key = urlToKey.get(stamp.signatureDataUrl);
    if (!key) {
      key = `a${nextIdx++}`;
      urlToKey.set(stamp.signatureDataUrl, key);
      assets[key] = stamp.signatureDataUrl;
    }
    const { signatureDataUrl: _omitted, ...rest } = stamp;
    return { ...rest, rect: { ...stamp.rect }, assetKey: key };
  });

  return { stamps: packed, assets };
}

function unpackStamps(stamps: PersistedStamp[], assets: Record<string, string> | undefined): StoredStamp[] {
  return stamps.map((stamp) => {
    const { assetKey, ...rest } = stamp;
    const dataUrl = assetKey && assets?.[assetKey] ? assets[assetKey] : stamp.signatureDataUrl;
    return dataUrl
      ? { ...rest, rect: { ...stamp.rect }, signatureDataUrl: dataUrl }
      : { ...rest, rect: { ...stamp.rect } };
  });
}

function countMeaningfulStamps(stamps: StoredStamp[]): number {
  return stamps.filter((s) => s.kind !== 'text' || Boolean(s.text?.trim())).length;
}

function buildTempPath(targetPath: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${targetPath}.${process.pid}.${Date.now()}.${rand}.tmp`;
}

async function renameWithRetry(src: string, dest: string): Promise<void> {
  const delays = [15, 45, 100];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt < delays.length && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function writeFileAtomic(targetPath: string, data: string | Buffer): Promise<void> {
  const tmpPath = buildTempPath(targetPath);
  try {
    await fs.writeFile(tmpPath, data);
    await renameWithRetry(tmpPath, targetPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function writeFileAtomicSync(targetPath: string, data: string | Buffer): void {
  const tmpPath = buildTempPath(targetPath);
  try {
    fsSync.writeFileSync(tmpPath, data);
    fsSync.renameSync(tmpPath, targetPath);
  } catch (err) {
    try { fsSync.unlinkSync(tmpPath); } catch {}
    throw err;
  }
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

export class SessionStore {
  private readonly rootDir: string;
  private readonly maxSessions: number;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(rootDir: string, options?: { maxSessions?: number }) {
    this.rootDir = rootDir;
    this.maxSessions = options?.maxSessions ?? DEFAULT_MAX_SESSIONS;
  }

  private sessionDir(safeId: string): string {
    return path.join(this.rootDir, safeId);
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
      sourceFilePath: request.sourceFilePath ?? existing?.summary.sourceFilePath,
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
      await fs.mkdir(dir, { recursive: true });

      const pdfPath = path.join(dir, SESSION_PDF_FILE);
      const metaPath = path.join(dir, SESSION_META_FILE);

      if (request.pdfBytes !== undefined) {
        const buf = toBuffer(request.pdfBytes);
        if (buf.byteLength > MAX_PDF_BYTES) {
          throw new Error('PDF exceeds maximum auto-save size limit.');
        }
        await writeFileAtomic(pdfPath, buf);
      } else {
        try {
          await fs.access(pdfPath);
        } catch {
          throw new Error('Cannot update session without source PDF bytes.');
        }
      }

      let existing: PersistedSessionFile | null = null;
      try {
        existing = JSON.parse(await fs.readFile(metaPath, 'utf-8')) as PersistedSessionFile;
      } catch {
        existing = null;
      }

      const payload = this.buildPersistedPayload(safeId, request, existing);
      await writeFileAtomic(metaPath, JSON.stringify(payload));
      await this.pruneSessions(safeId);
      return payload.summary;
    });
  }

  saveSessionSync(request: SessionSaveRequest): boolean {
    try {
      const safeId = sanitizeSessionId(request.id);
      const dir = this.sessionDir(safeId);
      fsSync.mkdirSync(dir, { recursive: true });

      const pdfPath = path.join(dir, SESSION_PDF_FILE);
      const metaPath = path.join(dir, SESSION_META_FILE);

      if (request.pdfBytes !== undefined) {
        const buf = toBuffer(request.pdfBytes);
        if (buf.byteLength > MAX_PDF_BYTES) return false;
        writeFileAtomicSync(pdfPath, buf);
      } else if (!fsSync.existsSync(pdfPath)) {
        return false;
      }

      let existing: PersistedSessionFile | null = null;
      try {
        existing = JSON.parse(fsSync.readFileSync(metaPath, 'utf-8')) as PersistedSessionFile;
      } catch {
        existing = null;
      }

      const payload = this.buildPersistedPayload(safeId, request, existing);
      writeFileAtomicSync(metaPath, JSON.stringify(payload));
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
          const parsed = JSON.parse(await fs.readFile(metaPath, 'utf-8')) as Partial<PersistedSessionFile>;
          if (isValidSummary(parsed.summary)) {
            summaries.push({ ...parsed.summary, id: entry.name });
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
      const [metaRaw, pdfBuf] = await Promise.all([
        fs.readFile(metaPath, 'utf-8'),
        fs.readFile(pdfPath),
      ]);
      const parsed = JSON.parse(metaRaw) as Partial<PersistedSessionFile>;
      if (!isValidSummary(parsed.summary) || !Array.isArray(parsed.stamps)) {
        return null;
      }
      return {
        summary: { ...parsed.summary, id: safeId },
        pdfBytes: new Uint8Array(pdfBuf.buffer, pdfBuf.byteOffset, pdfBuf.byteLength),
        stamps: unpackStamps(parsed.stamps, parsed.assets),
        zoom: typeof parsed.zoom === 'number' ? parsed.zoom : undefined,
        scrollTop: typeof parsed.scrollTop === 'number' ? parsed.scrollTop : undefined,
      };
    } catch {
      return null;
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
