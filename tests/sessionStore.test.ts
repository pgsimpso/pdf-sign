import * as crypto from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionStore, sanitizeSessionId, type StoredStamp } from '../electron/sessionStore';
import { ENCRYPTED_MAGIC, VaultCipher } from '../electron/vaultCrypto';

const FAKE_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const FAKE_SIG_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeSigStamp(id: string, pageIndex = 0, dataUrl = FAKE_SIG_URL): StoredStamp {
  return {
    id,
    pageIndex,
    kind: 'signature',
    rect: { x: 0.1, y: 0.2, width: 0.25, height: 0.06 },
    rotation: 0,
    signatureId: 'sig-1',
    signatureDataUrl: dataUrl,
  };
}

describe('SessionStore', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yellowtab-sessions-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('sanitizes session ids against path traversal', () => {
    expect(sanitizeSessionId('../evil/../../sess_1')).toBe('evilsess_1');
    expect(() => sanitizeSessionId('...///')).toThrow(/Invalid session identifier/);
  });

  it('saves, updates without re-sending PDF bytes, and reloads sessions with deduplicated signature assets', async () => {
    const store = new SessionStore(tmpRoot);

    const summary1 = await store.saveSession({
      id: 'sess-alpha',
      fileName: 'Contract.pdf',
      sourceFilePath: 'C:\\Users\\demo\\Contract.pdf',
      pageCount: 3,
      stamps: [
        makeSigStamp('st-1', 0),
        makeSigStamp('st-2', 1),
        { id: 'st-3', pageIndex: 2, kind: 'text', rect: { x: 0.2, y: 0.3, width: 0.2, height: 0.03 }, text: '   ' },
      ],
      zoom: 1.15,
      scrollTop: 420,
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    } as Parameters<SessionStore['saveSession']>[0] & { sourceFilePath?: string });

    // Empty whitespace-only text stamp should not inflate stampCount
    expect(summary1.stampCount).toBe(2);
    expect(summary1.hasUnsavedChanges).toBe(true);
    expect(summary1.fileName).toBe('Contract.pdf');

    // Verify deduplication on disk (two stamps sharing one signatureDataUrl -> 1 asset entry)
    const rawJson = JSON.parse(
      await fs.readFile(path.join(tmpRoot, 'sess-alpha', 'session.json'), 'utf-8')
    ) as { summary: { sourceFilePath?: string }; assets: Record<string, string>; stamps: Array<{ assetKey?: string; signatureDataUrl?: string }> };
    // Verify sourceFilePath is never persisted or returned
    expect('sourceFilePath' in summary1).toBe(false);
    expect(rawJson.summary.sourceFilePath).toBeUndefined();
    expect(Object.keys(rawJson.assets)).toHaveLength(1);
    expect(rawJson.stamps[0].assetKey).toBe('a0');
    expect(rawJson.stamps[1].assetKey).toBe('a0');
    expect(rawJson.stamps[0].signatureDataUrl).toBeUndefined();

    // Subsequent update without pdfBytes preserves source.pdf & createdAt
    const exportedAt = new Date().toISOString();
    const summary2 = await store.saveSession({
      id: 'sess-alpha',
      fileName: 'Contract.pdf',
      pageCount: 3,
      stamps: [makeSigStamp('st-1', 0)],
      zoom: 1.3,
      scrollTop: 800,
      lastExportedAt: exportedAt,
      hasUnsavedChanges: false,
    });

    expect(summary2.createdAt).toBe(summary1.createdAt);
    expect('sourceFilePath' in summary2).toBe(false);
    expect(summary2.stampCount).toBe(1);
    expect(summary2.lastExportedAt).toBe(exportedAt);
    expect(summary2.hasUnsavedChanges).toBe(false);

    const loaded = await store.loadSession('sess-alpha');
    expect(loaded).not.toBeNull();
    expect(Array.from(loaded!.pdfBytes)).toEqual(Array.from(FAKE_PDF));
    expect(loaded!.stamps).toHaveLength(1);
    expect(loaded!.stamps[0].signatureDataUrl).toBe(FAKE_SIG_URL);
    expect(loaded!.zoom).toBe(1.3);
    expect(loaded!.scrollTop).toBe(800);
  });

  it('supports synchronous atomic flush for beforeunload recovery', async () => {
    const store = new SessionStore(tmpRoot);

    const ok = store.saveSessionSync({
      id: 'sess-sync',
      fileName: 'Lease.pdf',
      pageCount: 2,
      stamps: [makeSigStamp('st-sync', 0)],
      zoom: 1.0,
      scrollTop: 150,
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });
    expect(ok).toBe(true);

    // Update synchronously without resending PDF bytes
    const ok2 = store.saveSessionSync({
      id: 'sess-sync',
      fileName: 'Lease.pdf',
      pageCount: 2,
      stamps: [
        makeSigStamp('st-sync', 0),
        { id: 'st-date', pageIndex: 1, kind: 'date', rect: { x: 0.5, y: 0.5, width: 0.16, height: 0.03 }, text: '12/18/2026' },
      ],
      zoom: 1.0,
      scrollTop: 310,
      hasUnsavedChanges: true,
    });
    expect(ok2).toBe(true);

    const loaded = await store.loadSession('sess-sync');
    expect(loaded?.stamps).toHaveLength(2);
    expect(loaded?.scrollTop).toBe(310);
  });

  it('ignores corrupt or incomplete session folders when listing', async () => {
    const store = new SessionStore(tmpRoot);
    await store.saveSession({
      id: 'sess-valid',
      fileName: 'Good.pdf',
      pageCount: 1,
      stamps: [makeSigStamp('s1')],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });

    // Incomplete folder missing source.pdf
    const missingPdfDir = path.join(tmpRoot, 'sess-missing-pdf');
    await fs.mkdir(missingPdfDir, { recursive: true });
    await fs.writeFile(path.join(missingPdfDir, 'session.json'), JSON.stringify({ summary: { id: 'sess-missing-pdf' } }));

    // Corrupt JSON folder
    const corruptDir = path.join(tmpRoot, 'sess-corrupt');
    await fs.mkdir(corruptDir, { recursive: true });
    await fs.writeFile(path.join(corruptDir, 'source.pdf'), FAKE_PDF);
    await fs.writeFile(path.join(corruptDir, 'session.json'), '{not-valid-json');

    const listed = await store.listSessions();
    expect(listed.map((s) => s.id)).toEqual(['sess-valid']);
  });

  it('prunes beyond maxSessions, evicting clean exported sessions before drafts', async () => {
    const store = new SessionStore(tmpRoot, { maxSessions: 3 });

    // 1. Oldest draft
    await store.saveSession({
      id: 'draft-1',
      fileName: 'Draft1.pdf',
      pageCount: 1,
      stamps: [makeSigStamp('a')],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });
    await new Promise((r) => setTimeout(r, 15));

    // 2. Clean exported session (newer than draft-1, should be evicted first!)
    await store.saveSession({
      id: 'exported-1',
      fileName: 'Exported1.pdf',
      pageCount: 1,
      stamps: [makeSigStamp('b')],
      lastExportedAt: new Date().toISOString(),
      hasUnsavedChanges: false,
      pdfBytes: FAKE_PDF,
    });
    await new Promise((r) => setTimeout(r, 15));

    // 3. Second draft
    await store.saveSession({
      id: 'draft-2',
      fileName: 'Draft2.pdf',
      pageCount: 1,
      stamps: [makeSigStamp('c')],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });
    await new Promise((r) => setTimeout(r, 15));

    // 4. Third draft pushes count to 4 -> exported-1 should be evicted
    await store.saveSession({
      id: 'draft-3',
      fileName: 'Draft3.pdf',
      pageCount: 1,
      stamps: [makeSigStamp('d')],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });

    const ids = (await store.listSessions()).map((s) => s.id);
    expect(ids).toEqual(['draft-3', 'draft-2', 'draft-1']);
  });

  it('deletes individual sessions and clears all sessions', async () => {
    const store = new SessionStore(tmpRoot);
    await store.saveSession({ id: 's1', fileName: 'A.pdf', pageCount: 1, stamps: [makeSigStamp('1')], hasUnsavedChanges: true, pdfBytes: FAKE_PDF });
    await store.saveSession({ id: 's2', fileName: 'B.pdf', pageCount: 1, stamps: [makeSigStamp('2')], hasUnsavedChanges: true, pdfBytes: FAKE_PDF });

    await store.deleteSession('s1');
    expect((await store.listSessions()).map((s) => s.id)).toEqual(['s2']);

    await store.clearSessions();
    expect(await store.listSessions()).toEqual([]);
  });

  it('encrypts source.pdf and session.json at rest and reads legacy plaintext sessions seamlessly', async () => {
    const legacyStore = new SessionStore(tmpRoot);
    await legacyStore.saveSession({
      id: 'sess-legacy',
      fileName: 'Legacy.pdf',
      pageCount: 1,
      stamps: [makeSigStamp('s-legacy')],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });

    const cipher = new VaultCipher(crypto.randomBytes(32));
    const encStore = new SessionStore(tmpRoot, { cipher });

    // Backward-compatible read of legacy plaintext
    const loadedLegacy = await encStore.loadSession('sess-legacy');
    expect(loadedLegacy).not.toBeNull();
    expect(Array.from(loadedLegacy!.pdfBytes)).toEqual(Array.from(FAKE_PDF));
    expect(loadedLegacy!.stamps[0].signatureDataUrl).toBe(FAKE_SIG_URL);

    // Save a new encrypted session
    await encStore.saveSession({
      id: 'sess-enc',
      fileName: 'Secret.pdf',
      pageCount: 2,
      stamps: [makeSigStamp('s-enc')],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });

    const diskPdf = await fs.readFile(path.join(tmpRoot, 'sess-enc', 'source.pdf'));
    const diskMeta = await fs.readFile(path.join(tmpRoot, 'sess-enc', 'session.json'));
    expect(diskPdf.subarray(0, ENCRYPTED_MAGIC.byteLength).equals(ENCRYPTED_MAGIC)).toBe(true);
    expect(diskMeta.subarray(0, ENCRYPTED_MAGIC.byteLength).equals(ENCRYPTED_MAGIC)).toBe(true);
    expect(diskPdf.includes(Buffer.from('%PDF-'))).toBe(false);
    expect(diskMeta.includes(Buffer.from('Secret.pdf'))).toBe(false);

    // Decrypts cleanly through listSessions and loadSession
    const list = await encStore.listSessions();
    expect(list.map((s) => s.id)).toEqual(expect.arrayContaining(['sess-legacy', 'sess-enc']));

    const loadedEnc = await encStore.loadSession('sess-enc');
    expect(loadedEnc).not.toBeNull();
    expect(Array.from(loadedEnc!.pdfBytes)).toEqual(Array.from(FAKE_PDF));
    expect(loadedEnc!.stamps[0].signatureDataUrl).toBe(FAKE_SIG_URL);
  });

  it('drops non-PNG and external URLs from signatureDataUrl on save and load', async () => {
    const store = new SessionStore(tmpRoot);
    await store.saveSession({
      id: 'sess-bad-url',
      fileName: 'Bad.pdf',
      pageCount: 1,
      stamps: [
        makeSigStamp('s-ext', 0, 'https://attacker.example/track.png'),
        makeSigStamp('s-svg', 0, 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
        makeSigStamp('s-ok', 0, FAKE_SIG_URL),
      ],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });

    const loaded = await store.loadSession('sess-bad-url');
    expect(loaded?.stamps.find((s) => s.id === 's-ext')?.signatureDataUrl).toBeUndefined();
    expect(loaded?.stamps.find((s) => s.id === 's-svg')?.signatureDataUrl).toBeUndefined();
    expect(loaded?.stamps.find((s) => s.id === 's-ok')?.signatureDataUrl).toBe(FAKE_SIG_URL);

    // Tampered session.json with prototype key / external asset URL is also stripped on load
    const metaPath = path.join(tmpRoot, 'sess-bad-url', 'session.json');
    const tampered = JSON.parse(await fs.readFile(metaPath, 'utf-8'));
    tampered.assets = { evil: 'https://evil.example/pixel.png' };
    tampered.stamps = [
      { id: 't1', pageIndex: 0, kind: 'signature', rect: { x: 0, y: 0, width: 0.2, height: 0.05 }, assetKey: 'evil' },
      { id: 't2', pageIndex: 0, kind: 'signature', rect: { x: 0, y: 0, width: 0.2, height: 0.05 }, assetKey: 'toString' },
    ];
    await fs.writeFile(metaPath, JSON.stringify(tampered), 'utf-8');

    const loadedTampered = await store.loadSession('sess-bad-url');
    expect(loadedTampered?.stamps[0].signatureDataUrl).toBeUndefined();
    expect(loadedTampered?.stamps[1].signatureDataUrl).toBeUndefined();
  });

  it('purges embedded signature copies from sessions when signature IDs are deleted', async () => {
    const store = new SessionStore(tmpRoot);
    await store.saveSession({
      id: 'sess-purge',
      fileName: 'Purge.pdf',
      pageCount: 1,
      stamps: [
        { ...makeSigStamp('s-del', 0), signatureId: 'sig-delete-me' },
        { ...makeSigStamp('s-keep', 0), signatureId: 'sig-keep-me' },
        { id: 's-date', pageIndex: 0, kind: 'date', rect: { x: 0.5, y: 0.5, width: 0.16, height: 0.03 }, text: '12/18/2026' },
      ],
      hasUnsavedChanges: true,
      pdfBytes: FAKE_PDF,
    });

    await store.purgeSignatureIds(['sig-delete-me']);

    const loaded = await store.loadSession('sess-purge');
    expect(loaded?.stamps.map((s) => s.id)).toEqual(['s-keep', 's-date']);
    expect(loaded?.summary.stampCount).toBe(2);

    // Deleting the remaining signature also drops the PNG from assets on disk
    await store.purgeSignatureIds(['sig-keep-me']);
    const raw = JSON.parse(await fs.readFile(path.join(tmpRoot, 'sess-purge', 'session.json'), 'utf-8'));
    expect(Object.keys(raw.assets)).toHaveLength(0);
    expect(raw.summary.stampCount).toBe(1);
  });
});
