import { describe, it, expect } from 'vitest';
import * as zlib from 'node:zlib';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFArray, degrees } from 'pdf-lib';
import { generateSampleContractPdf } from './helpers/samplePdfGenerator';
import { buildFlattenedPdfFromPageImages, exportSignedPdf, inspectPdfSecurity } from '../src/lib/pdfExporter';
import type { PlacedStamp } from '../src/types';

function decodePageContentStream(doc: PDFDocument, pageIndex: number): string {
  const page = doc.getPage(pageIndex);
  const contents = page.node.get(PDFName.of('Contents'));
  const streams: PDFRawStream[] = [];
  const collect = (ref: unknown) => {
    const obj = doc.context.lookup(ref as never);
    if (obj instanceof PDFRawStream) streams.push(obj);
    else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) collect(obj.get(i));
    }
  };
  collect(contents);
  return streams
    .map((s) => {
      try { return zlib.inflateSync(Buffer.from(s.contents)).toString('latin1'); }
      catch { return Buffer.from(s.contents).toString('latin1'); }
    })
    .join('\n');
}

// Minimal valid 2x2 transparent PNG with a dark blue pixel (base64)
const TINY_TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNkYGBg+M/AwMAAABYCAf+k7u4hAAAAAElFTkSuQmCC';

describe('exportSignedPdf', () => {
  it('embeds transparent PNG signatures and editable dates losslessly into a multi-page PDF', async () => {
    const originalBytes = await generateSampleContractPdf();

    const stamps: PlacedStamp[] = [
      {
        id: 'sig-1',
        pageIndex: 0,
        kind: 'signature',
        rect: { x: 0.15, y: 0.69, width: 0.38, height: 0.05 },
        signatureDataUrl: TINY_TRANSPARENT_PNG,
      },
      {
        id: 'date-1',
        pageIndex: 0,
        kind: 'date',
        rect: { x: 0.63, y: 0.7, width: 0.24, height: 0.035 },
        text: '12/17/2026',
        fontSizeRatio: 0.0145,
      },
      {
        id: 'sig-2',
        pageIndex: 1,
        kind: 'signature',
        rect: { x: 0.09, y: 0.45, width: 0.35, height: 0.05 },
        signatureDataUrl: TINY_TRANSPARENT_PNG,
      },
      {
        id: 'date-2',
        pageIndex: 1,
        kind: 'date',
        rect: { x: 0.09, y: 0.55, width: 0.22, height: 0.035 },
        text: 'Dec 17, 2026',
        fontSizeRatio: 0.0145,
      },
    ];

    const signedBytes = await exportSignedPdf(originalBytes, stamps);
    expect(signedBytes.byteLength).toBeGreaterThan(originalBytes.byteLength);

    // Verify output is a clean, loadable PDF preserving both pages
    const reloaded = await PDFDocument.load(signedBytes);
    expect(reloaded.getPageCount()).toBe(2);
    const p1 = reloaded.getPage(0);
    expect(p1.getWidth()).toBe(612);
    expect(p1.getHeight()).toBe(792);
  });

  it('handles 90-degree rotated PDF pages cleanly without error', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    page.setRotation(degrees(90));
    const originalBytes = await doc.save();

    const signedBytes = await exportSignedPdf(originalBytes, [
      {
        id: 'rot-sig',
        pageIndex: 0,
        kind: 'signature',
        rect: { x: 0.2, y: 0.7, width: 0.25, height: 0.06 },
        signatureDataUrl: TINY_TRANSPARENT_PNG,
      },
      {
        id: 'rot-date',
        pageIndex: 0,
        kind: 'date',
        rect: { x: 0.55, y: 0.71, width: 0.18, height: 0.04 },
        text: '2026-12-17',
      },
    ]);

    const reloaded = await PDFDocument.load(signedBytes);
    expect(reloaded.getPageCount()).toBe(1);
    expect(reloaded.getPage(0).getRotation().angle).toBe(90);
  });

  it('applies exact rotation matrices around stamp centers for rotated signatures and dates on 0° and 90° pages', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const p2 = doc.addPage([612, 792]);
    p2.setRotation(degrees(90));
    const originalBytes = await doc.save();

    const signedBytes = await exportSignedPdf(originalBytes, [
      {
        id: 'rot-sig-p0',
        pageIndex: 0,
        kind: 'signature',
        rect: { x: 0.2, y: 0.65, width: 0.3, height: 0.06 },
        rotation: 12.5,
        signatureDataUrl: TINY_TRANSPARENT_PNG,
      },
      {
        id: 'rot-date-p0',
        pageIndex: 0,
        kind: 'date',
        rect: { x: 0.6, y: 0.68, width: 0.2, height: 0.04 },
        rotation: -8,
        text: '12/17/2026',
      },
      {
        id: 'rot-sig-p1',
        pageIndex: 1,
        kind: 'signature',
        rect: { x: 0.2, y: 0.65, width: 0.3, height: 0.06 },
        rotation: 10,
        signatureDataUrl: TINY_TRANSPARENT_PNG,
      },
    ]);

    const reloaded = await PDFDocument.load(signedBytes);
    const s0 = decodePageContentStream(reloaded, 0);
    // Page 0: +12.5° CW on screen => -12.5° CCW in PDF => cos(-12.5°)≈0.9763, sin(-12.5°)≈-0.2164
    expect(s0).toMatch(/0\.976\d*\s+-0\.216\d*\s+0\.216\d*\s+0\.976\d*\s+0\s+0\s+cm/);
    // Page 0 text: -8° CW on screen => +8° CCW in PDF => cos(8°)≈0.9903, sin(8°)≈0.1392
    expect(s0).toMatch(/0\.990\d*\s+0\.139\d*\s+-0\.139\d*\s+0\.990\d*.*Tm/);

    const s1 = decodePageContentStream(reloaded, 1);
    // Page 1 (page rotation 90° + stamp rotation 10° CW) => 80° CCW in raw PDF => cos(80°)≈0.1736, sin(80°)≈0.9848
    expect(s1).toMatch(/0\.173\d*\s+0\.984\d*\s+-0\.984\d*\s+0\.173\d*\s+0\s+0\s+cm/);
  });

  it('rejects non-PNG signatureDataUrl values', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const originalBytes = await doc.save();

    await expect(
      exportSignedPdf(originalBytes, [
        {
          id: 'bad-ext',
          pageIndex: 0,
          kind: 'signature',
          rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.05 },
          signatureDataUrl: 'https://evil.example/sig.png',
        },
      ])
    ).rejects.toThrow(/Invalid signature image format/);

    await expect(
      exportSignedPdf(originalBytes, [
        {
          id: 'bad-svg',
          pageIndex: 0,
          kind: 'signature',
          rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.05 },
          signatureDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        },
      ])
    ).rejects.toThrow(/Invalid signature image format/);
  });

  it('preserves existing Producer metadata instead of overwriting it', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.setProducer('Original-Producer-XYZ');
    const originalBytes = await doc.save();

    const signedBytes = await exportSignedPdf(originalBytes, [
      {
        id: 'meta-date',
        pageIndex: 0,
        kind: 'date',
        rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.04 },
        text: '12/18/2026',
      },
    ]);

    const reloaded = await PDFDocument.load(signedBytes, { updateMetadata: false });
    expect(reloaded.getProducer()).toBe('Original-Producer-XYZ');
  });

  it('exports large text sizes (32pt and 48pt) and styled standard fonts faithfully', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const originalBytes = await doc.save();

    const signedBytes = await exportSignedPdf(originalBytes, [
      {
        id: 'txt-32',
        pageIndex: 0,
        kind: 'text',
        rect: { x: 0.05, y: 0.1, width: 0.8, height: 0.08 },
        text: 'HEADER',
        fontSizeRatio: 32 / 792,
        fontFamily: 'serif',
        fontBold: true,
        fontItalic: true,
        fontColor: '#b91c1c',
      },
      {
        id: 'txt-48',
        pageIndex: 0,
        kind: 'text',
        rect: { x: 0.05, y: 0.3, width: 0.85, height: 0.12 },
        text: 'BIG',
        fontSizeRatio: 48 / 792,
        fontFamily: 'mono',
        fontBold: true,
        fontColor: '#111827',
      },
    ]);

    const reloaded = await PDFDocument.load(signedBytes);
    const stream = decodePageContentStream(reloaded, 0);
    // Verify 32pt and 48pt font sizes appear in the Tf operators (no 32pt hard cap)
    expect(stream).toMatch(/\b32(?:\.0+)?\s+Tf\b/);
    expect(stream).toMatch(/\b48(?:\.0+)?\s+Tf\b/);
  });
});

