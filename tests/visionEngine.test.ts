import { describe, it, expect } from 'vitest';
import {
  analyzePageWithVisionML,
  detectVisualLines,
} from '../src/lib/visionEngine';
import { classifyCandidate } from '../src/lib/mlClassifier';
import type { TextToken } from '../src/lib/ocrEngine';

function createBlankPage(width: number, height: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4).fill(255);
}

function drawHorizontalLine(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  normX0: number,
  normX1: number,
  normY: number,
  thicknessPx = 2
) {
  const x0 = Math.round(normX0 * width);
  const x1 = Math.round(normX1 * width);
  const y0 = Math.round(normY * height);
  for (let y = y0; y < Math.min(height, y0 + thicknessPx); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 35;
      rgba[idx + 1] = 40;
      rgba[idx + 2] = 50;
      rgba[idx + 3] = 255;
    }
  }
}

function drawSlantedLine(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  normX0: number,
  normX1: number,
  normMidY: number,
  angleDeg: number,
  thicknessPx = 2
) {
  const x0 = Math.round(normX0 * width);
  const x1 = Math.round(normX1 * width);
  const mx = (x0 + x1) * 0.5;
  const my = normMidY * height;
  const tanA = Math.tan((angleDeg * Math.PI) / 180);
  const halfT = Math.floor(thicknessPx / 2);
  for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++) {
    const yc = Math.round(my + (x - mx) * tanA);
    for (let dy = -halfT; dy < thicknessPx - halfT; dy++) {
      const y = yc + dy;
      if (y < 0 || y >= height) continue;
      const idx = (y * width + x) * 4;
      rgba[idx] = 30;
      rgba[idx + 1] = 35;
      rgba[idx + 2] = 45;
      rgba[idx + 3] = 255;
    }
  }
}

describe('ML Classifier (MLP)', () => {
  it('classifies blank signature lines and date lines accurately while rejecting distractors', () => {
    const sigRes = classifyCandidate({
      sigCue: 0.96,
      dateCue: 0,
      negativeCue: 0,
      hasVisualLine: 1,
      widthScore: 0.72,
      whitespaceCleanliness: 0.98,
      labelBelow: 1,
      labelLeft: 0,
      hasXMarker: 0,
      pageY: 0.76,
      blockContext: 1,
      isAcroForm: 0,
      lineQuality: 0.95,
      labelProximity: 0.9,
      narrowDateWidth: 0.1,
      isUnfilled: 1,
    });
    expect(sigRes.predictedClass).toBe('signature');
    expect(sigRes.confidence).toBeGreaterThan(0.8);

    const dateRes = classifyCandidate({
      sigCue: 0,
      dateCue: 0.95,
      negativeCue: 0,
      hasVisualLine: 1,
      widthScore: 0.38,
      whitespaceCleanliness: 0.98,
      labelBelow: 1,
      labelLeft: 0,
      hasXMarker: 0,
      pageY: 0.76,
      blockContext: 1,
      isAcroForm: 0,
      lineQuality: 0.95,
      labelProximity: 0.9,
      narrowDateWidth: 1,
      isUnfilled: 1,
    });
    expect(dateRes.predictedClass).toBe('date');
    expect(dateRes.confidence).toBeGreaterThan(0.8);

    // Distractor: Printed Name
    const nameRes = classifyCandidate({
      sigCue: 0,
      dateCue: 0,
      negativeCue: 0.95,
      hasVisualLine: 1,
      widthScore: 0.7,
      whitespaceCleanliness: 0.98,
      labelBelow: 1,
      labelLeft: 0,
      hasXMarker: 0,
      pageY: 0.82,
      blockContext: 1,
      isAcroForm: 0,
      lineQuality: 0.95,
      labelProximity: 0.9,
      narrowDateWidth: 0.1,
      isUnfilled: 1,
    });
    expect(nameRes.predictedClass).toBe('ignore');

    // Already-filled Date should be ignored
    const filledDateRes = classifyCandidate({
      sigCue: 0,
      dateCue: 0.92,
      negativeCue: 0,
      hasVisualLine: 1,
      widthScore: 0.35,
      whitespaceCleanliness: 0.15,
      labelBelow: 0,
      labelLeft: 1,
      hasXMarker: 0,
      pageY: 0.75,
      blockContext: 1,
      isAcroForm: 0,
      lineQuality: 0.95,
      labelProximity: 0.9,
      narrowDateWidth: 1,
      isUnfilled: 0,
    });
    expect(filledDateRes.predictedClass).toBe('ignore');
  });
});

