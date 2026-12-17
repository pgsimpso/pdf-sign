import type { TextToken } from './ocrEngine';

export const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);

export function buildIntegralImage(values: Float32Array, w: number, h: number): Float64Array {
  const s = w + 1;
  const out = new Float64Array((h + 1) * s);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += values[y * w + x];
      out[(y + 1) * s + x + 1] = out[y * s + x + 1] + row;
    }
  }
  return out;
}

export function queryBoxSum(int: Float64Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number) {
  const s = w + 1;
  const [ax, ay, bx, by] = [clamp(x0, 0, w), clamp(y0, 0, h), clamp(x1, 0, w), clamp(y1, 0, h)];
  return int[by * s + bx] - int[ay * s + bx] - int[by * s + ax] + int[ay * s + ax];
}

export interface AdaptiveBinaryPage {
  lum: Float32Array;
  bg: Float32Array;
  darkMask: Uint8Array;
  isDegradedScan: boolean;
}

export function computeAdaptiveBinaryPage(rgba: Uint8ClampedArray, w: number, h: number): AdaptiveBinaryPage {
  const n = w * h;
  const lum = new Float32Array(n);
  let innerSum = 0, innerCount = 0, innerMax = 0;
  const [mx0, mx1, my0, my1] = [Math.floor(w * 0.1), Math.ceil(w * 0.9), Math.floor(h * 0.1), Math.ceil(h * 0.9)];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
      lum[i] = l;
      if (x >= mx0 && x < mx1 && y >= my0 && y < my1) {
        innerSum += l;
        innerCount++;
        if (l > innerMax) innerMax = l;
      }
    }
  }

  const isDegradedScan = (innerCount ? innerSum / innerCount : 255) < 238 || innerMax < 245;
  const r = clamp(Math.round(Math.min(w, h) * 0.025), 10, 32);
  const int = buildIntegralImage(lum, w, h);
  const bg = new Float32Array(n);
  const darkMask = new Uint8Array(n);

  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      const i = y * w + x;
      const localBg = queryBoxSum(int, w, h, x0, y0, x1, y1) / Math.max(1, (x1 - x0) * (y1 - y0));
      bg[i] = localBg;
      const minDrop = isDegradedScan ? Math.max(15, localBg * 0.115) : Math.max(24, localBg * 0.14);
      if (localBg >= 78 && localBg - lum[i] >= minDrop && lum[i] < 220) darkMask[i] = 1;
    }
  }
  return { lum, bg, darkMask, isDegradedScan };
}

export function estimateSkewAngleDeg(darkMask: Uint8Array, w: number, h: number, strictZeroGuard = false): number {
  if (w < 80 || h < 80) return 0;
  const step = Math.max(2, Math.round(Math.min(w, h) / 420));
  const cx = w * 0.5;
  const ptsX: number[] = [], ptsY: number[] = [];
  for (let y = Math.floor(h * 0.06); y < Math.ceil(h * 0.94); y += step) {
    for (let x = Math.floor(w * 0.06); x < Math.ceil(w * 0.94); x += step) {
      if (darkMask[y * w + x]) { ptsX.push(x - cx); ptsY.push(y); }
    }
  }
  if (ptsX.length < 40) return 0;

  const padBins = Math.ceil((w * 0.5 * Math.tan((16 * Math.PI) / 180)) / step) + 10;
  const numBins = Math.ceil(h / step) + padBins * 2;
  const hist = new Int32Array(numBins);
  const score = (deg: number) => {
    hist.fill(0);
    const tanA = Math.tan((deg * Math.PI) / 180);
    for (let i = 0; i < ptsX.length; i++) {
      const b = Math.round((ptsY[i] - ptsX[i] * tanA) / step) + padBins;
      if (b >= 0 && b < numBins) hist[b]++;
    }
    let e = 0;
    for (let b = 0; b < numBins; b++) e += hist[b] * hist[b];
    return e;
  };

  let bestAngle = 0;
  const zeroScore = score(0);
  let bestScore = zeroScore;
  const scan = (a: number, b: number, inc: number) => {
    for (let deg = a; deg <= b; deg += inc) {
      const s = score(deg);
      if (s > bestScore) { bestScore = s; bestAngle = deg; }
    }
  };
  scan(-15, 15.01, 0.75);
  scan(bestAngle - 0.9, bestAngle + 0.91, 0.15);
  scan(bestAngle - 0.2, bestAngle + 0.21, 0.05);
  const minGain = strictZeroGuard ? 1.15 : 1.035;
  return Math.abs(bestAngle) < 0.4 || bestScore < zeroScore * minGain ? 0 : Number(bestAngle.toFixed(2));
}

