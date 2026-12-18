import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildSafeGitHubReleaseUrl,
  decodeAndValidatePngDataUrl,
  hasConfiguredWindowsPublisher,
  isAllowedDevServerUrl,
  isAllowedExternalReleaseUrl,
  isAllowedRendererRequestUrl,
  isSafeLocalPdfPath,
  isTrustedAppUrl,
  isValidPngDataUrl,
  resolvePathInsideDir,
  sanitizeSavedFileName,
  sanitizeSignatureId,
  validateCustomUpdateUrl,
  type AppUrlPolicy,
} from '../electron/security';
import {
  ENCRYPTED_MAGIC,
  VaultCipher,
  initVaultCipher,
  type SafeStorageLike,
} from '../electron/vaultCrypto';

const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createMockSafeStorage(available = true): SafeStorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => {
      const id = crypto.randomBytes(8).toString('hex');
      const wrapped = Buffer.from(`MOCK:${id}:${plainText}`, 'utf-8');
      store.set(id, plainText);
      return wrapped;
    },
    decryptString: (encrypted: Buffer) => {
      const text = encrypted.toString('utf-8');
      if (!text.startsWith('MOCK:')) {
        throw new Error('Failed to decrypt mock payload');
      }
      const [, , ...rest] = text.split(':');
      return rest.join(':');
    },
  };
}

