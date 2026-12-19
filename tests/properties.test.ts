import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { PDFDocument, degrees } from 'pdf-lib';
import {
  DATE_FORMAT_OPTIONS,
  MAX_TEXT_SIZE_PT,
  MIN_TEXT_SIZE_PT,
  sanitizeAppSettings,
} from '../shared/settings';
import type { AppSettings, NormalizedRect, PlacedStamp } from '../shared/types';
import { computeMovedRect, computeResizedRect, computeRotatedAngle } from '../src/lib/stampTransform';
import {
  MAX_HISTORY_ENTRIES,
  createEmptyHistory,
  pushHistorySnapshot,
  redoHistory,
  undoHistory,
} from '../src/lib/stampHistory';
import {
  buildResizedTextStampPatch,
  fontSizeRatioToPt,
  ptToFontSizeRatio,
} from '../src/lib/textStyleUtils';
import { extractSignaturePixels } from '../src/lib/signatureExtractor';
import { exportSignedPdf } from '../src/lib/pdfExporter';

const rectArb: fc.Arbitrary<NormalizedRect> = fc
  .record({
    width: fc.double({ min: 0.03, max: 0.9, noNaN: true }),
    height: fc.double({ min: 0.02, max: 0.9, noNaN: true }),
    xRatio: fc.double({ min: 0, max: 1, noNaN: true }),
    yRatio: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .map(({ width, height, xRatio, yRatio }) => ({
    x: xRatio * (1 - width),
    y: yRatio * (1 - height),
    width,
    height,
  }));

const stampArb: fc.Arbitrary<PlacedStamp> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 12 }),
  pageIndex: fc.integer({ min: 0, max: 5 }),
  kind: fc.constantFrom<'signature' | 'initials' | 'date' | 'text'>('signature', 'initials', 'date', 'text'),
  rect: rectArb,
  rotation: fc.double({ min: -179.9, max: 180, noNaN: true }),
  text: fc.string({ maxLength: 24 }),
});