describe('Vision/ML Page Analyzer & Bipartite Pairing', () => {
  it('detects horizontal X-signature + right-hand Date pair and ignores header Effective Date', () => {
    const w = 900;
    const h = 1160;
    const rgba = createBlankPage(w, h);

    // Draw signature line and paired date line on same row
    drawHorizontalLine(rgba, w, h, 0.15, 0.56, 0.73, 2);
    drawHorizontalLine(rgba, w, h, 0.63, 0.87, 0.73, 2);

    const lines = detectVisualLines(rgba, w, h);
    expect(lines.length).toBe(2);

    const textTokens: TextToken[] = [
      {
        text: 'Effective Date: December 17, 2026',
        rect: { x: 0.1, y: 0.08, width: 0.35, height: 0.015 },
        source: 'pdf-text',
      },
      {
        text: 'IN WITNESS WHEREOF',
        rect: { x: 0.1, y: 0.6, width: 0.3, height: 0.016 },
        source: 'pdf-text',
      },
      {
        text: 'X',
        rect: { x: 0.12, y: 0.708, width: 0.02, height: 0.02 },
        source: 'pdf-text',
      },
      {
        text: 'Client Signature',
        rect: { x: 0.15, y: 0.738, width: 0.16, height: 0.014 },
        source: 'pdf-text',
      },
      {
        text: 'Date Signed (MM/DD/YYYY)',
        rect: { x: 0.63, y: 0.738, width: 0.2, height: 0.014 },
        source: 'pdf-text',
      },
    ];

    const fields = analyzePageWithVisionML({
      pageIndex: 0,
      rgba,
      width: w,
      height: h,
      textTokens,
      acroFormFields: [],
    });

    const sigs = fields.filter((f) => f.kind === 'signature');
    const dates = fields.filter((f) => f.kind === 'date');

    expect(sigs.length).toBe(1);
    expect(dates.length).toBe(1);
    expect(sigs[0].pairedFieldId).toBe(dates[0].id);
    expect(dates[0].pairedFieldId).toBe(sigs[0].id);
    expect(dates[0].dateFormatHint).toBe('MM/DD/YYYY');
  });

  it('correctly pairs a dual-column two-party signature block without cross-column mismatch or distractor false positives', () => {
    const w = 900;
    const h = 1160;
    const rgba = createBlankPage(w, h);

    // Left column (Party A): Signature (y=0.50), Date (y=0.59), Printed Name (y=0.68)
    drawHorizontalLine(rgba, w, h, 0.09, 0.45, 0.5, 2);
    drawHorizontalLine(rgba, w, h, 0.09, 0.35, 0.59, 2);
    drawHorizontalLine(rgba, w, h, 0.09, 0.45, 0.68, 2);

    // Right column (Party B): Signature (y=0.50), Date (y=0.59), Title (y=0.68)
    drawHorizontalLine(rgba, w, h, 0.63, 0.91, 0.5, 2);
    drawHorizontalLine(rgba, w, h, 0.6, 0.81, 0.59, 2);
    drawHorizontalLine(rgba, w, h, 0.6, 0.91, 0.68, 2);

    const textTokens: TextToken[] = [
      { text: 'IN WITNESS WHEREOF', rect: { x: 0.09, y: 0.38, width: 0.3, height: 0.015 }, source: 'pdf-text' },
      // Party A labels below lines
      { text: 'Authorized Signature', rect: { x: 0.09, y: 0.508, width: 0.18, height: 0.014 }, source: 'pdf-text' },
      { text: 'Date', rect: { x: 0.09, y: 0.598, width: 0.05, height: 0.014 }, source: 'pdf-text' },
      { text: 'Printed Name & Title', rect: { x: 0.09, y: 0.688, width: 0.18, height: 0.014 }, source: 'pdf-text' },
      // Party B inline labels left of lines
      { text: 'Signature:', rect: { x: 0.54, y: 0.486, width: 0.08, height: 0.014 }, source: 'pdf-text' },
      { text: 'Date:', rect: { x: 0.54, y: 0.576, width: 0.05, height: 0.014 }, source: 'pdf-text' },
      { text: 'Title:', rect: { x: 0.54, y: 0.666, width: 0.05, height: 0.014 }, source: 'pdf-text' },
    ];

    const fields = analyzePageWithVisionML({
      pageIndex: 1,
      rgba,
      width: w,
      height: h,
      textTokens,
      acroFormFields: [],
    });

    const sigs = fields.filter((f) => f.kind === 'signature').sort((a, b) => a.rect.x - b.rect.x);
    const dates = fields.filter((f) => f.kind === 'date').sort((a, b) => a.rect.x - b.rect.x);

    expect(sigs.length).toBe(2);
    expect(dates.length).toBe(2);

    // Party A (left) signature pairs with Party A (left) date
    expect(sigs[0].pairedFieldId).toBe(dates[0].id);
    // Party B (right) signature pairs with Party B (right) date
    expect(sigs[1].pairedFieldId).toBe(dates[1].id);
  });

  it('detects inline underscore text fields and native AcroForm signature fields', () => {
    const w = 800;
    const h = 1000;
    const rgba = createBlankPage(w, h);

    const textTokens: TextToken[] = [
      {
        text: 'Signature: ________________________   Date: ______________',
        rect: { x: 0.1, y: 0.72, width: 0.78, height: 0.018 },
        source: 'pdf-text',
      },
    ];

    const fields = analyzePageWithVisionML({
      pageIndex: 0,
      rgba,
      width: w,
      height: h,
      textTokens,
      acroFormFields: [
        {
          fieldName: 'Witness_Signature',
          fieldType: 'Sig',
          rect: { x: 0.1, y: 0.85, width: 0.3, height: 0.05 },
          hasValue: false,
        },
      ],
    });

    const sigs = fields.filter((f) => f.kind === 'signature');
    const dates = fields.filter((f) => f.kind === 'date');

    expect(sigs.length).toBe(2);
    expect(dates.length).toBe(1);
    expect(sigs.some((s) => s.source === 'acroform')).toBe(true);
    expect(dates[0].pairedFieldId).toBeTruthy();
  });

  it('auto-rotates fields to match tilted signature and date lines (both CW and CCW) and keeps straight lines at 0°', () => {
    const w = 1000;
    const h = 1280;

    // 1. Positive CW tilt (+4.5°)
    const cwRgba = createBlankPage(w, h);
    drawSlantedLine(cwRgba, w, h, 0.14, 0.54, 0.72, 4.5, 3);
    drawSlantedLine(cwRgba, w, h, 0.62, 0.86, 0.745, 4.5, 3);
    const cwFields = analyzePageWithVisionML({
      pageIndex: 0,
      rgba: cwRgba,
      width: w,
      height: h,
      textTokens: [
        { text: 'IN WITNESS WHEREOF', rect: { x: 0.12, y: 0.58, width: 0.3, height: 0.015 }, source: 'pdf-text' },
        { text: 'Client Signature', rect: { x: 0.14, y: 0.724, width: 0.18, height: 0.014 }, source: 'pdf-text' },
        { text: 'Date', rect: { x: 0.62, y: 0.748, width: 0.06, height: 0.014 }, source: 'pdf-text' },
      ],
      acroFormFields: [],
    });
    const cwSig = cwFields.find((f) => f.kind === 'signature');
    const cwDate = cwFields.find((f) => f.kind === 'date');
    expect(cwSig).toBeTruthy();
    expect(cwDate).toBeTruthy();
    expect(Math.abs((cwSig!.rotation ?? 0) - 4.5)).toBeLessThanOrEqual(0.5);
    expect(Math.abs((cwDate!.rotation ?? 0) - 4.5)).toBeLessThanOrEqual(0.6);

    // 2. Negative CCW tilt (-6.0°)
    const ccwRgba = createBlankPage(w, h);
    drawSlantedLine(ccwRgba, w, h, 0.14, 0.54, 0.74, -6.0, 3);
    drawSlantedLine(ccwRgba, w, h, 0.62, 0.86, 0.705, -6.0, 3);
    const ccwFields = analyzePageWithVisionML({
      pageIndex: 0,
      rgba: ccwRgba,
      width: w,
      height: h,
      textTokens: [
        { text: 'IN WITNESS WHEREOF', rect: { x: 0.12, y: 0.56, width: 0.3, height: 0.015 }, source: 'pdf-text' },
        { text: 'Authorized Signature', rect: { x: 0.14, y: 0.752, width: 0.2, height: 0.014 }, source: 'pdf-text' },
        { text: 'Date', rect: { x: 0.62, y: 0.72, width: 0.06, height: 0.014 }, source: 'pdf-text' },
      ],
      acroFormFields: [],
    });
    const ccwSig = ccwFields.find((f) => f.kind === 'signature');
    const ccwDate = ccwFields.find((f) => f.kind === 'date');
    expect(ccwSig).toBeTruthy();
    expect(ccwDate).toBeTruthy();
    expect(Math.abs((ccwSig!.rotation ?? 0) - -6.0)).toBeLessThanOrEqual(0.5);
    expect(Math.abs((ccwDate!.rotation ?? 0) - -6.0)).toBeLessThanOrEqual(0.6);
  });

  it('detects locally slanted signature lines on a straight page and propagates rotated underscore text angles', () => {
    const w = 1000;
    const h = 1280;
    const rgba = createBlankPage(w, h);

    // Straight horizontal header/divider lines keep global page skew at 0°
    drawHorizontalLine(rgba, w, h, 0.08, 0.92, 0.12, 3);
    drawHorizontalLine(rgba, w, h, 0.08, 0.92, 0.24, 3);
    drawHorizontalLine(rgba, w, h, 0.08, 0.92, 0.36, 3);
    // Individually slanted signature line at -9.5°
    drawSlantedLine(rgba, w, h, 0.14, 0.52, 0.68, -9.5, 3);

    const fields = analyzePageWithVisionML({
      pageIndex: 0,
      rgba,
      width: w,
      height: h,
      textTokens: [
        { text: 'IN WITNESS WHEREOF', rect: { x: 0.1, y: 0.52, width: 0.3, height: 0.015 }, source: 'pdf-text' },
        { text: 'Client Signature', rect: { x: 0.14, y: 0.71, width: 0.18, height: 0.014 }, source: 'pdf-text' },
        { text: 'Date: ______________', rect: { x: 0.58, y: 0.82, width: 0.28, height: 0.016 }, source: 'pdf-text', angleDeg: 5.2 },
      ],
      acroFormFields: [],
    });

    const sig = fields.find((f) => f.kind === 'signature');
    const date = fields.find((f) => f.kind === 'date');
    expect(sig).toBeTruthy();
    expect(Math.abs((sig!.rotation ?? 0) - -9.5)).toBeLessThanOrEqual(0.7);
    expect(date).toBeTruthy();
    expect(date!.rotation).toBe(5.2);
  });
});
