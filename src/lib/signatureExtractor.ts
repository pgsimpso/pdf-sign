import type { InkColorPreset } from '../types';
import { buildIntegralImage, clamp, queryBoxSum } from './mathUtils';

export interface ExtractSignatureOptions {
  sensitivity?: number;
  strokeWeight?: number;
  inkColor?: InkColorPreset;
  autoCrop?: boolean;
}

const INK_PALETTES: Record<Exclude<InkColorPreset, 'original'>, [number, number, number]> = {
  black: [15, 23, 42],
  blue: [24, 62, 168],
  navy: [20, 36, 84],
};

const smoothstep = (e0: number, e1: number, x: number) => {
  if (e1 <= e0) return x >= e1 ? 1 : 0;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function extractSignaturePixels(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  options: ExtractSignatureOptions = {}
) {
  const sensitivity = clamp(options.sensitivity ?? 0.55, 0.05, 0.95);
  const strokeWeight = clamp(options.strokeWeight ?? 0.55, 0.05, 0.95);
  const inkColor = options.inkColor ?? 'original';
  const autoCrop = options.autoCrop ?? true;
  const n = w * h;
  if (!n) return { rgba: new Uint8ClampedArray(0), width: 0, height: 0, inkCoverage: 0, detectedDarkBackground: false };

  let transparent = 0, opaque = 0;
  for (let i = 0; i < n; i++) {
    if (src[i * 4 + 3] < 200) transparent++;
    else opaque++;
  }

  const out = new Uint8ClampedArray(n * 4);
  const pal = inkColor === 'original' ? null : INK_PALETTES[inkColor];
  let detectedDarkBackground = false;

  if (transparent > n * 0.15 && opaque > 10) {
    const gamma = 1.45 - strokeWeight * 0.9;
    for (let i = 0; i < n; i++) {
      const idx = i * 4, aNorm = src[idx + 3] / 255;
      if (aNorm < 0.03) continue;
      out[idx] = pal ? pal[0] : src[idx];
      out[idx + 1] = pal ? pal[1] : src[idx + 1];
      out[idx + 2] = pal ? pal[2] : src[idx + 2];
      out[idx + 3] = Math.round(clamp(Math.pow(aNorm, gamma), 0, 1) * 255);
    }
  } else {
    const lum = new Float32Array(n);
    const borderL: number[] = [], borderR: number[] = [], borderG: number[] = [], borderB: number[] = [];
    const margin = clamp(Math.floor(Math.min(w, h) * 0.05), 2, 12);

    for (let y = 0; y < h; y++) {
      const by = y < margin || y >= h - margin;
      for (let x = 0; x < w; x++) {
        const i = y * w + x, idx = i * 4;
        const l = 0.299 * src[idx] + 0.587 * src[idx + 1] + 0.114 * src[idx + 2];
        lum[i] = l;
        if (by || x < margin || x >= w - margin) {
          borderL.push(l); borderR.push(src[idx]); borderG.push(src[idx + 1]); borderB.push(src[idx + 2]);
        }
      }
    }

    const median = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length * 0.5)] ?? 255;
    const borderMedian = median(borderL);
    const [medR, medG, medB] = [median(borderR), median(borderG), median(borderB)];
    detectedDarkBackground = borderMedian < 95;

    const workLum = new Float32Array(n);
    for (let i = 0; i < n; i++) workLum[i] = detectedDarkBackground ? 255 - lum[i] : lum[i];

    const r = clamp(Math.round(Math.min(w, h) * 0.08), 10, 64);
    const intLum1 = buildIntegralImage(workLum, w, h);
    const nonInkMask = new Float32Array(n);
    const nonInkLum = new Float32Array(n);

    for (let y = 0; y < h; y++) {
      const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
      for (let x = 0; x < w; x++) {
        const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
        const coarse = queryBoxSum(intLum1, w, h, x0, y0, x1, y1) / Math.max(1, (x1 - x0) * (y1 - y0));
        const i = y * w + x;
        if (workLum[i] >= coarse * 0.87) { nonInkMask[i] = 1; nonInkLum[i] = workLum[i]; }
      }
    }

    const intMask = buildIntegralImage(nonInkMask, w, h);
    const intBgL = buildIntegralImage(nonInkLum, w, h);
    const inkStrength = new Float32Array(n);
    const bgLumField = new Float32Array(n);
    const hist = new Uint32Array(101);
    const refLum = Math.max(1, borderMedian);
    let candPixels = 0;

    for (let y = 0; y < h; y++) {
      const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
      for (let x = 0; x < w; x++) {
        const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
        const cnt = queryBoxSum(intMask, w, h, x0, y0, x1, y1);
        const i = y * w + x, idx = i * 4;
        const bgL =
          cnt >= 4
            ? queryBoxSum(intBgL, w, h, x0, y0, x1, y1) / cnt
            : Math.max(queryBoxSum(intLum1, w, h, x0, y0, x1, y1) / Math.max(1, (x1 - x0) * (y1 - y0)), detectedDarkBackground ? 255 - borderMedian : borderMedian);
        bgLumField[i] = bgL;
        const scale = detectedDarkBackground ? 1 : bgL / refLum;
        const relDark = clamp((bgL - workLum[i]) / Math.max(bgL, 45), 0, 1);
        const colorDist = Math.hypot(src[idx] - medR * scale, src[idx + 1] - medG * scale, src[idx + 2] - medB * scale) / 441.67;
        const strength = Math.max(relDark, relDark > 0.03 ? colorDist * 0.9 : 0);
        inkStrength[i] = strength;
        if (strength > 0.06) { hist[Math.min(100, Math.round(strength * 100))]++; candPixels++; }
      }
    }

    let inkPeak = 0.55;
    if (candPixels > 15) {
      for (let b = 0, acc = 0; b <= 100; b++) {
        acc += hist[b];
        if (acc >= candPixels * 0.85) { inkPeak = clamp(b / 100, 0.22, 0.95); break; }
      }
    }

    const tLow = clamp(0.24 - sensitivity * 0.19, 0.04, 0.26);
    const tHigh = clamp(Math.max(tLow + 0.08, inkPeak * (1.05 - sensitivity * 0.45)), tLow + 0.08, 0.85);
    const gamma = 1.45 - strokeWeight * 0.95;
    const alphaBuf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (inkStrength[i] > tLow) alphaBuf[i] = clamp(Math.pow(smoothstep(tLow, tHigh, inkStrength[i]), gamma), 0, 1);
    }

    const darken = 0.85 - strokeWeight * 0.2;
    const bgCh = [medR / refLum, medG / refLum, medB / refLum];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, a = alphaBuf[i];
        if (a < 0.04) continue;
        let nb = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if ((dx || dy) && nx >= 0 && nx < w && ny >= 0 && ny < h && alphaBuf[ny * w + nx] > 0.12) nb++;
          }
        }
        if (nb < 2 && !(a > 0.55 && nb >= 1)) continue;

        const idx = i * 4;
        if (pal) {
          const tone = clamp(1 - (1 - inkStrength[i]) * 0.25, 0.72, 1);
          [out[idx], out[idx + 1], out[idx + 2]] = [Math.round(pal[0] * tone), Math.round(pal[1] * tone), Math.round(pal[2] * tone)];
        } else if (detectedDarkBackground) {
          [out[idx], out[idx + 1], out[idx + 2]] = [18, 28, 52];
        } else {
          const denom = Math.max(a, 0.22);
          for (let c = 0; c < 3; c++) {
            out[idx + c] = Math.round(clamp(((src[idx + c] - (1 - a) * bgCh[c] * bgLumField[i]) / denom) * darken, 0, 255));
          }
        }
        out[idx + 3] = Math.round(a * 255);
      }
    }
  }

  let [minX, minY, maxX, maxY, active] = [w, h, -1, -1, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (out[(y * w + x) * 4 + 3] > 24) {
        active++;
        if (x < minX) minX = x; if (y < minY) minY = y;
        if (x > maxX) maxX = x; if (y > maxY) maxY = y;
      }
    }
  }
  const inkCoverage = active / Math.max(1, n);
  if (!autoCrop || maxX < minX || maxY < minY) return { rgba: out, width: w, height: h, inkCoverage, detectedDarkBackground };

  const [cw, ch] = [maxX - minX + 1, maxY - minY + 1];
  const pad = Math.max(6, Math.round(Math.max(cw, ch) * 0.04));
  const [outW, outH] = [cw + pad * 2, ch + pad * 2];
  const cropped = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < ch; y++) {
    const sOff = ((minY + y) * w + minX) * 4;
    cropped.set(out.subarray(sOff, sOff + cw * 4), ((y + pad) * outW + pad) * 4);
  }
  return { rgba: cropped, width: outW, height: outH, inkCoverage, detectedDarkBackground };
}