describe('Property-Based Invariants (fast-check)', () => {
  it('computeMovedRect always preserves dimensions and stays inside [0, 1] x [0, 1]', () => {
    fc.assert(
      fc.property(
        rectArb,
        fc.double({ min: -5000, max: 5000, noNaN: true }),
        fc.double({ min: -5000, max: 5000, noNaN: true }),
        fc.integer({ min: 100, max: 2400 }),
        fc.integer({ min: 100, max: 3200 }),
        (orig, dx, dy, pageW, pageH) => {
          const moved = computeMovedRect(orig, dx, dy, pageW, pageH);
          expect(moved.width).toBe(orig.width);
          expect(moved.height).toBe(orig.height);
          expect(moved.x).toBeGreaterThanOrEqual(0);
          expect(moved.y).toBeGreaterThanOrEqual(0);
          expect(moved.x + moved.width).toBeLessThanOrEqual(1 + 1e-9);
          expect(moved.y + moved.height).toBeLessThanOrEqual(1 + 1e-9);
        }
      ),
      { numRuns: 250 }
    );
  });

  it('computeResizedRect always yields positive clamped dimensions inside [0, 1] x [0, 1] for any rotation', () => {
    fc.assert(
      fc.property(
        rectArb,
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -2000, max: 2000, noNaN: true }),
        fc.double({ min: -2000, max: 2000, noNaN: true }),
        fc.integer({ min: 200, max: 2000 }),
        fc.integer({ min: 200, max: 2600 }),
        (orig, rot, dx, dy, pageW, pageH) => {
          const resized = computeResizedRect(orig, rot, dx, dy, pageW, pageH);
          expect(resized.width).toBeGreaterThanOrEqual(0.028 - 1e-9);
          expect(resized.width).toBeLessThanOrEqual(1 + 1e-9);
          expect(resized.height).toBeGreaterThanOrEqual(0.016 - 1e-9);
          expect(resized.height).toBeLessThanOrEqual(1 + 1e-9);
          expect(resized.x).toBeGreaterThanOrEqual(0);
          expect(resized.y).toBeGreaterThanOrEqual(0);
          expect(resized.x + resized.width).toBeLessThanOrEqual(1 + 1e-9);
          expect(resized.y + resized.height).toBeLessThanOrEqual(1 + 1e-9);
        }
      ),
      { numRuns: 250 }
    );
  });

  it('computeRotatedAngle always returns (-180, 180] and Shift snaps to exact 15° increments', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -720, max: 720, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.boolean(),
        (origRot, startA, curA, snap) => {
          const next = computeRotatedAngle(origRot, startA, curA, snap);
          expect(next).toBeGreaterThan(-180);
          expect(next).toBeLessThanOrEqual(180);
          if (snap) {
            expect(Math.abs(next % 15)).toBe(0);
          }
        }
      ),
      { numRuns: 250 }
    );
  });

  it('sanitizeAppSettings is idempotent and enforces valid invariants on arbitrary untrusted inputs', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.anything()), (raw) => {
        const once = sanitizeAppSettings(raw as Partial<AppSettings>);
        const twice = sanitizeAppSettings(once);
        expect(twice).toEqual(once);
        expect(DATE_FORMAT_OPTIONS).toContain(once.defaultDateFormat);
        expect(once.defaultTextSizePt).toBeGreaterThanOrEqual(MIN_TEXT_SIZE_PT);
        expect(once.defaultTextSizePt).toBeLessThanOrEqual(MAX_TEXT_SIZE_PT);
        expect(once.defaultTextColor).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(['sans', 'serif', 'mono']).toContain(once.defaultTextFont);
        expect(['auto', 'fixed']).toContain(once.defaultTextSizeMode);
        expect(['stable', 'beta']).toContain(once.updateChannel);
      }),
      { numRuns: 200 }
    );
  });

  it('stampHistory undo/redo state machine preserves bounds, clears future on push, and roundtrips undo->redo', () => {
    const opArb = fc.oneof(
      fc.record({ type: fc.constant<'push'>('push'), next: fc.array(stampArb, { maxLength: 4 }) }),
      fc.record({ type: fc.constant<'undo'>('undo') }),
      fc.record({ type: fc.constant<'redo'>('redo') })
    );

    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 60 }), (ops) => {
        let history = createEmptyHistory();
        let current: PlacedStamp[] = [];

        for (const op of ops) {
          if (op.type === 'push') {
            history = pushHistorySnapshot(history, current);
            current = op.next;
            expect(history.future).toHaveLength(0);
            expect(history.past.length).toBeLessThanOrEqual(MAX_HISTORY_ENTRIES);
          } else if (op.type === 'undo') {
            const before = current.map((s) => ({ ...s, rect: { ...s.rect } }));
            const res = undoHistory(history, current);
            if (res) {
              history = res.history;
              current = res.stamps;
              expect(history.future.length).toBeLessThanOrEqual(MAX_HISTORY_ENTRIES);
              // Immediate redo must reconstruct the pre-undo state exactly
              const redone = redoHistory(history, current);
              expect(redone).not.toBeNull();
              expect(redone!.stamps).toEqual(before);
            }
          } else {
            const res = redoHistory(history, current);
            if (res) {
              history = res.history;
              current = res.stamps;
              expect(history.past.length).toBeLessThanOrEqual(MAX_HISTORY_ENTRIES);
            }
          }
        }
      }),
      { numRuns: 150 }
    );
  });

  it('ptToFontSizeRatio / fontSizeRatioToPt roundtrips accurately across Letter and 300-DPI scan pages', () => {
    const pageArb = fc.constantFrom(
      { width: 612, height: 792 },
      { width: 595, height: 842 },
      { width: 792, height: 612 },
      { width: 2550, height: 3300 }
    );

    fc.assert(
      fc.property(
        fc.integer({ min: MIN_TEXT_SIZE_PT, max: MAX_TEXT_SIZE_PT }),
        pageArb,
        rectArb,
        (pt, page, rect) => {
          const ratio = ptToFontSizeRatio(pt, page);
          expect(fontSizeRatioToPt(ratio, page)).toBe(pt);

          const stamp: PlacedStamp = {
            id: 't1',
            pageIndex: 0,
            kind: 'text',
            rect,
            fontSizeRatio: ratio,
          };
          const patch = buildResizedTextStampPatch(stamp, Math.min(MAX_TEXT_SIZE_PT, pt + 6), page);
          if (patch.rect) {
            expect(patch.rect.x).toBeGreaterThanOrEqual(0);
            expect(patch.rect.y).toBeGreaterThanOrEqual(0);
            expect(patch.rect.x + patch.rect.width).toBeLessThanOrEqual(1 + 1e-9);
            expect(patch.rect.y + patch.rect.height).toBeLessThanOrEqual(1 + 1e-9);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('extractSignatureFromRgba always returns bounded dimensions and transparent paper corners', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 40, max: 90 }),
        fc.integer({ min: 24, max: 60 }),
        fc.double({ min: 0.15, max: 0.88, noNaN: true }),
        fc.double({ min: 0.15, max: 0.9, noNaN: true }),
        fc.constantFrom<'original' | 'black' | 'blue' | 'navy'>('original', 'black', 'blue', 'navy'),
        (w, h, sensitivity, strokeWeight, inkColor) => {
          const rgba = new Uint8ClampedArray(w * h * 4);
          // Uniform paper background + dark ink bar in the middle
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              const isInk = x >= Math.floor(w * 0.25) && x <= Math.floor(w * 0.75) && Math.abs(y - Math.floor(h / 2)) <= 2;
              rgba[i] = isInk ? 20 : 244;
              rgba[i + 1] = isInk ? 30 : 242;
              rgba[i + 2] = isInk ? 60 : 238;
              rgba[i + 3] = 255;
            }
          }
          const res = extractSignaturePixels(rgba, w, h, { sensitivity, strokeWeight, inkColor, autoCrop: true });
          expect(res.width).toBeGreaterThan(0);
          expect(res.height).toBeGreaterThan(0);
          expect(res.width).toBeLessThanOrEqual(w);
          expect(res.height).toBeLessThanOrEqual(h);
          expect(res.rgba.length).toBe(res.width * res.height * 4);
          // Top-left corner of auto-cropped padding should remain transparent
          expect(res.rgba[3]).toBe(0);
        }
      ),
      { numRuns: 60 }
    );
  });

  it('exportSignedPdf produces a valid reloadable PDF across all 4 page rotations and CropBoxes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(0, 90, 180, 270),
        fc.boolean(),
        rectArb,
        fc.double({ min: -179, max: 180, noNaN: true }),
        async (pageRot, withCrop, rect, stampRot) => {
          const doc = await PDFDocument.create();
          const page = doc.addPage([612, 792]);
          page.setRotation(degrees(pageRot));
          if (withCrop) {
            page.setCropBox(24, 36, 560, 720);
          }
          const srcBytes = await doc.save();

          const exported = await exportSignedPdf(srcBytes, [
            {
              id: 's1',
              pageIndex: 0,
              kind: 'text',
              rect,
              rotation: stampRot,
              text: 'Verified 2026',
              fontSizeRatio: 0.018,
              fontColor: '#172542',
            },
          ]);

          const reloaded = await PDFDocument.load(exported);
          expect(reloaded.getPageCount()).toBe(1);
          expect(reloaded.getPage(0).getRotation().angle).toBe(pageRot);
        }
      ),
      { numRuns: 24 }
    );
  });
});
