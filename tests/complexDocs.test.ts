import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import Tesseract from 'tesseract.js';
import { PDFDocument } from 'pdf-lib';
import { analyzePageWithVisionML } from '../src/lib/visionEngine';
import { classifyCandidate } from '../src/lib/mlClassifier';
import { preprocessRgbaForOcr, unrotateOcrTokens } from '../src/lib/scanPreprocessor';
import { exportSignedPdf } from '../src/lib/pdfExporter';
import { isUsefulOcrWord, type TextToken } from '../src/lib/ocrEngine';

const TINY_TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNkYGBg+M/AwMAAABYCAf+k7u4hAAAAAElFTkSuQmCC';

function decodePngToRgba(filePath: string) {
  const buf = fs.readFileSync(filePath);
  let offset = 8, width = 0, height = 0, colorType = 2;
  const idatChunks: Buffer[] = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
    else if (type === 'IDAT') idatChunks.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++], rowOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[src++];
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0;
      const b = y > 0 ? recon[rowOff - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowOff - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 0xff;
      recon[rowOff + x] = out;
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (bpp === 4) { rgba[i*4]=recon[i*4]; rgba[i*4+1]=recon[i*4+1]; rgba[i*4+2]=recon[i*4+2]; rgba[i*4+3]=recon[i*4+3]; }
    else if (bpp === 3) { rgba[i*4]=recon[i*3]; rgba[i*4+1]=recon[i*3+1]; rgba[i*4+2]=recon[i*3+2]; rgba[i*4+3]=255; }
    else { const g = recon[i]; rgba[i*4]=g; rgba[i*4+1]=g; rgba[i*4+2]=g; rgba[i*4+3]=255; }
  }
  return { rgba, width, height };
}

