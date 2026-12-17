import type { InkColorPreset } from '../types';

export interface ExtractSignatureOptions {
  /** 0..1 — higher keeps fainter ink strokes, lower strips more shadow/noise (default 0.55) */
  sensitivity?: number;
  /** 0..1 — controls ink darkness/thickness boost (default 0.55) */
  strokeWeight?: number;
  /** Ink output color mode */
  inkColor?: InkColorPreset;
  /** Whether to auto-crop tightly to the signature bounding box (default true) */
  autoCrop?: boolean;
}

export interface ExtractedPixelsResult {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  inkCoverage: number;
  detectedDarkBackground: boolean;
}

const INK_PALETTES: Record<Exclude<InkColorPreset, 'original'>, [number, number, number]> = {
  black: [15, 23, 42],
  blue: [24, 62, 168],
  navy: [20, 36, 84],
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes a 2D box-average using an integral image in O(width * height).
 */
function buildIntegral(values: Float32Array, width: number, height: number): Float64Array {
  const stride = width + 1;
  const integral = new Float64Array((height + 1) * stride);
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const srcOff = y * width;
    const dstOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += values[srcOff + x];
      integral[dstOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }
  return integral;
}

function queryIntegral(
  integral: Float64Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const stride = width + 1;
  const cx0 = clamp(x0, 0, width);
  const cy0 = clamp(y0, 0, height);
  const cx1 = clamp(x1, 0, width);
  const cy1 = clamp(y1, 0, height);
  return (
    integral[cy1 * stride + cx1] -
    integral[cy0 * stride + cx1] -
    integral[cy1 * stride + cx0] +
    integral[cy0 * stride + cx0]
  );
}

/**
 * Pure pixel-level signature extraction engine:
 * 1. Handles already-transparent PNGs gracefully.
 * 2. Detects light vs dark background automatically from border median.
 * 3. Estimates uneven local paper lighting via 2-pass non-ink masked integral box filter.
 * 4. Separates ink using luminance contrast + chromatic paper-difference (great for blue pen).
 * 5. Produces anti-aliased alpha with un-premultiplied ink color (no white paper halos).
 * 6. Removes isolated dust/specks and tightly auto-crops with balanced padding.
 */
export function extractSignaturePixels(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: ExtractSignatureOptions = {}
): ExtractedPixelsResult {
  const sensitivity = clamp(options.sensitivity ?? 0.55, 0.05, 0.95);
  const strokeWeight = clamp(options.strokeWeight ?? 0.55, 0.05, 0.95);
  const inkColor = options.inkColor ?? 'original';
  const autoCrop = options.autoCrop ?? true;

  const pixelCount = width * height;
  if (pixelCount === 0) {
    return { rgba: new Uint8ClampedArray(0), width: 0, height: 0, inkCoverage: 0, detectedDarkBackground: false };
  }

  // Check if image already has significant transparency
  let transparentCount = 0;
  let opaqueCount = 0;
  for (let i = 0; i < pixelCount; i++) {
    const a = srcRgba[i * 4 + 3];
    if (a < 200) transparentCount++;
    else opaqueCount++;
  }
  const alreadyTransparent = transparentCount > pixelCount * 0.15 && opaqueCount > 10;

  const outRgba = new Uint8ClampedArray(pixelCount * 4);
  let detectedDarkBackground = false;

  if (alreadyTransparent) {
    const gamma = 1.45 - strokeWeight * 0.9; // 0.6..1.4
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const aNorm = srcRgba[idx + 3] / 255;
      if (aNorm < 0.03) continue;
      const adjAlpha = clamp(Math.pow(aNorm, gamma), 0, 1);
      if (inkColor === 'original') {
        outRgba[idx] = srcRgba[idx];
        outRgba[idx + 1] = srcRgba[idx + 1];
        outRgba[idx + 2] = srcRgba[idx + 2];
      } else {
        const [tr, tg, tb] = INK_PALETTES[inkColor];
        outRgba[idx] = tr;
        outRgba[idx + 1] = tg;
        outRgba[idx + 2] = tb;
      }
      outRgba[idx + 3] = Math.round(adjAlpha * 255);
    }
  } else {
    // 1. Luminance array & border sampling to determine dark vs light background
    const lum = new Float32Array(pixelCount);
    const borderSamples: number[] = [];
    const borderMargin = Math.max(2, Math.min(12, Math.floor(Math.min(width, height) * 0.05)));

    for (let y = 0; y < height; y++) {
      const isBorderY = y < borderMargin || y >= height - borderMargin;
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const idx = i * 4;
        const r = srcRgba[idx];
        const g = srcRgba[idx + 1];
        const b = srcRgba[idx + 2];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        lum[i] = l;
        if (isBorderY || x < borderMargin || x >= width - borderMargin) {
          borderSamples.push(l);
        }
      }
    }

    borderSamples.sort((a, b) => a - b);
    const borderMedian = borderSamples[Math.floor(borderSamples.length * 0.5)] ?? 255;
    detectedDarkBackground = borderMedian < 95;

    // Normalize working luminance so paper is always bright and ink is dark
    const workLum = new Float32Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      workLum[i] = detectedDarkBackground ? 255 - lum[i] : lum[i];
    }

    // 2. Two-pass local illumination estimation
    const radius = clamp(Math.round(Math.min(width, height) * 0.08), 10, 64);
    const intLum1 = buildIntegral(workLum, width, height);

    const nonInkMask = new Float32Array(pixelCount);
    const nonInkLum = new Float32Array(pixelCount);
    const nonInkR = new Float32Array(pixelCount);
    const nonInkG = new Float32Array(pixelCount);
    const nonInkB = new Float32Array(pixelCount);

    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height, y + radius + 1);
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width, x + radius + 1);
        const area = (x1 - x0) * (y1 - y0);
        const coarseBg = queryIntegral(intLum1, width, height, x0, y0, x1, y1) / Math.max(1, area);
        const i = y * width + x;
        const wl = workLum[i];
        // Pixel belongs to background paper if it is close to or brighter than local mean
        if (wl >= coarseBg * 0.87) {
          const idx = i * 4;
          nonInkMask[i] = 1;
          nonInkLum[i] = wl;
          nonInkR[i] = srcRgba[idx];
          nonInkG[i] = srcRgba[idx + 1];
          nonInkB[i] = srcRgba[idx + 2];
        }
      }
    }

    const intMask = buildIntegral(nonInkMask, width, height);
    const intBgL = buildIntegral(nonInkLum, width, height);
    const intBgR = buildIntegral(nonInkR, width, height);
    const intBgG = buildIntegral(nonInkG, width, height);
    const intBgB = buildIntegral(nonInkB, width, height);

    // 3. Compute per-pixel ink strength (combining luminance drop + chromatic separation)
    const inkStrength = new Float32Array(pixelCount);
    const bgRField = new Float32Array(pixelCount);
    const bgGField = new Float32Array(pixelCount);
    const bgBField = new Float32Array(pixelCount);

    // Histogram for automatic adaptive threshold refinement
    const hist = new Uint32Array(101);
    let candidateInkPixels = 0;

    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height, y + radius + 1);
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width, x + radius + 1);
        const count = queryIntegral(intMask, width, height, x0, y0, x1, y1);
        const i = y * width + x;
        const idx = i * 4;

        let bgL: number;
        let bgR: number;
        let bgG: number;
        let bgB: number;
        if (count >= 4) {
          bgL = queryIntegral(intBgL, width, height, x0, y0, x1, y1) / count;
          bgR = queryIntegral(intBgR, width, height, x0, y0, x1, y1) / count;
          bgG = queryIntegral(intBgG, width, height, x0, y0, x1, y1) / count;
          bgB = queryIntegral(intBgB, width, height, x0, y0, x1, y1) / count;
        } else {
          const area = (x1 - x0) * (y1 - y0);
          bgL = Math.max(
            queryIntegral(intLum1, width, height, x0, y0, x1, y1) / Math.max(1, area),
            detectedDarkBackground ? 255 - borderMedian : borderMedian
          );
          bgR = detectedDarkBackground ? borderMedian : bgL;
          bgG = bgR;
          bgB = bgR;
        }

        bgRField[i] = bgR;
        bgGField[i] = bgG;
        bgBField[i] = bgB;

        const relDark = clamp((bgL - workLum[i]) / Math.max(bgL, 45), 0, 1);

        // Chromatic distance helps pull blue/green/red pen ink cleanly off warm/gray paper
        const dr = srcRgba[idx] - bgR;
        const dg = srcRgba[idx + 1] - bgG;
        const db = srcRgba[idx + 2] - bgB;
        const colorDist = Math.sqrt(dr * dr + dg * dg + db * db) / 441.67;

        const strength = Math.max(relDark, relDark > 0.03 ? colorDist * 0.9 : 0);
        inkStrength[i] = strength;

        if (strength > 0.06) {
          const bin = Math.min(100, Math.round(strength * 100));
          hist[bin]++;
          candidateInkPixels++;
        }
      }
    }

    // Estimate peak ink intensity (85th percentile among candidate ink pixels)
    let inkPeak = 0.55;
    if (candidateInkPixels > 15) {
      let acc = 0;
      const target = candidateInkPixels * 0.85;
      for (let b = 0; b <= 100; b++) {
        acc += hist[b];
        if (acc >= target) {
          inkPeak = clamp(b / 100, 0.22, 0.95);
          break;
        }
      }
    }

    // Sensitivity maps cleanly: high sensitivity lowers cutoff; low sensitivity raises cutoff
    const tLow = clamp(0.24 - sensitivity * 0.19, 0.04, 0.26);
    const tHigh = clamp(Math.max(tLow + 0.08, inkPeak * (1.05 - sensitivity * 0.45)), tLow + 0.08, 0.85);
    const alphaGamma = 1.45 - strokeWeight * 0.95;

    // 4. Build initial alpha channel
    const alphaBuf = new Float32Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      const s = inkStrength[i];
      if (s <= tLow) continue;
      const rawA = smoothstep(tLow, tHigh, s);
      alphaBuf[i] = clamp(Math.pow(rawA, alphaGamma), 0, 1);
    }

    // 5. Despeckle isolated sensor noise (remove lone pixels with < 2 active neighbors in 3x3)
    const cleanAlpha = new Float32Array(pixelCount);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const a = alphaBuf[i];
        if (a < 0.04) continue;
        let neighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            if (alphaBuf[ny * width + nx] > 0.12) neighbors++;
          }
        }
        // Keep pixel if it has >= 2 neighbors or is very strong ink with >= 1 neighbor
        if (neighbors >= 2 || (a > 0.55 && neighbors >= 1)) {
          cleanAlpha[i] = a;
        }
      }
    }

    // 6. Compose transparent RGBA with un-premultiplied edge color (zero white halo!)
    for (let i = 0; i < pixelCount; i++) {
      const a = cleanAlpha[i];
      if (a < 0.03) continue;
      const idx = i * 4;

      if (inkColor === 'original') {
        if (detectedDarkBackground) {
          // Invert light-on-dark screenshot into dark ink for white PDFs
          outRgba[idx] = 18;
          outRgba[idx + 1] = 28;
          outRgba[idx + 2] = 52;
        } else {
          // Un-blend paper background from edge pixel: C_ink = (C_obs - (1 - a) * C_bg) / a
          const denom = Math.max(a, 0.22);
          const unR = (srcRgba[idx] - (1 - a) * bgRField[i]) / denom;
          const unG = (srcRgba[idx + 1] - (1 - a) * bgGField[i]) / denom;
          const unB = (srcRgba[idx + 2] - (1 - a) * bgBField[i]) / denom;
          // Gently deepen midtones so extracted pen ink looks crisp on white PDFs
          const darken = 0.85 - strokeWeight * 0.2;
          outRgba[idx] = Math.round(clamp(unR * darken, 0, 255));
          outRgba[idx + 1] = Math.round(clamp(unG * darken, 0, 255));
          outRgba[idx + 2] = Math.round(clamp(unB * darken, 0, 255));
        }
      } else {
        const [tr, tg, tb] = INK_PALETTES[inkColor];
        // Slight tonal modulation preserves pen pressure realism
        const tone = clamp(1 - (1 - inkStrength[i]) * 0.25, 0.72, 1.0);
        outRgba[idx] = Math.round(tr * tone);
        outRgba[idx + 1] = Math.round(tg * tone);
        outRgba[idx + 2] = Math.round(tb * tone);
      }

      outRgba[idx + 3] = Math.round(a * 255);
    }
  }

  // 7. Tight auto-crop with clean padding
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let activePixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = outRgba[(y * width + x) * 4 + 3];
      if (a > 24) {
        activePixels++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const inkCoverage = activePixels / Math.max(1, pixelCount);

  if (!autoCrop || maxX < minX || maxY < minY) {
    return {
      rgba: outRgba,
      width,
      height,
      inkCoverage,
      detectedDarkBackground,
    };
  }

  const contentW = maxX - minX + 1;
  const contentH = maxY - minY + 1;
  const pad = Math.max(6, Math.round(Math.max(contentW, contentH) * 0.04));

  const outW = contentW + pad * 2;
  const outH = contentH + pad * 2;
  const cropped = new Uint8ClampedArray(outW * outH * 4);

  for (let y = 0; y < contentH; y++) {
    const srcRowStart = ((minY + y) * width + minX) * 4;
    const dstRowStart = ((y + pad) * outW + pad) * 4;
    cropped.set(outRgba.subarray(srcRowStart, srcRowStart + contentW * 4), dstRowStart);
  }

  return {
    rgba: cropped,
    width: outW,
    height: outH,
    inkCoverage,
    detectedDarkBackground,
  };
}

/**
 * Loads an image File or data URL onto an offscreen canvas (capped to 1400px max side
 * for fast responsive extraction), runs `extractSignaturePixels`, and returns a crisp
 * transparent PNG data URL + cropped dimensions.
 */
export async function extractSignatureFromDataUrl(
  imageDataUrl: string,
  options: ExtractSignatureOptions = {}
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  inkCoverage: number;
  detectedDarkBackground: boolean;
}> {
  const img = await loadImage(imageDataUrl);
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('Could not initialize 2D canvas context.');
  srcCtx.drawImage(img, 0, 0, w, h);

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const extracted = extractSignaturePixels(imgData.data, w, h, options);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, extracted.width);
  outCanvas.height = Math.max(1, extracted.height);
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Could not initialize output canvas context.');
  const outImageData = new ImageData(
    new Uint8ClampedArray(extracted.rgba),
    outCanvas.width,
    outCanvas.height
  );
  outCtx.putImageData(outImageData, 0, 0);

  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    width: outCanvas.width,
    height: outCanvas.height,
    inkCoverage: extracted.inkCoverage,
    detectedDarkBackground: extracted.detectedDarkBackground,
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode uploaded image.'));
    img.src = src;
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}
