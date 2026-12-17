import { describe, it, expect } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { generateSampleContractPdf } from '../src/lib/samplePdfGenerator';
import { exportSignedPdf } from '../src/lib/pdfExporter';
import type { PlacedStamp } from '../src/types';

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
});