function encodeRgbaToPng(rgba: Uint8ClampedArray, width: number, height: number): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const scanlines = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const dstOff = y * (1 + width * 4);
    scanlines[dstOff] = 0;
    const srcOff = y * width * 4;
    for (let x = 0; x < width * 4; x++) scanlines[dstOff + 1 + x] = rgba[srcOff + x];
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(scanlines, { level: 3 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawHLine(rgba: Uint8ClampedArray, w: number, h: number, x0: number, x1: number, y: number, thick = 2) {
  const px0 = Math.round(x0 * w), px1 = Math.round(x1 * w), py0 = Math.round(y * h);
  for (let yy = py0; yy < Math.min(h, py0 + thick); yy++) {
    for (let xx = Math.max(0, px0); xx <= Math.min(w - 1, px1); xx++) {
      const idx = (yy * w + xx) * 4;
      rgba[idx] = 30; rgba[idx + 1] = 35; rgba[idx + 2] = 45; rgba[idx + 3] = 255;
    }
  }
}

describe('Initials Detection, Complex Contract Rules & Multi-Page Export', () => {
  it('classifies short initial blanks cleanly and rejects non-initial distractors', () => {
    const initRes = classifyCandidate({
      sigCue: 0, initialCue: 0.96, dateCue: 0, negativeCue: 0, hasVisualLine: 1,
      widthScore: 0.16, whitespaceCleanliness: 0.98, labelBelow: 0, labelLeft: 1,
      hasXMarker: 0, pageY: 0.94, blockContext: 0.7, isAcroForm: 0,
      lineQuality: 0.92, labelProximity: 0.94, narrowDateWidth: 0.1, isUnfilled: 1,
    });
    expect(initRes.predictedClass).toBe('initials');
    expect(initRes.confidence).toBeGreaterThan(0.8);

    // Synthetic page with paired footer initial lines, right-labeled blood consent initial, and Initial Escrow distractor
    const w = 1000, h = 1280;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    // Right-anchored initial line
    drawHLine(rgba, w, h, 0.45, 0.56, 0.42, 2);
    // Distractor line under "Initial Escrow Payment"
    drawHLine(rgba, w, h, 0.30, 0.48, 0.25, 2);
    // Footer: Buyer's Initials _____ _____  Seller's Initials _____ _____
    drawHLine(rgba, w, h, 0.22, 0.28, 0.94, 2);
    drawHLine(rgba, w, h, 0.30, 0.36, 0.94, 2);
    drawHLine(rgba, w, h, 0.54, 0.60, 0.94, 2);
    drawHLine(rgba, w, h, 0.62, 0.68, 0.94, 2);

    const tokens: TextToken[] = [
      { text: 'Initial Escrow Payment', rect: { x: 0.10, y: 0.236, width: 0.18, height: 0.014 }, source: 'pdf-text' },
      { text: '(initial only if ACCEPTED)', rect: { x: 0.57, y: 0.408, width: 0.22, height: 0.014 }, source: 'pdf-text' },
      { text: "Buyer's Initials", rect: { x: 0.08, y: 0.928, width: 0.13, height: 0.014 }, source: 'pdf-text' },
      { text: "Seller's Initials", rect: { x: 0.40, y: 0.928, width: 0.13, height: 0.014 }, source: 'pdf-text' },
    ];

    const fields = analyzePageWithVisionML({ pageIndex: 0, rgba, width: w, height: h, textTokens: tokens, acroFormFields: [] });
    const inits = fields.filter((f) => f.kind === 'initials');
    expect(inits.length).toBe(5);
    expect(inits.every((f) => !/escrow/i.test(f.labelText ?? ''))).toBe(true);
  });

  it('losslessly exports signatures, rotated initials, and dates across an 8-page phone-scan contract', async () => {
    const scanPath = path.resolve(__dirname, '../fixtures/complex-docs/phone-scans/oklahoma-residential-sale-contract-8pg-phone-scan.pdf');
    const pdfBytes = new Uint8Array(fs.readFileSync(scanPath));
    const exported = await exportSignedPdf(pdfBytes, [
      { id: 's1', pageIndex: 0, kind: 'signature', rect: { x: 0.18, y: 0.60, width: 0.28, height: 0.048 }, rotation: -2.4, signatureDataUrl: TINY_TRANSPARENT_PNG },
      { id: 'd1', pageIndex: 0, kind: 'date', rect: { x: 0.12, y: 0.65, width: 0.16, height: 0.03 }, rotation: -2.4, text: '12/17/2026', fontSizeRatio: 0.0145 },
      { id: 'i1', pageIndex: 1, kind: 'initials', rect: { x: 0.21, y: 0.92, width: 0.05, height: 0.028 }, rotation: 2.1, signatureDataUrl: TINY_TRANSPARENT_PNG },
      { id: 'i2', pageIndex: 7, kind: 'initials', rect: { x: 0.21, y: 0.92, width: 0.05, height: 0.028 }, rotation: -1.8, signatureDataUrl: TINY_TRANSPARENT_PNG },
      { id: 's2', pageIndex: 7, kind: 'signature', rect: { x: 0.07, y: 0.15, width: 0.36, height: 0.048 }, rotation: -1.8, signatureDataUrl: TINY_TRANSPARENT_PNG },
    ]);
    const reloaded = await PDFDocument.load(exported);
    expect(reloaded.getPageCount()).toBe(8);
    expect(exported.byteLength).toBeGreaterThan(pdfBytes.byteLength);
  });

  it('detects signatures, initials, dates, and Do-Not-Sign pages across real multi-page phone camera scans', async () => {
    const tessdataDir = path.resolve(__dirname, '../public/tessdata');
    const worker = await Tesseract.createWorker('eng', 1, { langPath: tessdataDir, cacheMethod: 'none' });
    const prevDir = path.resolve(__dirname, '../fixtures/complex-docs/phone-scans/previews');

    const runPage = async (file: string, pageIndex: number) => {
      const { rgba, width, height } = decodePngToRgba(path.join(prevDir, file));
      const prep = preprocessRgbaForOcr(rgba, width, height);
      const ocrRes = await worker.recognize(encodeRgbaToPng(prep.rgba, prep.width, prep.height));
      const rawTokens: TextToken[] = (ocrRes.data.words ?? [])
        .filter((w) => w.bbox && isUsefulOcrWord(w.text ?? '', w.confidence))
        .map((w) => ({
          text: w.text.trim(),
          rect: {
            x: Math.max(0, w.bbox.x0 / prep.width),
            y: Math.max(0, w.bbox.y0 / prep.height),
            width: Math.max(0.002, (w.bbox.x1 - w.bbox.x0) / prep.width),
            height: Math.max(0.004, (w.bbox.y1 - w.bbox.y0) / prep.height),
          },
          source: 'ocr' as const,
        }));
      const tokens = unrotateOcrTokens(rawTokens, prep.skewAngleDeg, width, height);
      const fields = analyzePageWithVisionML({ pageIndex, rgba, width, height, textTokens: tokens, acroFormFields: [] });
      return { fields, tokens, skew: prep.skewAngleDeg };
    };

    const failures: string[] = [];
    try {
      const checks: Array<{ name: string; file: string; pageIndex: number; minSigs: number; maxSigs?: number; minInits: number }> = [
        { name: 'Laser Vision p5 (3 bordered initial boxes)', file: 'laser-vision-surgical-consent-6pg-phone-scan-p5.png', pageIndex: 4, minSigs: 0, minInits: 3 },
        { name: 'Laser Vision p6 (Signed by + Witnessed by + Initials)', file: 'laser-vision-surgical-consent-6pg-phone-scan-p6.png', pageIndex: 5, minSigs: 2, minInits: 0 },
        { name: 'UAB Hospital p2 (2 inline initial lines)', file: 'uab-hospital-procedure-consent-3pg-phone-scan-p2.png', pageIndex: 1, minSigs: 0, minInits: 2 },
        { name: 'UAB Hospital p3 (4 signatures + dates)', file: 'uab-hospital-procedure-consent-3pg-phone-scan-p3.png', pageIndex: 2, minSigs: 3, minInits: 0 },
        { name: 'Oklahoma Contract p1 (Buyer/Seller sigs under shadow)', file: 'oklahoma-residential-sale-contract-8pg-phone-scan-p1.png', pageIndex: 0, minSigs: 3, minInits: 0 },
        { name: 'Oklahoma Contract p2 (footer initials)', file: 'oklahoma-residential-sale-contract-8pg-phone-scan-p2.png', pageIndex: 1, minSigs: 0, minInits: 2 },
        { name: 'Oklahoma Contract p8 (execution sigs + initials)', file: 'oklahoma-residential-sale-contract-8pg-phone-scan-p8.png', pageIndex: 7, minSigs: 5, minInits: 2 },
        { name: 'Texas TREC p10 (4 Buyer/Seller sigs)', file: 'texas-trec-purchase-contract-12pg-phone-scan-p10.png', pageIndex: 9, minSigs: 4, minInits: 0 },
        { name: 'Texas TREC p11 (Do not sign)', file: 'texas-trec-purchase-contract-12pg-phone-scan-p11.png', pageIndex: 10, minSigs: 0, maxSigs: 0, minInits: 0 },
      ];

      for (const c of checks) {
        const { fields, tokens, skew } = await runPage(c.file, c.pageIndex);
        const sigs = fields.filter((f) => f.kind === 'signature');
        const inits = fields.filter((f) => f.kind === 'initials');
        console.log(`[COMPLEX-SCAN] ${c.name} (skew=${skew.toFixed(1)}°) -> S=${sigs.length}, I=${inits.length}`, fields.map((f) => `${f.kind}:${f.labelText}@(${f.rect.x.toFixed(2)},${f.rect.y.toFixed(2)})`));
        const bad =
          sigs.length < c.minSigs ||
          (c.maxSigs !== undefined && sigs.length > c.maxSigs) ||
          inits.length < c.minInits;
        if (bad) {
          console.log('  [DEBUG OCR]', tokens.filter((t) => /sign|witn|init|buy|sell|date|do\s+not/i.test(t.text)).map((t) => `${t.text}@(${t.rect.x.toFixed(2)},${t.rect.y.toFixed(2)})`));
          failures.push(`${c.name}: got S=${sigs.length} (min ${c.minSigs}${c.maxSigs !== undefined ? `, max ${c.maxSigs}` : ''}), I=${inits.length} (min ${c.minInits})`);
        }
      }
    } finally {
      await worker.terminate();
    }
    expect(failures).toEqual([]);
  }, 120000);
});
