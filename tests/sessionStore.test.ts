import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionStore, sanitizeSessionId, type StoredStamp } from '../electron/sessionStore';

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
    });

    // Empty whitespace-only text stamp should not inflate stampCount
    expect(summary1.stampCount).toBe(2);
    expect(summary1.hasUnsavedChanges).toBe(true);
    expect(summary1.fileName).toBe('Contract.pdf');

    // Verify deduplication on disk (two stamps sharing one signatureDataUrl -> 1 asset entry)
    const rawJson = JSON.parse(
      await fs.readFile(path.join(tmpRoot, 'sess-alpha', 'session.json'), 'utf-8')
    ) as { assets: Record<string, string>; stamps: Array<{ assetKey?: string; signatureDataUrl?: string }> };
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
    expect(summary2.sourceFilePath).toBe('C:\\Users\\demo\\Contract.pdf');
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
});
