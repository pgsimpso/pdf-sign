import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_OPEN_PDF_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_SIGNATURE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_SIGNATURES_COUNT = 50;
export const MAX_SESSION_JSON_BYTES = 20 * 1024 * 1024; // 20 MB

export const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'";

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const PNG_DATA_URL_RE = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/;
const SEMVER_TAG_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface AppUrlPolicy {
  isPackaged: boolean;
  distIndexPath: string;
  devServerUrl?: string;
}

function normalizeForCompare(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function safeFileUrlToPath(parsed: URL): string | null {
  try {
    const clean = new URL(parsed.href);
    clean.search = '';
    clean.hash = '';
    return fileURLToPath(clean);
  } catch {
    return null;
  }
}

export function isAllowedDevServerUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'http:' &&
    LOCAL_DEV_HOSTS.has(parsed.hostname) &&
    !parsed.username &&
    !parsed.password
  );
}

export function isTrustedAppUrl(rawUrl: unknown, policy: AppUrlPolicy): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol === 'file:') {
    const filePath = safeFileUrlToPath(parsed);
    if (!filePath) return false;
    return normalizeForCompare(filePath) === normalizeForCompare(policy.distIndexPath);
  }

  if (!policy.isPackaged && policy.devServerUrl && isAllowedDevServerUrl(policy.devServerUrl)) {
    try {
      const devUrl = new URL(policy.devServerUrl);
      return parsed.origin === devUrl.origin;
    } catch {
      return false;
    }
  }

  return false;
}

export function isAllowedRendererRequestUrl(rawUrl: unknown, policy: AppUrlPolicy): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol === 'blob:' || parsed.protocol === 'data:') {
    return true;
  }

  if (parsed.protocol === 'devtools:') {
    return !policy.isPackaged;
  }

  if (parsed.protocol === 'file:') {
    const filePath = safeFileUrlToPath(parsed);
    if (!filePath) return false;
    const baseDir = path.dirname(path.resolve(policy.distIndexPath));
    const resolvedTarget = path.resolve(filePath);
    const cmpBase = process.platform === 'win32' ? baseDir.toLowerCase() : baseDir;
    const cmpTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
    const rel = path.relative(cmpBase, cmpTarget);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  if (!policy.isPackaged && policy.devServerUrl && isAllowedDevServerUrl(policy.devServerUrl)) {
    try {
      const devUrl = new URL(policy.devServerUrl);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'ws:') && parsed.host === devUrl.host) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

export function sanitizeSavedFileName(rawName: unknown): string {
  if (typeof rawName !== 'string') return 'signed.pdf';
  const normalized = rawName.replace(/\\/g, '/');
  const base = path.posix.basename(normalized);
  let cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/^[.\s]+|[.\s]+$/g, '');

  if (!cleaned) return 'signed.pdf';

  if (cleaned.length > 180) {
    const hasPdfExt = /\.pdf$/i.test(cleaned);
    cleaned = hasPdfExt ? `${cleaned.slice(0, 176)}.pdf` : cleaned.slice(0, 176);
  }

  if (!/\.pdf$/i.test(cleaned)) {
    cleaned = `${cleaned.slice(0, 176)}.pdf`;
  }

  cleaned = cleaned.replace(/^[.\s]+/, '');
  return cleaned && cleaned.toLowerCase() !== '.pdf' ? cleaned : 'signed.pdf';
}

export function isSafeLocalPdfPath(filePath: unknown): filePath is string {
  if (typeof filePath !== 'string' || !filePath) return false;
  if (filePath.includes('\0')) return false;
  if (filePath.startsWith('\\\\') || filePath.startsWith('//')) return false;
  if (!path.isAbsolute(filePath)) return false;
  return /\.pdf$/i.test(filePath);
}

export function resolvePathInsideDir(baseDir: string, fileName: unknown): string | null {
  if (typeof fileName !== 'string' || !fileName) return null;
  if (fileName === '.' || fileName === '..') return null;
  if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('\0')) return null;

  const base = path.resolve(baseDir);
  const target = path.resolve(base, fileName);
  const cmpBase = process.platform === 'win32' ? base.toLowerCase() : base;
  const cmpTarget = process.platform === 'win32' ? target.toLowerCase() : target;
  const rel = path.relative(cmpBase, cmpTarget);

  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return target;
}

