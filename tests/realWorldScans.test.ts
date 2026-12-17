import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import Tesseract from 'tesseract.js';
import { analyzePageWithVisionML, detectVisualLines } from '../src/lib/visionEngine';
import { preprocessRgbaForOcr, unrotateOcrTokens } from '../src/lib/scanPreprocessor';
import { exportSignedPdf } from '../src/lib/pdfExporter';
import { PDFDocument } from 'pdf-lib';
import { isUsefulOcrWord, type TextToken } from '../src/lib/ocrEngine';

/**
 * Minimal pure-Node PNG decoder (8-bit RGB/RGBA/Grayscale) using built-in node:zlib.
 */
function decodePngToRgba(filePath: string): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
} {
  const buf = fs.readFileSync(filePath);
  let offset = 8; // skip PNG signature
  let width = 0;
  let height = 0;
  let colorType = 2;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowOff = y * stride;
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
    if (bpp === 4) {
      rgba[i * 4] = recon[i * 4];
      rgba[i * 4 + 1] = recon[i * 4 + 1];
      rgba[i * 4 + 2] = recon[i * 4 + 2];
      rgba[i * 4 + 3] = recon[i * 4 + 3];
    } else if (bpp === 3) {
      rgba[i * 4] = recon[i * 3];
      rgba[i * 4 + 1] = recon[i * 3 + 1];
      rgba[i * 4 + 2] = recon[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    } else {
      const g = recon[i];
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
  }

  return { rgba, width, height };
}

/**
 * Encodes an RGBA buffer into a valid uncompressed/zlib PNG Buffer for Tesseract.js in Node.
 */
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const scanlines = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const dstOff = y * (1 + width * 4);
    scanlines[dstOff] = 0; // no filter
    const srcOff = y * width * 4;
    for (let x = 0; x < width * 4; x++) {
      scanlines[dstOff + 1 + x] = rgba[srcOff + x];
    }
  }
  const idat = zlib.deflateSync(scanlines, { level: 3 });

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

const TINY_TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNkYGBg+M/AwMAAABYCAf+k7u4hAAAAAElFTkSuQmCC';

interface ScanExpectation {
  name: string;
  previewFile: string;
  pdfFile: string;
  expectedSigs: number;
  expectedPairedDates: number;
}

const SHITTY_SCANS: ScanExpectation[] = [
  {
    name: 'IRS Form W-9 (shadow + skew)',
    previewFile: 'irs-w9-phone-shadow-skew.png',
    pdfFile: 'irs-w9-phone-shadow-skew.pdf',
    expectedSigs: 1,
    expectedPairedDates: 1,
  },
  {
    name: 'IRS Form W-4 (dim + blur + skew)',
    previewFile: 'irs-w4-phone-dim-blur.png',
    pdfFile: 'irs-w4-phone-dim-blur.pdf',
    expectedSigs: 1,
    expectedPairedDates: 1,
  },
  {
    name: 'IRS Form 4506-T (fold crease + noise + 2 sigs)',
    previewFile: 'irs-4506t-phone-fold-noise.png',
    pdfFile: 'irs-4506t-phone-fold-noise.pdf',
    expectedSigs: 2,
    expectedPairedDates: 2,
  },
  {
    name: 'Residential Lease (tilted dual-column 2-party)',
    previewFile: 'residential-lease-phone-tilted.png',
    pdfFile: 'residential-lease-phone-tilted.pdf',
    expectedSigs: 2,
    expectedPairedDates: 2,
  },
  {
    name: 'HIPAA Medical Release (crumpled + DOB/Expiration distractors)',
    previewFile: 'hipaa-release-phone-crumpled.png',
    pdfFile: 'hipaa-release-phone-crumpled.pdf',
    expectedSigs: 2,
    expectedPairedDates: 2,
  },
  {
    name: 'School Permission Slip (harsh shadow + X-line)',
    previewFile: 'permission-slip-phone-awful.png',
    pdfFile: 'permission-slip-phone-awful.pdf',
    expectedSigs: 1,
    expectedPairedDates: 1,
  },
  {
    name: 'Mutual NDA (shadow + inline labels)',
    previewFile: 'mutual-nda-phone-shadow.png',
    pdfFile: 'mutual-nda-phone-shadow.pdf',
    expectedSigs: 1,
    expectedPairedDates: 1,
  },
];

