import { describe, it, expect } from 'vitest';
import {
  FALLBACK_TEXT_SIZE_PT,
  buildResizedTextStampPatch,
  computeBaselineTextSizePt,
  computeInitialTextStampBox,
  fontSizeRatioToPt,
  getPagePointScale,
  ptToFontSizeRatio,
  sanitizeTextColor,
  sanitizeTextFont,
  sanitizeTextSizeMode,
  sanitizeTextSizePt,
  stepTextSizePt,
} from '../src/lib/textStyleUtils';
import type { PlacedStamp } from '../src/types';

describe('textStyleUtils', () => {
  it('round-trips point sizes accurately on portrait, landscape, and high-DPI scan pages', () => {
    const portrait = { width: 612, height: 792 };
    const landscape = { width: 792, height: 612 };
    const rawScan = { width: 2550, height: 3300 };

    expect(getPagePointScale(portrait)).toBe(1);
    expect(getPagePointScale(landscape)).toBe(1);
    expect(getPagePointScale(rawScan)).toBeCloseTo(3300 / 792, 3);

    for (const pt of [10, 14, 24, 32, 48]) {
      expect(fontSizeRatioToPt(ptToFontSizeRatio(pt, portrait), portrait)).toBe(pt);
      expect(fontSizeRatioToPt(ptToFontSizeRatio(pt, landscape), landscape)).toBe(pt);
      expect(fontSizeRatioToPt(ptToFontSizeRatio(pt, rawScan), rawScan)).toBe(pt);
    }

    // Landscape 14pt has a larger height ratio than portrait 14pt so physical pt stays true
    expect(ptToFontSizeRatio(14, landscape)).toBeGreaterThan(ptToFontSizeRatio(14, portrait));
    // High-DPI scan keeps visual ratio proportional to standard Letter
    expect(ptToFontSizeRatio(32, rawScan)).toBeCloseTo(ptToFontSizeRatio(32, portrait), 4);
  });

  it('steps font sizes smoothly and clamps within valid bounds', () => {
    expect(stepTextSizePt(12, 1)).toBe(13);
    expect(stepTextSizePt(14, 1)).toBe(16);
    expect(stepTextSizePt(32, 1)).toBe(36);
    expect(stepTextSizePt(36, -1)).toBe(32);
    expect(stepTextSizePt(14, -1)).toBe(13);
    expect(stepTextSizePt(6, -1)).toBe(6);
    expect(stepTextSizePt(96, 1)).toBe(96);
  });

  it('sizes initial text boxes proportionally for large fonts like 32pt', () => {
    const page = { width: 612, height: 792 };
    const aspect = page.width / page.height;
    const box14 = computeInitialTextStampBox('text', ptToFontSizeRatio(14, page), aspect);
    const box32 = computeInitialTextStampBox('text', ptToFontSizeRatio(32, page), aspect);

    expect(box32.height).toBeGreaterThan(box14.height * 1.8);
    expect(box32.width).toBeGreaterThan(box14.width * 1.8);
  });

  it('expands stamp height and width safely when increasing font size on an existing stamp', () => {
    const page = { width: 612, height: 792 };
    const stamp: PlacedStamp = {
      id: 'txt-1',
      pageIndex: 0,
      kind: 'text',
      rect: { x: 0.7, y: 0.9, width: 0.22, height: 0.03 },
      text: 'Approved',
      fontSizeRatio: ptToFontSizeRatio(14, page),
    };

    const patch = buildResizedTextStampPatch(stamp, 32, page);
    expect(fontSizeRatioToPt(patch.fontSizeRatio, page)).toBe(32);
    expect(patch.rect).toBeDefined();
    expect(patch.rect!.height).toBeGreaterThan(stamp.rect.height);
    expect(patch.rect!.width).toBeGreaterThan(stamp.rect.width);
    expect(patch.rect!.x + patch.rect!.width).toBeLessThanOrEqual(1);
    expect(patch.rect!.y + patch.rect!.height).toBeLessThanOrEqual(1);
  });

  it('estimates readable baseline sizes from document text and form fields', () => {
    // Scanned/empty PDF falls back to comfortable 14pt
    expect(computeBaselineTextSizePt([])).toBe(FALLBACK_TEXT_SIZE_PT);

    // Dense 8pt government form floors at legible 12pt
    expect(computeBaselineTextSizePt([{ pt: 8, weight: 20 }, { pt: 8, weight: 20 }])).toBe(12);

    // Standard 12pt body contract suggests ~16pt
    expect(computeBaselineTextSizePt([{ pt: 12, weight: 20 }, { pt: 12, weight: 20 }])).toBe(16);

    // Large-print / slide document scales up
    expect(computeBaselineTextSizePt([{ pt: 24, weight: 20 }])).toBe(31);

    // Tall form fields boost dense fine-print baseline
    expect(computeBaselineTextSizePt([{ pt: 8, weight: 20 }], [26, 26, 28])).toBe(16);
  });

  it('sanitizes persisted text setting values defensively', () => {
    expect(sanitizeTextSizePt(32)).toBe(32);
    expect(sanitizeTextSizePt(200)).toBe(96);
    expect(sanitizeTextSizePt(1)).toBe(6);
    expect(sanitizeTextSizePt(Number.NaN)).toBe(FALLBACK_TEXT_SIZE_PT);

    expect(sanitizeTextSizeMode('fixed')).toBe('fixed');
    expect(sanitizeTextSizeMode('auto')).toBe('auto');
    expect(sanitizeTextSizeMode('invalid')).toBe('auto');

    expect(sanitizeTextFont('serif')).toBe('serif');
    expect(sanitizeTextFont('mono')).toBe('mono');
    expect(sanitizeTextFont('comic')).toBe('sans');

    expect(sanitizeTextColor('#b91c1c')).toBe('#b91c1c');
    expect(sanitizeTextColor('not-a-color')).toBe('#172542');
  });
});