describe('inspectPdfSecurity', () => {
  it('detects normal PDFs, digitally signed PDFs, and encrypted PDFs', async () => {
    const normalBytes = await generateSampleContractPdf();
    expect(await inspectPdfSecurity(normalBytes)).toEqual({
      isEncrypted: false,
      hasDigitalSignatures: false,
    });

    // PDF with a /Sig dictionary containing /ByteRange
    const sigDoc = await PDFDocument.create();
    sigDoc.addPage([612, 792]);
    const byteRange = PDFArray.withContext(sigDoc.context);
    byteRange.push(PDFNumber.of(0));
    byteRange.push(PDFNumber.of(100));
    const sigDict = sigDoc.context.obj({
      Type: PDFName.of('Sig'),
      ByteRange: byteRange,
    });
    sigDoc.context.register(sigDict);
    const sigBytes = await sigDoc.save();
    expect(await inspectPdfSecurity(sigBytes)).toEqual({
      isEncrypted: false,
      hasDigitalSignatures: true,
    });

    // PDF with /Encrypt dictionary referenced from trailer
    const encDoc = await PDFDocument.create();
    encDoc.addPage([612, 792]);
    const encDict = encDoc.context.obj({ Filter: PDFName.of('Standard') });
    const encRef = encDoc.context.register(encDict);
    encDoc.context.trailerInfo.Encrypt = encRef;
    const encBytes = await encDoc.save();

    expect(await inspectPdfSecurity(encBytes)).toEqual({
      isEncrypted: true,
      hasDigitalSignatures: false,
    });
    await expect(exportSignedPdf(encBytes, [])).rejects.toThrow(/encrypted/i);
  });

  it('handles non-WinAnsi Unicode text gracefully without throwing encoding errors', async () => {
    const srcDoc = await PDFDocument.create();
    srcDoc.addPage([612, 792]);
    const srcBytes = await srcDoc.save();

    const signed = await exportSignedPdf(srcBytes, [
      {
        id: 'unicode-1',
        pageIndex: 0,
        kind: 'text',
        rect: { x: 0.1, y: 0.2, width: 0.4, height: 0.05 },
        text: 'Łukasz — ✓ 日本語',
        fontSizeRatio: 0.02,
      },
    ]);

    const reloaded = await PDFDocument.load(signed);
    expect(reloaded.getPageCount()).toBe(1);
  });
});