describe('Real-World Documents & Shitty Phone Camera Scans (End-to-End Vision + OCR + Export)', () => {
  it('detects signature blanks, pairs dates, and losslessly exports stamped PDFs across all 7 shitty phone scans', async () => {
    const tessdataDir = path.resolve(__dirname, '../public/tessdata');
    const worker = await Tesseract.createWorker('eng', 1, {
      langPath: tessdataDir,
      cacheMethod: 'none',
    });

    const failures: string[] = [];

    try {
      for (const spec of SHITTY_SCANS) {
        const pngPath = path.resolve(__dirname, '../fixtures/shitty-scans/previews', spec.previewFile);
        const pdfPath = path.resolve(__dirname, '../fixtures/shitty-scans', spec.pdfFile);
        const { rgba, width, height } = decodePngToRgba(pngPath);

        const prep = preprocessRgbaForOcr(rgba, width, height);
        const cleanPng = encodeRgbaToPng(prep.rgba, prep.width, prep.height);
        const ocrRes = await worker.recognize(cleanPng);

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

        const fields = analyzePageWithVisionML({
          pageIndex: 0,
          rgba,
          width,
          height,
          textTokens: tokens,
          acroFormFields: [],
        });

        const sigs = fields.filter((f) => f.kind === 'signature');
        const pairedSigs = sigs.filter((s) => Boolean(s.pairedFieldId));

        console.log(
          `[SCAN] ${spec.name} (skew=${prep.skewAngleDeg.toFixed(1)}°) -> sigs=${sigs.length}/${spec.expectedSigs}, paired=${pairedSigs.length}/${spec.expectedPairedDates}`,
          fields.map((f) => `${f.kind}:${f.labelText}@(${f.rect.x.toFixed(2)},${f.rect.y.toFixed(2)})[rot=${(f.rotation ?? 0).toFixed(1)}°,conf=${f.confidence}]`)
        );

        if (Math.abs(prep.skewAngleDeg) >= 1.5) {
          for (const f of fields) {
            const rot = f.rotation ?? 0;
            if (Math.sign(rot) !== Math.sign(prep.skewAngleDeg) || Math.abs(rot - prep.skewAngleDeg) > 2.5) {
              failures.push(
                `${spec.name}: field "${f.labelText}" rotation=${rot}° did not align with scan skew=${prep.skewAngleDeg}°`
              );
            }
          }
        }

        if (sigs.length < spec.expectedSigs || sigs.length > spec.expectedSigs + 1 || pairedSigs.length < spec.expectedPairedDates) {
          const sigWords = tokens
            .filter((t) => t.rect.y > 0.78)
            .map((t) => `${t.text}@(${t.rect.x.toFixed(2)},${t.rect.y.toFixed(2)})`);
          const vLines = detectVisualLines(rgba, width, height)
            .filter((l) => l.y > 0.78)
            .map((l) => `[${l.x0.toFixed(2)}..${l.x1.toFixed(2)}]@y=${l.y.toFixed(3)}(yc=${l.yCenter.toFixed(3)},d=${l.aboveInkDensity.toFixed(2)})`);
          console.log(`  [DEBUG OCR y>0.78]`, sigWords);
          console.log(`  [DEBUG LINES y>0.78]`, vLines);
          failures.push(
            `${spec.name}: got sigs=${sigs.length} (expected ${spec.expectedSigs}), paired=${pairedSigs.length} (expected ${spec.expectedPairedDates})`
          );
        }

        // Verify stamping & lossless PDF export directly onto the shitty image-only scan PDF!
        const pdfBytes = new Uint8Array(fs.readFileSync(pdfPath));
        const stamps = fields.map((f, idx) =>
          f.kind === 'signature'
            ? {
                id: `st-sig-${idx}`,
                pageIndex: 0,
                kind: 'signature' as const,
                rect: f.rect,
                rotation: f.rotation,
                signatureDataUrl: TINY_TRANSPARENT_PNG,
              }
            : {
                id: `st-date-${idx}`,
                pageIndex: 0,
                kind: 'date' as const,
                rect: f.rect,
                rotation: f.rotation,
                text: '12/17/2026',
                fontSizeRatio: 0.0145,
              }
        );

        const exported = await exportSignedPdf(pdfBytes, stamps);
        const reloaded = await PDFDocument.load(exported);
        expect(reloaded.getPageCount()).toBe(1);
        expect(exported.byteLength).toBeGreaterThanOrEqual(pdfBytes.byteLength);
      }
    } finally {
      await worker.terminate();
    }

    expect(failures).toEqual([]);
  }, 120000);
});