export function sanitizeSignatureId(rawId: unknown): string {
  if (typeof rawId !== 'string') {
    throw new Error('Invalid signature identifier.');
  }
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Invalid signature identifier.');
  }
  return cleaned.slice(0, 120);
}

export function isPngBuffer(buf: Buffer): boolean {
  return buf.byteLength >= PNG_MAGIC.byteLength && buf.subarray(0, PNG_MAGIC.byteLength).equals(PNG_MAGIC);
}

export function decodeAndValidatePngDataUrl(dataUrl: unknown, maxBytes = MAX_SIGNATURE_BYTES): Buffer {
  if (typeof dataUrl !== 'string') {
    throw new Error('Signature image must be a base64 PNG data URL.');
  }
  const match = PNG_DATA_URL_RE.exec(dataUrl);
  if (!match) {
    throw new Error('Signature image must be a valid PNG data URL.');
  }
  const buf = Buffer.from(match[1], 'base64');
  if (buf.byteLength < PNG_MAGIC.byteLength) {
    throw new Error('Signature PNG data is empty or truncated.');
  }
  if (buf.byteLength > maxBytes) {
    throw new Error('Signature PNG exceeds maximum allowed size.');
  }
  if (!isPngBuffer(buf)) {
    throw new Error('Signature image data is not a valid PNG file.');
  }
  return buf;
}

export function isValidPngDataUrl(dataUrl: unknown, maxBytes = MAX_SIGNATURE_BYTES): boolean {
  try {
    decodeAndValidatePngDataUrl(dataUrl, maxBytes);
    return true;
  } catch {
    return false;
  }
}

export function isAllowedExternalReleaseUrl(url: unknown, releaseBaseUrl: string): boolean {
  if (typeof url !== 'string' || !url) return false;
  let parsed: URL;
  let base: URL;
  try {
    parsed = new URL(url);
    base = new URL(releaseBaseUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' || base.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.origin !== base.origin) return false;

  const basePath = base.pathname.replace(/\/+$/, '');
  return parsed.pathname === basePath || parsed.pathname.startsWith(`${basePath}/`);
}

export function buildSafeGitHubReleaseUrl(releaseBaseUrl: string, version: unknown): string | null {
  if (typeof version !== 'string') return null;
  const trimmed = version.trim();
  if (trimmed.includes('..')) return null;
  const match = SEMVER_TAG_RE.exec(trimmed);
  if (!match) return null;

  const candidate = `${releaseBaseUrl.replace(/\/+$/, '')}/tag/v${match[1]}`;
  return isAllowedExternalReleaseUrl(candidate, releaseBaseUrl) ? candidate : null;
}

export function validateCustomUpdateUrl(rawUrl: unknown, isPackaged: boolean): string | null {
  if (isPackaged || typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === 'https:') return parsed.href;
  if (parsed.protocol === 'http:' && LOCAL_DEV_HOSTS.has(parsed.hostname)) return parsed.href;
  return null;
}

export function hasConfiguredWindowsPublisher(appUpdateYmlContent: string): boolean {
  if (typeof appUpdateYmlContent !== 'string' || !appUpdateYmlContent.trim()) return false;
  const lines = appUpdateYmlContent.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const match = /^publisherName\s*:\s*(.*)$/.exec(rawLine);
    if (!match) continue;

    const inlineValue = match[1].replace(/\s+#.*$/, '').trim();
    if (inlineValue) {
      const lowered = inlineValue.toLowerCase();
      if (lowered === 'null' || lowered === '~' || lowered === "''" || lowered === '""' || lowered === '[]') {
        return false;
      }
      return true;
    }

    // Check YAML sequence entries immediately following `publisherName:`
    for (let j = i + 1; j < lines.length; j++) {
      const nextRaw = lines[j];
      const nextTrimmed = nextRaw.trim();
      if (!nextTrimmed || nextTrimmed.startsWith('#')) continue;
      if (/^\s*-\s+/.test(nextRaw)) {
        const item = nextTrimmed.slice(1).replace(/\s+#.*$/, '').trim();
        if (item && item !== '""' && item !== "''" && item.toLowerCase() !== 'null' && item !== '~') {
          return true;
        }
        continue;
      }
      break;
    }
    return false;
  }
  return false;
}