// Minimal valid 1x1 white JPEG (base64)
const TINY_JPEG_BYTES = new Uint8Array(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
    'base64'
  )
);

describe('buildFlattenedPdfFromPageImages', () => {
  it('creates a clean multi-page PDF with exact dimensions and stripped Info metadata', async () => {
    const flattenedBytes = await buildFlattenedPdfFromPageImages([
      { width: 612, height: 792, jpegBytes: TINY_JPEG_BYTES },
      { width: 595, height: 842, jpegBytes: TINY_JPEG_BYTES },
    ]);

    expect(flattenedBytes.byteLength).toBeGreaterThan(0);

    const reloaded = await PDFDocument.load(flattenedBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(2);
    expect(reloaded.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(reloaded.getPage(1).getSize()).toEqual({ width: 595, height: 842 });

    expect(reloaded.getProducer()).toBeUndefined();
    expect(reloaded.getCreator()).toBeUndefined();
    expect(reloaded.getAuthor()).toBeUndefined();
    expect(reloaded.getTitle()).toBeUndefined();
    expect(reloaded.getSubject()).toBeUndefined();
    expect(reloaded.getCreationDate()).toBeUndefined();
    expect(reloaded.getModificationDate()).toBeUndefined();

    expect(await inspectPdfSecurity(flattenedBytes)).toEqual({
      isEncrypted: false,
      hasDigitalSignatures: false,
    });
  });
});