describe('electron/security helpers', () => {
  const distDir = path.join(os.tmpdir(), 'yellowtab dist app', 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const distIndexUrl = pathToFileURL(distIndexPath).href;
  const distAssetUrl = pathToFileURL(path.join(distDir, 'assets', 'app.js')).href;

  const prodPolicy: AppUrlPolicy = { isPackaged: true, distIndexPath };
  const devPolicy: AppUrlPolicy = { isPackaged: false, distIndexPath, devServerUrl: 'http://localhost:5173' };

  it('validates dev server URLs strictly', () => {
    expect(isAllowedDevServerUrl('http://localhost:5173')).toBe(true);
    expect(isAllowedDevServerUrl('http://127.0.0.1:4173/')).toBe(true);
    expect(isAllowedDevServerUrl('http://[::1]:5173')).toBe(true);
    expect(isAllowedDevServerUrl('https://localhost:5173')).toBe(false);
    expect(isAllowedDevServerUrl('http://evil.example:5173')).toBe(false);
    expect(isAllowedDevServerUrl('http://user:pass@localhost:5173')).toBe(false);
    expect(isAllowedDevServerUrl('not-a-url')).toBe(false);
  });

  it('checks trusted app frame URLs including spaces, query/hash, and dev vs prod mode', () => {
    expect(isTrustedAppUrl(distIndexUrl, prodPolicy)).toBe(true);
    expect(isTrustedAppUrl(`${distIndexUrl}?v=1#top`, prodPolicy)).toBe(true);
    expect(isTrustedAppUrl('http://localhost:5173/', prodPolicy)).toBe(false);
    expect(isTrustedAppUrl('https://example.com', prodPolicy)).toBe(false);
    expect(isTrustedAppUrl(distAssetUrl, prodPolicy)).toBe(false);

    expect(isTrustedAppUrl('http://localhost:5173/index.html', devPolicy)).toBe(true);
    expect(isTrustedAppUrl('http://evil.example/index.html', devPolicy)).toBe(false);
  });

  it('restricts renderer request URLs to app bundle, blob/data, and dev server when unpackaged', () => {
    expect(isAllowedRendererRequestUrl(distIndexUrl, prodPolicy)).toBe(true);
    expect(isAllowedRendererRequestUrl(distAssetUrl, prodPolicy)).toBe(true);
    expect(isAllowedRendererRequestUrl('blob:null/abc-123', prodPolicy)).toBe(true);
    expect(isAllowedRendererRequestUrl('data:image/png;base64,AAAA', prodPolicy)).toBe(true);
    expect(isAllowedRendererRequestUrl('devtools://devtools/bundled/inspector.html', prodPolicy)).toBe(false);
    expect(isAllowedRendererRequestUrl('devtools://devtools/bundled/inspector.html', devPolicy)).toBe(true);

    const outsideFileUrl = pathToFileURL(path.join(os.tmpdir(), 'secret.txt')).href;
    expect(isAllowedRendererRequestUrl(outsideFileUrl, prodPolicy)).toBe(false);
    expect(isAllowedRendererRequestUrl('https://evil.example/exfil', prodPolicy)).toBe(false);
    expect(isAllowedRendererRequestUrl('http://localhost:5173/api', prodPolicy)).toBe(false);
    expect(isAllowedRendererRequestUrl('ws://localhost:5173/', prodPolicy)).toBe(false);

    expect(isAllowedRendererRequestUrl('http://localhost:5173/src/main.tsx', devPolicy)).toBe(true);
    expect(isAllowedRendererRequestUrl('ws://localhost:5173/', devPolicy)).toBe(true);
    expect(isAllowedRendererRequestUrl('https://evil.example/', devPolicy)).toBe(false);
  });

  it('sanitizes saved PDF filenames and validates safe local PDF paths', () => {
    expect(sanitizeSavedFileName('../../evil/dir/My Contract.pdf')).toBe('My Contract.pdf');
    expect(sanitizeSavedFileName('C:\\Windows\\System32\\cmd.exe')).toBe('cmd.exe.pdf');
    expect(sanitizeSavedFileName('   ...  ')).toBe('signed.pdf');
    expect(sanitizeSavedFileName('bad\x00name<>.pdf')).toBe('badname.pdf');
    expect(sanitizeSavedFileName(`${'a'.repeat(240)}.pdf`).length).toBeLessThanOrEqual(180);

    const absPdf = path.resolve(os.tmpdir(), 'contract.pdf');
    expect(isSafeLocalPdfPath(absPdf)).toBe(true);
    expect(isSafeLocalPdfPath('\\\\evil-server\\share\\contract.pdf')).toBe(false);
    expect(isSafeLocalPdfPath('//evil-server/share/contract.pdf')).toBe(false);
    expect(isSafeLocalPdfPath(path.resolve(os.tmpdir(), 'malware.exe'))).toBe(false);
    expect(isSafeLocalPdfPath('relative/file.pdf')).toBe(false);
    expect(isSafeLocalPdfPath(`${absPdf}\0.txt`)).toBe(false);
  });

  it('prevents directory traversal in resolvePathInsideDir and sanitizes signature IDs', () => {
    const base = path.resolve(os.tmpdir(), 'vault-sigs');
    expect(resolvePathInsideDir(base, 'sig-1.png')).toBe(path.join(base, 'sig-1.png'));
    expect(resolvePathInsideDir(base, '../store.json')).toBeNull();
    expect(resolvePathInsideDir(base, 'sub/sig.png')).toBeNull();
    expect(resolvePathInsideDir(base, 'sub\\sig.png')).toBeNull();
    expect(resolvePathInsideDir(base, '..')).toBeNull();
    expect(resolvePathInsideDir(base, '.')).toBeNull();
    expect(resolvePathInsideDir(base, 'a\0b.png')).toBeNull();

    expect(sanitizeSignatureId('sig-123_abc')).toBe('sig-123_abc');
    expect(sanitizeSignatureId('../sig-1')).toBe('sig-1');
    expect(() => sanitizeSignatureId('...///')).toThrow(/Invalid signature identifier/);
    expect(() => sanitizeSignatureId(123)).toThrow(/Invalid signature identifier/);
  });

  it('validates PNG data URLs strictly including magic bytes and size limit', () => {
    const decoded = decodeAndValidatePngDataUrl(VALID_PNG_DATA_URL);
    expect(decoded.byteLength).toBeGreaterThan(8);
    expect(isValidPngDataUrl(VALID_PNG_DATA_URL)).toBe(true);

    expect(isValidPngDataUrl('https://evil.example/a.png')).toBe(false);
    expect(isValidPngDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe(false);
    expect(isValidPngDataUrl('data:image/png;base64,SGVsbG8gV29ybGQ=')).toBe(false); // bad magic
    expect(() => decodeAndValidatePngDataUrl(VALID_PNG_DATA_URL, 10)).toThrow(/maximum allowed size/);
  });

  it('builds and validates GitHub Release URLs and custom update URL overrides', () => {
    const base = 'https://github.com/pgsimpso/pdf-sign/releases';
    expect(buildSafeGitHubReleaseUrl(base, '1.2.3')).toBe(`${base}/tag/v1.2.3`);
    expect(buildSafeGitHubReleaseUrl(base, 'v1.2.3-beta.4')).toBe(`${base}/tag/v1.2.3-beta.4`);
    expect(buildSafeGitHubReleaseUrl(base, '../../other/repo')).toBeNull();
    expect(buildSafeGitHubReleaseUrl(base, '1.2.3/../../evil')).toBeNull();
    expect(buildSafeGitHubReleaseUrl(base, '1.2.3..4')).toBeNull();

    expect(isAllowedExternalReleaseUrl(`${base}/latest`, base)).toBe(true);
    expect(isAllowedExternalReleaseUrl(`${base}/tag/v1.2.3`, base)).toBe(true);
    expect(isAllowedExternalReleaseUrl('https://github.com/other/repo/releases', base)).toBe(false);
    expect(isAllowedExternalReleaseUrl('http://github.com/pgsimpso/pdf-sign/releases', base)).toBe(false);
    expect(isAllowedExternalReleaseUrl('https://user:pass@github.com/pgsimpso/pdf-sign/releases', base)).toBe(false);

    expect(validateCustomUpdateUrl('https://updates.example.com/feed/', true)).toBeNull();
    expect(validateCustomUpdateUrl('http://updates.example.com/feed/', false)).toBeNull();
    expect(validateCustomUpdateUrl('https://updates.example.com/feed/', false)).toBe('https://updates.example.com/feed/');
    expect(validateCustomUpdateUrl('http://localhost:8080/updates/', false)).toBe('http://localhost:8080/updates/');
    expect(validateCustomUpdateUrl('https://user:pass@updates.example.com/', false)).toBeNull();
  });

  it('detects whether Windows publisherName is configured in app-update.yml', () => {
    expect(hasConfiguredWindowsPublisher('owner: pgsimpso\nrepo: pdf-sign\nprovider: github\n')).toBe(false);
    expect(hasConfiguredWindowsPublisher('publisherName: null\n')).toBe(false);
    expect(hasConfiguredWindowsPublisher('publisherName: []\n')).toBe(false);
    expect(hasConfiguredWindowsPublisher('# publisherName: Fake\n')).toBe(false);
    expect(hasConfiguredWindowsPublisher('publisherName: CN=Yellowtab Inc\n')).toBe(true);
    expect(hasConfiguredWindowsPublisher('publisherName:\n  - CN=Yellowtab Inc\n')).toBe(true);
    expect(hasConfiguredWindowsPublisher('publisherName:\n  - ""\nowner: pgsimpso\n')).toBe(false);
  });
});

describe('electron/vaultCrypto', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yellowtab-vault-crypto-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('round-trips encryption, detects tampering, and passes through legacy plaintext', () => {
    const cipher = new VaultCipher(crypto.randomBytes(32));
    const secret = Buffer.from('Top secret contract PDF bytes');
    const encrypted = cipher.encrypt(secret);

    expect(encrypted.subarray(0, ENCRYPTED_MAGIC.byteLength).equals(ENCRYPTED_MAGIC)).toBe(true);
    expect(encrypted.includes(secret)).toBe(false);
    expect(cipher.decrypt(encrypted).equals(secret)).toBe(true);

    // Flip a byte in ciphertext -> auth tag verification must fail
    const tampered = Buffer.from(encrypted);
    tampered[tampered.byteLength - 1] ^= 0xff;
    expect(() => cipher.decrypt(tampered)).toThrow();

    // Legacy plaintext passes through unmodified
    expect(cipher.decrypt(secret).equals(secret)).toBe(true);

    // Text helper
    expect(cipher.decryptText(cipher.encryptText('hello vault'))).toBe('hello vault');
  });

  it('initializes, persists, and reuses vault.key via safeStorage without overwriting corrupt keys', async () => {
    const storage = createMockSafeStorage(true);
    const cipher1 = await initVaultCipher(tmpDir, storage);
    expect(cipher1).not.toBeNull();

    const encrypted = cipher1!.encryptText('persisted secret');
    const cipher2 = await initVaultCipher(tmpDir, storage);
    expect(cipher2!.decryptText(encrypted)).toBe('persisted secret');

    // Corrupt vault.key -> must throw instead of silently regenerating and losing data
    const keyPath = path.join(tmpDir, 'vault.key');
    const corrupt = Buffer.from('CORRUPTED-KEY-BYTES');
    await fs.writeFile(keyPath, corrupt);
    await expect(initVaultCipher(tmpDir, storage)).rejects.toThrow();
    expect((await fs.readFile(keyPath)).equals(corrupt)).toBe(true);
  });

  it('returns null when OS safeStorage encryption is unavailable', async () => {
    const unavailable = createMockSafeStorage(false);
    const cipher = await initVaultCipher(tmpDir, unavailable);
    expect(cipher).toBeNull();
  });
});