export async function extractSignatureFromDataUrl(imageDataUrl: string, options: ExtractSignatureOptions = {}) {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const el = Object.assign(new Image(), { onload: () => res(el), onerror: () => rej(new Error('Failed to decode uploaded image.')) });
    el.src = imageDataUrl;
  });
  const scale = Math.min(1, 1400 / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const [w, h] = [Math.max(1, Math.round((img.naturalWidth || img.width) * scale)), Math.max(1, Math.round((img.naturalHeight || img.height) * scale))];
  const src = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const srcCtx = src.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0, w, h);

  const ext = extractSignaturePixels(srcCtx.getImageData(0, 0, w, h).data, w, h, options);
  const out = Object.assign(document.createElement('canvas'), { width: Math.max(1, ext.width), height: Math.max(1, ext.height) });
  out.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(ext.rgba), out.width, out.height), 0, 0);
  return { dataUrl: out.toDataURL('image/png'), width: out.width, height: out.height, inkCoverage: ext.inkCoverage, detectedDarkBackground: ext.detectedDarkBackground };
}

const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif|svg)$/i;
const GENERIC_CLIPBOARD_NAME_RE = /^(image|blob|clipboard|pasted|screenshot)(\s*\d+)?$/i;

export interface ClipboardDataLike {
  items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }> | null;
  files?: ArrayLike<File> | null;
}

export function isImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  return file.type.startsWith('image/') || (!file.type && IMAGE_FILE_EXT_RE.test(file.name));
}

export function getImageFileFromClipboardData(data: ClipboardDataLike | null | undefined): File | null {
  if (!data) return null;
  if (data.items) {
    for (let i = 0; i < data.items.length; i++) {
      const item = data.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file && (item.type.startsWith('image/') || isImageFile(file))) {
          return file;
        }
      }
    }
  }
  if (data.files) {
    for (let i = 0; i < data.files.length; i++) {
      const file = data.files[i];
      if (isImageFile(file)) return file;
    }
  }
  return null;
}

export function deriveSignatureLabelFromFileName(fileName: string, fromClipboard = false): string | null {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!base) return null;
  if (fromClipboard && GENERIC_CLIPBOARD_NAME_RE.test(base)) return null;
  return base.slice(0, 32);
}

export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((res, rej) => {
    const r = Object.assign(new FileReader(), { onload: () => res(String(r.result)), onerror: () => rej(new Error('Failed to read image file.')) });
    r.readAsDataURL(file);
  });
