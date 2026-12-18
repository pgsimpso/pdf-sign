import { describe, it, expect } from 'vitest';
import {
  deriveSignatureLabelFromFileName,
  extractSignaturePixels,
  getImageFileFromClipboardData,
  isImageFile,
} from '../src/lib/signatureExtractor';

function drawThickStroke(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  color: [number, number, number]
) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
  for (let s = 0; s <= steps; s++) {
    const cx = Math.round(x0 + ((x1 - x0) * s) / steps);
    const cy = Math.round(y0 + ((y1 - y0) * s) / steps);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= width || y < 0 || y >= height) continue;
        const idx = (y * width + x) * 4;
        rgba[idx] = color[0];
        rgba[idx + 1] = color[1];
        rgba[idx + 2] = color[2];
        rgba[idx + 3] = 255;
      }
    }
  }
}

describe('extractSignaturePixels', () => {
  it('removes uneven shadowed cream paper background and auto-crops blue ink signature', () => {
    const w = 320;
    const h = 140;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Fill with uneven warm-paper lighting gradient (bright left -> shadowed right)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const shade = 1 - (x / w) * 0.22 - (y / h) * 0.08;
        rgba[idx] = Math.round(248 * shade);
        rgba[idx + 1] = Math.round(240 * shade);
        rgba[idx + 2] = Math.round(220 * shade);
        rgba[idx + 3] = 255;
      }
    }

    // Draw a blue ballpoint signature in the middle third of the image
    drawThickStroke(rgba, w, h, 80, 95, 130, 45, 3, [24, 58, 155]);
    drawThickStroke(rgba, w, h, 130, 45, 175, 92, 3, [24, 58, 155]);
    drawThickStroke(rgba, w, h, 175, 92, 235, 62, 3, [24, 58, 155]);

    const result = extractSignaturePixels(rgba, w, h, {
      sensitivity: 0.55,
      strokeWeight: 0.58,
      inkColor: 'original',
      autoCrop: true,
    });

    expect(result.detectedDarkBackground).toBe(false);
    // Tightly cropped smaller than the original 320x140 photo
    expect(result.width).toBeLessThan(w - 60);
    expect(result.height).toBeLessThan(h - 30);

    // Corners of extracted image must be completely transparent
    expect(result.rgba[3]).toBe(0);
    expect(result.rgba[(result.width - 1) * 4 + 3]).toBe(0);
    expect(result.rgba[((result.height - 1) * result.width) * 4 + 3]).toBe(0);

    // Significant opaque ink pixels preserved
    let opaqueInk = 0;
    for (let i = 3; i < result.rgba.length; i += 4) {
      if (result.rgba[i] > 180) opaqueInk++;
    }
    expect(opaqueInk).toBeGreaterThan(400);
  });

  it('auto-detects dark-mode screenshots and converts white ink into dark PDF ink', () => {
    const w = 240;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // Dark background (#161b22)
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 22;
      rgba[i * 4 + 1] = 27;
      rgba[i * 4 + 2] = 34;
      rgba[i * 4 + 3] = 255;
    }

    // White signature stroke
    drawThickStroke(rgba, w, h, 50, 65, 190, 40, 3, [245, 248, 255]);

    const result = extractSignaturePixels(rgba, w, h, {
      inkColor: 'original',
      autoCrop: true,
    });

    expect(result.detectedDarkBackground).toBe(true);
    expect(result.rgba[3]).toBe(0); // transparent corner

    // Check extracted ink pixel is dark (suitable for white PDFs!)
    let darkInkFound = false;
    for (let i = 0; i < result.rgba.length; i += 4) {
      if (result.rgba[i + 3] > 180 && result.rgba[i] < 80) {
        darkInkFound = true;
        break;
      }
    }
    expect(darkInkFound).toBe(true);
  });

  it('recolors extracted ink cleanly when a preset color is chosen', () => {
    const w = 200;
    const h = 90;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    drawThickStroke(rgba, w, h, 40, 55, 160, 35, 3, [30, 30, 30]);

    const result = extractSignaturePixels(rgba, w, h, {
      inkColor: 'blue',
      autoCrop: true,
    });

    let bluePixels = 0;
    for (let i = 0; i < result.rgba.length; i += 4) {
      if (result.rgba[i + 3] > 200 && result.rgba[i + 2] > result.rgba[i] * 2) {
        bluePixels++;
      }
    }
    expect(bluePixels).toBeGreaterThan(200);
  });
});

describe('clipboard image paste helpers', () => {
  it('extracts an image File from clipboardData.items (e.g. screenshot / Copy Image)', () => {
    const fakePng = { name: 'image.png', type: 'image/png' } as File;
    const found = getImageFileFromClipboardData({
      items: [
        { kind: 'string', type: 'text/html', getAsFile: () => null },
        { kind: 'file', type: 'image/png', getAsFile: () => fakePng },
      ],
    });
    expect(found).toBe(fakePng);
  });

  it('falls back to clipboardData.files when items is empty and supports extension fallback', () => {
    const copiedFile = { name: 'my_signature.webp', type: '' } as File;
    const found = getImageFileFromClipboardData({
      items: [],
      files: [copiedFile],
    });
    expect(found).toBe(copiedFile);
    expect(isImageFile(copiedFile)).toBe(true);
  });

  it('returns null when clipboard contains only non-image text or files', () => {
    const pdfFile = { name: 'contract.pdf', type: 'application/pdf' } as File;
    const found = getImageFileFromClipboardData({
      items: [
        { kind: 'string', type: 'text/plain', getAsFile: () => null },
        { kind: 'file', type: 'application/pdf', getAsFile: () => pdfFile },
      ],
      files: [pdfFile],
    });
    expect(found).toBeNull();
    expect(isImageFile(pdfFile)).toBe(false);
  });

  it('preserves meaningful filenames while ignoring generic clipboard names like image.png', () => {
    expect(deriveSignatureLabelFromFileName('image.png', true)).toBeNull();
    expect(deriveSignatureLabelFromFileName('screenshot 2.png', true)).toBeNull();
    expect(deriveSignatureLabelFromFileName('john_doe-sig.png', true)).toBe('john doe sig');
    expect(deriveSignatureLabelFromFileName('image.png', false)).toBe('image');
  });
});