export function preprocessRgbaForOcr(rgba: Uint8ClampedArray, w: number, h: number) {
  const adaptive = computeAdaptiveBinaryPage(rgba, w, h);
  const skewAngleDeg = estimateSkewAngleDeg(adaptive.darkMask, w, h, !adaptive.isDegradedScan);
  const flat = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const bgVal = adaptive.bg[i];
    const drop = bgVal < 75 ? 0 : Math.max(0, bgVal - adaptive.lum[i]);
    flat[i] = drop < 12 ? 255 : Math.round(clamp(255 - ((drop - 10) / Math.max(38, bgVal * 0.42)) * 255, 0, 255));
  }

  const deskewed = new Uint8Array(w * h);
  const rad = (-skewAngleDeg * Math.PI) / 180;
  const [cosA, sinA, cx, cy, doRot] = [Math.cos(rad), Math.sin(rad), w * 0.5, h * 0.5, Math.abs(skewAngleDeg) >= 0.45];
  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      let v = 255;
      if (!doRot) {
        v = flat[y * w + x];
      } else {
        const dx = x - cx;
        const sx = cx + dx * cosA + dy * sinA;
        const sy = cy - dx * sinA + dy * cosA;
        const [ix, iy] = [Math.floor(sx), Math.floor(sy)];
        if (ix >= 0 && ix < w - 1 && iy >= 0 && iy < h - 1) {
          const [fx, fy, off] = [sx - ix, sy - iy, iy * w + ix];
          v = Math.round(
            flat[off] * (1 - fx) * (1 - fy) + flat[off + 1] * fx * (1 - fy) +
            flat[off + w] * (1 - fx) * fy + flat[off + w + 1] * fx * fy
          );
        }
      }
      deskewed[y * w + x] = v;
    }
  }

  // Erase only long, thin horizontal form rules (>=14% width) in the OCR-only image so Tesseract does not merge rules with adjacent labels
  const minRun = Math.max(120, Math.round(w * 0.14));
  const erase = new Uint8Array(w * h);
  for (let y = 4; y < h - 4; y++) {
    let run = 0;
    let start = 0;
    const rowOff = y * w;
    for (let x = 0; x <= w; x++) {
      const dark = x < w && deskewed[rowOff + x] < 175;
      if (dark) {
        if (!run) start = x;
        run++;
      } else {
        if (run >= minRun) {
          let thinCount = 0;
          for (let xx = start; xx < x; xx++) {
            const above = deskewed[(y - 3) * w + xx] > 215 && deskewed[(y - 4) * w + xx] > 215;
            const below = deskewed[(y + 3) * w + xx] > 215 && deskewed[(y + 4) * w + xx] > 215;
            if (above && below) thinCount++;
          }
          if (thinCount / run >= 0.65) {
            for (let xx = start; xx < x; xx++) {
              const crossingStroke = deskewed[(y - 2) * w + xx] < 185 && deskewed[(y + 2) * w + xx] < 185;
              if (!crossingStroke) erase[rowOff + xx] = 1;
            }
          }
        }
        run = 0;
      }
    }
  }

  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = erase[i] ? 255 : deskewed[i];
    const idx = i * 4;
    out[idx] = out[idx + 1] = out[idx + 2] = v;
    out[idx + 3] = 255;
  }
  return { rgba: out, width: w, height: h, skewAngleDeg, isDegradedScan: adaptive.isDegradedScan };
}

export function unrotateOcrTokens(tokens: TextToken[], skewAngleDeg: number, w: number, h: number): TextToken[] {
  if (Math.abs(skewAngleDeg) < 0.45 || w <= 0 || h <= 0) return tokens;
  const rad = (-skewAngleDeg * Math.PI) / 180;
  const [cosA, sinA, cx, cy] = [Math.cos(rad), Math.sin(rad), w * 0.5, h * 0.5];
  return tokens.map((tok) => {
    const { x, y, width: nw, height: nh } = tok.rect;
    const [dx, dy] = [(x + nw * 0.5) * w - cx, (y + nh * 0.5) * h - cy];
    return {
      ...tok,
      rect: {
        x: clamp((cx + dx * cosA + dy * sinA) / w - nw * 0.5, 0, Math.max(0, 1 - nw)),
        y: clamp((cy - dx * sinA + dy * cosA) / h - nh * 0.5, 0, Math.max(0, 1 - nh)),
        width: nw,
        height: nh,
      },
    };
  });
}
