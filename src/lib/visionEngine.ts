import type { DetectedField, FieldKind, NormalizedRect } from '../types';
import { classifyCandidate, type CandidateFeatures } from './mlClassifier';
import { inferDateFormatHint } from './dateUtils';
import type { TextToken } from './ocrEngine';
import { clamp, computeAdaptiveBinaryPage, estimateSkewAngleDeg, type AdaptiveBinaryPage } from './scanPreprocessor';

export interface AcroFormCandidate { fieldName: string; fieldType: string; rect: NormalizedRect; hasValue: boolean; }
export interface PageAnalysisInput {
  pageIndex: number; rgba: Uint8ClampedArray; width: number; height: number;
  textTokens: TextToken[]; acroFormFields: AcroFormCandidate[]; detectionThreshold?: number;
}
export interface VisualLine {
  x0: number; x1: number; yCenter: number; y: number; slopeNorm: number; angleDeg: number;
  length: number; solidity: number; aboveInkDensity: number;
}
interface RawCandidate {
  rect: NormalizedRect; baselineY: number; rotation: number; labelText: string; source: DetectedField['source'];
  features: CandidateFeatures; dateFormatHint?: DetectedField['dateFormatHint'];
}
interface CueScores {
  sigCue: number; initialCue: number; dateCue: number; negativeCue: number; partyCue: number;
}
interface LineAnchor {
  phrase: TextToken; position: 'below' | 'left' | 'right' | 'on-line-left'; proximity: number;
  cues: CueScores; labelOverride?: string;
}

const normalizeAngleDeg = (deg: number) => {
  if (!Number.isFinite(deg)) return 0;
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return Math.abs(d) < 0.35 ? 0 : Number(d.toFixed(1));
};
const lineYAtX = (l: VisualLine, nx: number) => clamp(l.yCenter + (nx - 0.5) * l.slopeNorm, 0.01, 0.99);
const alignedBoxForLine = (
  x0: number, x1: number, line: VisualLine, fh: number, baselineRatio: number, w: number, h: number
) => {
  const mx = (x0 + x1) * 0.5;
  const segY = lineYAtX(line, mx);
  const rad = (line.angleDeg * Math.PI) / 180;
  const fw = clamp((x1 - x0) / Math.max(0.5, Math.cos(rad)), 0.036, 0.56);
  const dPx = (baselineRatio - 0.5) * fh * h;
  const cxPx = mx * w + dPx * Math.sin(rad);
  const cyPx = segY * h - dPx * Math.cos(rad);
  const rect: NormalizedRect = {
    x: clamp((cxPx - fw * w * 0.5) / w, 0.01, Math.max(0.01, 0.99 - fw)),
    y: clamp((cyPx - fh * h * 0.5) / h, 0.01, Math.max(0.01, 0.99 - fh)),
    width: fw,
    height: fh,
  };
  return { rect, segY };
};
const hOverlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)) / Math.max(1e-6, Math.min(a1 - a0, b1 - b0));
const rectIoU = (a: NormalizedRect, b: NormalizedRect) => {
  const i = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return i <= 0 ? 0 : i / Math.max(1e-9, a.width * a.height + b.width * b.height - i);
};
const narrowScore = (w: number) => (w >= 0.065 && w <= 0.26 ? 1 : w > 0.26 && w <= 0.34 ? 0.5 : 0.1);
const stripNotes = (s: string) => s.replace(/\([^)]*\)/g, ' ').replace(/[▶►▸>]+/g, ' ').replace(/\s+/g, ' ').trim();

function measureInk(
  adaptive: AdaptiveBinaryPage, w: number, h: number, x0N: number, x1N: number,
  topAt: (nx: number) => number, botAt: (nx: number) => number, maxStepsY = 40
) {
  if (w <= 0 || h <= 0) return 0;
  const x0 = clamp(Math.floor(x0N * w), 0, w - 1);
  const x1 = clamp(Math.ceil(x1N * w), x0 + 1, w);
  const stepX = Math.max(1, Math.floor((x1 - x0) / 140));
  let dark = 0, total = 0;
  for (let x = x0; x < x1; x += stepX) {
    const nx = x / w;
    const y0 = clamp(Math.floor(topAt(nx) * h), 0, h - 1);
    const y1 = clamp(Math.ceil(botAt(nx) * h), y0 + 1, h);
    const stepY = Math.max(1, Math.floor((y1 - y0) / maxStepsY));
    for (let y = y0; y < y1; y += stepY) {
      if (adaptive.darkMask[y * w + x]) dark++;
      total++;
    }
  }
  return total ? dark / total : 0;
}

const measureRectInk = (ad: AdaptiveBinaryPage, w: number, h: number, r: NormalizedRect) =>
  measureInk(ad, w, h, r.x, r.x + r.width, () => r.y, () => r.y + r.height);

function refineVisualLineAngle(
  ad: AdaptiveBinaryPage, w: number, h: number,
  x0Px: number, x1Px: number, yMidPx: number, baseDeg: number, thickPx: number
): { angleDeg: number; yMidPx: number } {
  const lenPx = x1Px - x0Px;
  if (lenPx < 36) return { angleDeg: normalizeAngleDeg(baseDeg), yMidPx };

  const mx = (x0Px + x1Px) * 0.5;
  const maxDelta = clamp(Math.max(3.5, (180 / Math.PI) * Math.atan(10 / lenPx)), 3.5, 6.0);
  const halfBand = clamp(Math.ceil(lenPx * 0.5 * Math.tan((maxDelta * Math.PI) / 180)) + Math.max(4, Math.ceil(thickPx)), 6, 36);
  const stepX = Math.max(1, Math.floor(lenPx / 260));
  const baseTan = Math.tan((baseDeg * Math.PI) / 180);

  const ptsDx: number[] = [], ptsDy: number[] = [], ptsW: number[] = [];
  for (let x = Math.max(0, Math.floor(x0Px)); x <= Math.min(w - 1, Math.ceil(x1Px)); x += stepX) {
    const dx = x - mx;
    const yBase = yMidPx + dx * baseTan;
    const yMin = Math.max(0, Math.floor(yBase - halfBand));
    const yMax = Math.min(h - 1, Math.ceil(yBase + halfBand));
    for (let y = yMin; y <= yMax; y++) {
      const idx = y * w + x;
      if (ad.darkMask[idx] === 1) {
        ptsDx.push(dx);
        ptsDy.push(y - yMidPx);
        ptsW.push(clamp((ad.bg[idx] - ad.lum[idx]) / 64, 0.25, 1.5));
      }
    }
  }
  if (ptsDx.length < 16) return { angleDeg: normalizeAngleDeg(baseDeg), yMidPx };

  const maxOffset = Math.max(5, Math.ceil(thickPx * 0.9) + 2);
  const binPad = maxOffset + 2;
  const numBins = binPad * 2 + 1;
  const hist = new Float32Array(numBins);

  const evalAngle = (deg: number) => {
    hist.fill(0);
    const tanA = Math.tan((deg * Math.PI) / 180);
    for (let i = 0; i < ptsDx.length; i++) {
      const b = Math.round(ptsDy[i] - ptsDx[i] * tanA) + binPad;
      if (b >= 0 && b < numBins) hist[b] += ptsW[i];
    }
    let peak = -1, peakOff = 0;
    for (let b = 2; b < numBins - 2; b++) {
      const v = 0.5 * hist[b - 1] + hist[b] + 0.5 * hist[b + 1];
      const off = b - binPad;
      if (v > peak || (v === peak && Math.abs(off) < Math.abs(peakOff))) {
        peak = v;
        peakOff = off;
      }
    }
    return { peak, peakOff };
  };

  const baseEval = evalAngle(baseDeg);
  let bestDeg = baseDeg, bestPeak = baseEval.peak, bestOff = baseEval.peakOff;
  const scan = (a: number, b: number, inc: number) => {
    for (let deg = a; deg <= b; deg += inc) {
      const res = evalAngle(deg);
      if (res.peak > bestPeak) {
        bestPeak = res.peak;
        bestDeg = deg;
        bestOff = res.peakOff;
      }
    }
  };
  scan(baseDeg - maxDelta, baseDeg + maxDelta + 0.001, 0.25);
  scan(bestDeg - 0.35, bestDeg + 0.351, 0.05);

  const acceptRefined = bestPeak >= baseEval.peak * 1.015;
  let finalDeg = acceptRefined ? bestDeg : baseDeg;
  const finalOff = acceptRefined ? bestOff : baseEval.peakOff;
  if (Math.abs(baseDeg) < 0.35 && Math.abs(finalDeg) < 0.35) finalDeg = 0;
  return { angleDeg: normalizeAngleDeg(finalDeg), yMidPx: yMidPx + finalOff };
}

function findAngledLineNearLabel(
  ad: AdaptiveBinaryPage, w: number, h: number, p: TextToken, isDate: boolean
): VisualLine | null {
  const isLeftLabel = p.text.trim().endsWith(':');
  const rx0 = isLeftLabel ? p.rect.x + p.rect.width + 0.004 : Math.max(0.02, p.rect.x - 0.04);
  const rx1 = isLeftLabel
    ? Math.min(0.98, rx0 + (isDate ? 0.30 : 0.48))
    : Math.min(0.98, p.rect.x + Math.max(isDate ? 0.28 : 0.48, p.rect.width + 0.16));
  const ry0 = Math.max(0.02, p.rect.y - (isLeftLabel ? 0.09 : 0.12));
  const ry1 = Math.min(0.98, p.rect.y + (isLeftLabel ? 0.10 : 0.04));
  const [ix0, ix1] = [Math.floor(rx0 * w), Math.ceil(rx1 * w)];
  const [iy0, iy1] = [Math.floor(ry0 * h), Math.ceil(ry1 * h)];
  if (ix1 - ix0 < 40 || iy1 - iy0 < 16) return null;

  const [ex0, ex1] = [Math.floor(p.rect.x * w) - 2, Math.ceil((p.rect.x + p.rect.width) * w) + 2];
  const [ey0, ey1] = [Math.floor(p.rect.y * h) - 2, Math.ceil((p.rect.y + p.rect.height) * h) + 2];
  const mx = (ix0 + ix1) * 0.5, my = (iy0 + iy1) * 0.5;
  const stepX = Math.max(1, Math.floor((ix1 - ix0) / 240));
  const ptsDx: number[] = [], ptsDy: number[] = [];

  for (let y = iy0; y < iy1; y++) {
    for (let x = ix0; x < ix1; x += stepX) {
      if (x >= ex0 && x <= ex1 && y >= ey0 && y <= ey1) continue;
      if (ad.darkMask[y * w + x] === 1) { ptsDx.push(x - mx); ptsDy.push(y - my); }
    }
  }
  if (ptsDx.length < 30) return null;

  const maxSpan = Math.ceil((iy1 - iy0) * 0.5 + (ix1 - ix0) * 0.5 * Math.tan((26 * Math.PI) / 180)) + 8;
  const numBins = maxSpan * 2 + 1;
  const hist = new Int32Array(numBins);

  const score = (deg: number) => {
    hist.fill(0);
    const tanA = Math.tan((deg * Math.PI) / 180);
    for (let i = 0; i < ptsDx.length; i++) {
      const b = Math.round(ptsDy[i] - ptsDx[i] * tanA) + maxSpan;
      if (b >= 0 && b < numBins) hist[b]++;
    }
    let best = 0, bestOff = 0;
    for (let b = 1; b < numBins - 1; b++) {
      const v = hist[b - 1] + hist[b] + hist[b + 1];
      if (v > best) { best = v; bestOff = b - maxSpan; }
    }
    return { best, bestOff };
  };

  let bestDeg = 0, bestScore = 0, bestOff = 0;
  const scan = (a: number, b: number, inc: number) => {
    for (let deg = a; deg <= b; deg += inc) {
      const r = score(deg);
      if (r.best > bestScore) { bestScore = r.best; bestDeg = deg; bestOff = r.bestOff; }
    }
  };
  scan(-25, 25.01, 1.0);
  scan(bestDeg - 1.2, bestDeg + 1.21, 0.2);

  const tanA = Math.tan((bestDeg * Math.PI) / 180);
  const maxGap = Math.max(3, Math.round(w * (ad.isDegradedScan ? 0.008 : 0.005)));
  const minPx = Math.max(24, Math.round(w * 0.065));
  let curStart = 0, curLast = 0, curDark = 0, inRun = false;
  let runX0 = 0, runX1 = 0, runDark = 0;
  const commit = (s: number, e: number, d: number) => {
    if (e - s + 1 > runX1 - runX0 + 1) { runX0 = s; runX1 = e; runDark = d; }
  };

  for (let x = ix0; x <= ix1; x++) {
    const ys = Math.round(my + bestOff + (x - mx) * tanA);
    const inLabel = x >= ex0 && x <= ex1 && ys >= ey0 && ys <= ey1;
    const hit = !inLabel && ys >= 1 && ys < h - 1 &&
      (ad.darkMask[ys * w + x] === 1 || ad.darkMask[(ys - 1) * w + x] === 1 || ad.darkMask[(ys + 1) * w + x] === 1);
    if (hit) {
      if (!inRun) { inRun = true; curStart = x; curDark = 1; } else curDark++;
      curLast = x;
    } else if (inRun && x - curLast > maxGap) {
      commit(curStart, curLast, curDark);
      inRun = false;
    }
  }
  if (inRun) commit(curStart, curLast, curDark);

  const runLen = runX1 - runX0 + 1;
  const sol = runDark / Math.max(1, runLen);
  if (runLen < minPx || sol < 0.55) return null;

  const thickCheckOff = Math.max(6, Math.round(h * 0.008));
  let outsideDark = 0, outsideTotal = 0;
  for (let x = runX0; x <= runX1; x += Math.max(1, Math.floor(runLen / 80))) {
    const ys = Math.round(my + bestOff + (x - mx) * tanA);
    for (const dy of [-thickCheckOff, thickCheckOff]) {
      const yy = ys + dy;
      if (yy >= 0 && yy < h) {
        if (ad.darkMask[yy * w + x] === 1) outsideDark++;
        outsideTotal++;
      }
    }
  }
  if (outsideTotal > 0 && outsideDark / outsideTotal > 0.35) return null;

  const midX = (runX0 + runX1) * 0.5;
  const initYMid = my + bestOff + (midX - mx) * tanA;
  const refined = refineVisualLineAngle(ad, w, h, runX0, runX1, initYMid, bestDeg, 3);
  const [x0, x1] = [runX0 / w, runX1 / w];
  const length = x1 - x0;
  const lineSlopeNorm = Math.tan((refined.angleDeg * Math.PI) / 180) * (w / Math.max(1, h));
  const y = clamp(refined.yMidPx / h, 0.01, 0.99);
  const yCenter = y - ((x0 + x1) * 0.5 - 0.5) * lineSlopeNorm;
  const aboveInkDensity = measureInk(
    ad, w, h, x0 + length * 0.06, x1 - length * 0.06,
    (nx) => Math.max(0, yCenter + (nx - 0.5) * lineSlopeNorm - 0.032),
    (nx) => Math.max(0.004, yCenter + (nx - 0.5) * lineSlopeNorm - 0.006),
    20
  );
  return { x0, x1, yCenter, y, slopeNorm: lineSlopeNorm, angleDeg: refined.angleDeg, length, solidity: clamp(sol, 0, 1), aboveInkDensity };
}

export function detectVisualLines(
  rgba: Uint8ClampedArray, w: number, h: number,
  precomputed?: { adaptive: AdaptiveBinaryPage; skewAngleDeg: number }
): VisualLine[] {
  if (w < 40 || h < 40 || !rgba.length) return [];
  const ad = precomputed?.adaptive ?? computeAdaptiveBinaryPage(rgba, w, h);
  const skew = precomputed?.skewAngleDeg ?? estimateSkewAngleDeg(ad.darkMask, w, h, !ad.isDegradedScan);
  const tanA = Math.tan((skew * Math.PI) / 180);
  const slopeNorm = tanA * (w / Math.max(1, h));
  // Detect down to 3.2% page width so short initial lines & initial boxes are captured cleanly
  const [minPx, maxPx] = [Math.max(14, Math.round(w * 0.032)), Math.round(w * 0.94)];
  const maxGap = Math.max(2, Math.round(w * (ad.isDegradedScan ? 0.007 : 0.004)));
  const minSol = ad.isDegradedScan ? 0.40 : 0.46;
  const { darkMask, isDegradedScan } = ad;

  const runs: Array<{ y: number; x0: number; x1: number; d: number }> = [];
  const push = (y: number, x0: number, x1: number, d: number) => {
    const len = x1 - x0 + 1;
    if (len >= minPx && len <= maxPx && d / len >= minSol) runs.push({ y, x0, x1, d });
  };

  for (let y0 = Math.floor(h * 0.03); y0 < Math.ceil(h * 0.985); y0++) {
    let inRun = false, start = 0, last = 0, d = 0;
    for (let x = Math.floor(w * 0.02); x < Math.ceil(w * 0.98); x++) {
      const ys = Math.round(y0 + (x - w * 0.5) * tanA);
      const dark = ys >= 0 && ys < h && (darkMask[ys * w + x] === 1 ||
        ((isDegradedScan || Math.abs(skew) >= 0.4) && ((ys > 0 && darkMask[(ys - 1) * w + x] === 1) || (ys + 1 < h && darkMask[(ys + 1) * w + x] === 1))));
      if (dark) {
        if (!inRun) { inRun = true; start = x; d = 1; } else d++;
        last = x;
      } else if (inRun && x - last > maxGap) { push(y0, start, last, d); inRun = false; }
    }
    if (inRun) push(y0, start, last, d);
  }

  const clusters: Array<{ x0: number; x1: number; yMin: number; yMax: number; sol: number; rows: number }> = [];
  for (const r of runs) {
    let hit: (typeof clusters)[number] | null = null;
    for (let i = clusters.length - 1; i >= 0 && r.y - clusters[i].yMax <= 3; i--) {
      if (hOverlap(r.x0, r.x1, clusters[i].x0, clusters[i].x1) >= 0.7) { hit = clusters[i]; break; }
    }
    const sol = r.d / Math.max(1, r.x1 - r.x0 + 1);
    if (hit) { hit.x0 = Math.min(hit.x0, r.x0); hit.x1 = Math.max(hit.x1, r.x1); hit.yMax = r.y; hit.sol += sol; hit.rows++; }
    else clusters.push({ x0: r.x0, x1: r.x1, yMin: r.y, yMax: r.y, sol, rows: 1 });
  }

  const maxThick = Math.max(isDegradedScan ? 12 : 6, Math.round(h * (isDegradedScan ? 0.015 : 0.008)));
  const lines: VisualLine[] = [];
  for (const c of clusters) {
    const thick = c.yMax - c.yMin + 1;
    const [x0, x1] = [c.x0 / w, c.x1 / w];
    const length = x1 - x0;
    if (thick > maxThick || length < 0.032 || length > 0.94) continue;
    const initYCenter = (c.yMin + c.yMax) / 2 / h;
    const initYMidPx = clamp(initYCenter + ((x0 + x1) * 0.5 - 0.5) * slopeNorm, 0.01, 0.99) * h;
    const refined = refineVisualLineAngle(ad, w, h, c.x0, c.x1, initYMidPx, skew, thick);
    const lineSlopeNorm = Math.tan((refined.angleDeg * Math.PI) / 180) * (w / Math.max(1, h));
    const y = clamp(refined.yMidPx / h, 0.01, 0.99);
    const yCenter = y - ((x0 + x1) * 0.5 - 0.5) * lineSlopeNorm;
    const clearance = Math.max(0.005, (thick + 2) / h);
    const aboveInkDensity = measureInk(
      ad, w, h, x0 + length * 0.06, x1 - length * 0.06,
      (nx) => Math.max(0, yCenter + (nx - 0.5) * lineSlopeNorm - 0.028),
      (nx) => Math.max(0.004, yCenter + (nx - 0.5) * lineSlopeNorm - clearance),
      20
    );
    lines.push({
      x0, x1, yCenter, y, slopeNorm: lineSlopeNorm, angleDeg: refined.angleDeg,
      length, solidity: clamp(c.sol / Math.max(1, c.rows), 0, 1),
      aboveInkDensity,
    });
  }
  return lines;
}

const MERGE_STOP_END_RE = /\b(initials?|signature|dated|time)\s*:?$/i;
const MERGE_REPEAT_LABEL_RE = /^(initials?|date|buyer|seller|lessor|lessee|landlord|tenant)$/i;

function preprocessTokens(tokens: TextToken[], ad: AdaptiveBinaryPage, w: number, h: number, slopeNorm: number, pageSkewDeg: number) {
  const clean: TextToken[] = [];
  const uLines: VisualLine[] = [];

  for (const tok of tokens) {
    const raw = tok.text;
    if (!raw?.trim()) continue;
    const total = Math.max(1, raw.length), re = /_{3,}/g;
    let m: RegExpExecArray | null, last = 0;
    const tokDeg = normalizeAngleDeg(tok.angleDeg ?? (tok.source === 'ocr' ? pageSkewDeg : 0));
    const tokSlope = Math.tan((tokDeg * Math.PI) / 180) * (w / Math.max(1, h));
    const add = (a: number, b: number) => {
      const sub = raw.slice(a, b).trim();
      if (sub) clean.push({ text: sub, source: tok.source, angleDeg: tok.angleDeg, rect: { x: tok.rect.x + (a / total) * tok.rect.width, y: tok.rect.y, width: Math.max(0.005, ((b - a) / total) * tok.rect.width), height: tok.rect.height } });
    };
    while ((m = re.exec(raw)) !== null) {
      add(last, m.index);
      const uX0 = tok.rect.x + (m.index / total) * tok.rect.width;
      const uX1 = tok.rect.x + ((m.index + m[0].length) / total) * tok.rect.width;
      const uY = tok.rect.y + tok.rect.height * 0.9, uLen = uX1 - uX0;
      if (uLen >= 0.032 && uLen <= 0.72) {
        uLines.push({
          x0: uX0, x1: uX1, yCenter: uY - ((uX0 + uX1) * 0.5 - 0.5) * tokSlope, y: uY, slopeNorm: tokSlope, angleDeg: tokDeg, length: uLen, solidity: 0.85,
          aboveInkDensity: measureRectInk(ad, w, h, { x: uX0 + uLen * 0.05, y: Math.max(0, uY - 0.026), width: uLen * 0.9, height: 0.02 }),
        });
      }
      last = m.index + m[0].length;
    }
    if (last === 0) clean.push({ text: raw.trim(), rect: tok.rect, source: tok.source, angleDeg: tok.angleDeg });
    else add(last, raw.length);
  }

  const unskewY = (r: NormalizedRect) => r.y + r.height * 0.5 - (r.x + r.width * 0.5 - 0.5) * slopeNorm;
  clean.sort((a, b) => (Math.abs(unskewY(a.rect) - unskewY(b.rect)) > 0.011 ? unskewY(a.rect) - unskewY(b.rect) : a.rect.x - b.rect.x));

  const phrases: TextToken[] = [];
  for (const t of clean) {
    const p = phrases[phrases.length - 1];
    const sameRow = p && Math.abs(unskewY(t.rect) - unskewY(p.rect)) <= Math.max(0.012, Math.max(t.rect.height, p.rect.height) * 0.8);
    const gap = p ? t.rect.x - (p.rect.x + p.rect.width) : 999;
    const stopRepeat = Boolean(
      p && (
        (MERGE_REPEAT_LABEL_RE.test(p.text.trim()) && MERGE_REPEAT_LABEL_RE.test(t.text.trim()) && p.text.trim().toLowerCase() === t.text.trim().toLowerCase()) ||
        (MERGE_STOP_END_RE.test(p.text.trim()) && gap > 0.008 && !/^(\(?mm|\/|of|here|only|if|to|or|for|by)/i.test(t.text.trim()))
      )
    );
    if (sameRow && !stopRepeat && gap >= -0.008 && gap <= (p.text.trim().endsWith(':') ? 0.011 : 0.024)) {
      const x0 = Math.min(p.rect.x, t.rect.x), y0 = Math.min(p.rect.y, t.rect.y);
      const joiner = p.source === 'pdf-text' && t.source === 'pdf-text' && gap <= 0.0015 && !p.text.endsWith(' ') && !t.text.startsWith(' ') ? '' : ' ';
      p.text = `${p.text}${joiner}${t.text}`.replace(/\s+/g, ' ').trim();
      p.rect = { x: x0, y: y0, width: Math.max(p.rect.x + p.rect.width, t.rect.x + t.rect.width) - x0, height: Math.max(p.rect.y + p.rect.height, t.rect.y + t.rect.height) - y0 };
      if (!p.angleDeg && t.angleDeg) p.angleDeg = t.angleDeg;
    } else phrases.push({ text: t.text, rect: { ...t.rect }, source: t.source, angleDeg: t.angleDeg });
  }
  return { phrases, uLines };
}

const STRONG_SIG_RE = /(\b|buyer'?s?|seller'?s?|tenant'?s?|landlord'?s?|patient'?s?)(s[il1!]gnatur[eaoc]s?|s[il1!]gn\s+here|s[il1!]gned\s*by|witnessed(\s*by)?|authorized\s+s[il1!]g|s[il1!]gner|e-?s[il1!]gnatures?|counters[il1!]gnature|co-?s[il1!]gner|(applicant|co-?applicant|employee'?s?|spouse'?s?|client|customer|witness|tenant|landlord|buyer|seller|purchaser|parent\/?guardian|patient|surrogate|provider|guarantor|resident|representative)\s+s[il1!]g|s[il1!]gnature\s+of\s+(seller|buyer|purchaser|tenant|landlord|patient|witness|applicant))\b/i;
const MEDIUM_SIG_RE = /^(by\s*:|(signed|sign|authorized\s+representative)\s*:?)$/i;
const PARTY_SIG_RE = /^(buyer|seller|purchaser|lessor|lessee|landlord|tenant|resident|borrower|co-?borrower|guarantor|witness|applicant|co-?applicant|patient|surrogate|provider|escrow\s+agent|lessor'?s?\s+agent|lessee'?s?\s+agent)\s*[¹²³\d]?\s*:?$/i;
const STRONG_INIT_RE = /(\b|buyer'?s?|seller'?s?|tenant'?s?|landlord'?s?|patient'?s?)(in[il1!]t{1,2}[il1!][aei][il1!]s?|in[il1!]t{1,2}[il1!][ae]led\s+for\s+id\w*|in[il1!]t{1,2}[il1!][ae]l\s+(here|only|each|one|below|\/?\s*date)|buyer'?s?\s*in[il1!]t|seller'?s?\s*in[il1!]t|tenant'?s?\s*in[il1!]t|landlord'?s?\s*in[il1!]t|patient'?s?\s*in[il1!]t|lessor'?s?\s*in[il1!]t|lessee'?s?\s*in[il1!]t|participant'?s?\s*in[il1!]t)\b/i;
const MEDIUM_INIT_RE = /^(init\.?|in[il1!]t\.?|in[il1!]t[il1!][ae]l)\s*:?$/i;
const NEG_INIT_RE = /\b(initial\s+(escrow|term|deposit|payment|fee|rent|period|rate|disclosure|loan|balance|offer|notice|inspection|application|charge|cost|assessment|investment|premium|contribution|consultation|visit)|initials\s+are\s+for|midd[il1!]e\s+in[il1!]t[il1!]al)\b/i;
const STRONG_DATE_RE = /\b(dat[eo]\s+s[il1!]gned|s[il1!]gning\s+dat[eo]|s[il1!]gnature\s+dat[eo]|dat[eo]\s+of\s+s[il1!]gnature|today'?s\s+dat[eo])\b|^dated\s*[:;]?$/i;
const PLAIN_DATE_RE = /^\(?dat[eo]\)?(\s*\/\s*time)?\s*:?[\s▶►>]*(\(?(mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd)\)?)?$/i;
const NEG_DATE_RE = /\b(date\s+of\s+birth|birth\s+date|dob|first\s+date\s+of\s+employment|trip\s+date|lease\s+(start|end)\s+date|expiration\s+date|due\s+date|invoice\s+date|hire\s+date|start\s+date|end\s+date|issue\s+date|effective\s+date|date\s+purchased|date\s+of\s+last\s+service|closing\s+date|time\s+reference\s+date|disbursement\s+date|date\s+issued|date\s+the\s+contents)\b/i;
const NEG_SIG_RE = /\b(print(ed)?\s+name|name\s*\(?print(ed)?\)?|typed\s+name|student\s+name|signatory\s+attests|signature\s+of\s+taxpayer|title|print\s+name\(?s?\)?\s+only)\b/i;
const NEG_OTHER_RE = /\b(name\s*\(print\)|full\s+name|your\s+name|position|role|company|organization|employer'?s?\s+name|employer\s+identification|address|street|city|state|zip|postal|e-?mail|phone|telephone|mobile|fax|facsimile|ssn|social\s+security|tax\s+id|ein|account\s+no|license|expiry|termination\s+date|year\s+or\s+period|page\s+\d|property\s+identifier|broker\s+firm|associate'?s?\s+name|team\s+name)\b/i;
const BLOCK_HDR_RE = /\b(in\s+witness\s+whereof|agreed\s+and\s+accepted|acknowledged\s+and\s+agreed|acknowledgment\s+of\s+(seller|buyer)|signatures?|execution|executed\s+the|signed\s+this|authorized\s+signatories|acceptance|consent|certification\s+of\s+accuracy|confirm\s+receipt|sign\s+here|step\s+5)\b/i;
const DO_NOT_SIGN_RE = /\b(do\s+not\s+sign|print\s+name\(?s?\)?\s+only)\b/i;
const CONDITIONAL_SIGN_WARN_RE = /\bdo\s+not\s+sign\b[^.?!]{0,48}\b(unless|until|without|before|if\s+|in\s+blank|blank)\b/i;
const isDoNotSignNotice = (text: string) => DO_NOT_SIGN_RE.test(text) && !CONDITIONAL_SIGN_WARN_RE.test(text);
const FILLED_DATE_RE = /\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4})\b/i;

function scoreCues(label: string): CueScores {
  const raw = label.trim(), core = stripNotes(raw);
  if (!raw) return { sigCue: 0, initialCue: 0, dateCue: 0, negativeCue: 0, partyCue: 0 };

  let sigCue = /^[xX]\s*:?$/.test(core) ? 0.68 : 0;
  if (STRONG_SIG_RE.test(core)) sigCue = Math.max(sigCue, 0.96);
  else if (MEDIUM_SIG_RE.test(core)) sigCue = Math.max(sigCue, 0.72);

  let initialCue = 0;
  const initDisallowed = NEG_INIT_RE.test(raw);
  if (!initDisallowed) {
    const rawHasParenInit = /\(in[il1!]t[il1!]al(\s+only\s+if\s+\w+|\s+here)?\)/i.test(raw);
    if (rawHasParenInit) initialCue = 0.96;
    else if (STRONG_INIT_RE.test(core) && core.length <= 54) initialCue = 0.96;
    else if (MEDIUM_INIT_RE.test(core)) initialCue = 0.90;
  }

  let dateCue = STRONG_DATE_RE.test(core) ? 0.96 : PLAIN_DATE_RE.test(core) ? 0.94 : /\bdat[eo]\b/i.test(core) && core.length <= 28 ? 0.78 : 0;
  if (initialCue >= 0.85) dateCue = Math.min(dateCue, 0.2);

  const partyCue = PARTY_SIG_RE.test(core) && sigCue < 0.85 && initialCue < 0.7 ? 0.86 : 0;

  let negativeCue = 0;
  if (NEG_DATE_RE.test(raw)) { negativeCue = 0.96; dateCue = 0.05; }
  else if (NEG_SIG_RE.test(core) || NEG_SIG_RE.test(raw) || isDoNotSignNotice(raw)) { negativeCue = 0.96; sigCue = 0.05; }
  else if (initDisallowed) { negativeCue = 0.92; initialCue = 0; }
  else if ((NEG_OTHER_RE.test(core) || NEG_OTHER_RE.test(raw)) && sigCue < 0.85 && dateCue < 0.85 && initialCue < 0.85) negativeCue = 0.95;

  if (core.length > 54 && initialCue < 0.85) { sigCue *= 0.2; dateCue *= 0.2; negativeCue = Math.max(negativeCue, 0.8); }
  return { sigCue, initialCue, dateCue, negativeCue, partyCue };
}

function hasFilledText(rect: NormalizedRect, baseY: number, phrases: TextToken[], ignore: Set<TextToken>, line?: VisualLine) {
  return phrases.some((p) => {
    if (ignore.has(p)) return false;
    const t = p.text.trim();
    if (!t || /^[xX*_\-:()[\]/.▶►▸>|]+$/.test(t) || (p.source === 'ocr' && t.replace(/[^a-zA-Z0-9]/g, '').length <= 2)) return false;
    const cx = p.rect.x + p.rect.width / 2, cy = p.rect.y + p.rect.height / 2;
    if (cx < rect.x + 0.01 || cx > rect.x + rect.width - 0.008) return false;
    const ly = line ? lineYAtX(line, cx) : baseY;
    return cy >= Math.max(0, ly - 0.017) && cy <= ly - 0.004 &&
      !/^(mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd|\(?sign\s*here\)?|\(?signature\)?|\(?date\)?|\(?initials?\)?|u\.?s\.?\s*person)$/i.test(t);
  });
}

function findAnchors(line: VisualLine, phrases: TextToken[]) {
  const anchors: LineAnchor[] = [];
  let hasX = false;
  for (const p of phrases) {
    const px0 = p.rect.x, px1 = px0 + p.rect.width, pyC = p.rect.y + p.rect.height * 0.5;
    const localY = lineYAtX(line, clamp((px0 + px1) * 0.5, line.x0, line.x1));
    const trimmed = p.text.trim();
    if (/^[xX]\s*:?$/.test(trimmed) && Math.abs(pyC - (lineYAtX(line, line.x0) - 0.008)) < 0.025 && px0 >= line.x0 - 0.045 && px1 <= line.x0 + 0.045) hasX = true;
    if (/^sign(\s+here)?$/i.test(trimmed) && px0 < 0.14) continue;
    const cues = scoreCues(p.text);
    const maxCue = Math.max(cues.sigCue, cues.initialCue, cues.dateCue, cues.partyCue, cues.negativeCue * 0.85);
    if (maxCue < 0.45) continue;
    // Short lines (< 6.2% width) are only valid for initials (not full signatures or random dashes)
    if (line.length < 0.062 && cues.initialCue < 0.70) continue;

    const midTopY = p.rect.y + Math.abs(line.slopeNorm) * p.rect.width * 0.5;
    const dyBelow = midTopY - localY;
    const isFullBorder = line.length > 0.78 && cues.initialCue >= 0.7;
    if (!isFullBorder && dyBelow >= -0.006 && dyBelow <= 0.034 && line.aboveInkDensity <= 0.16 && px0 >= line.x0 - 0.03 && px0 <= line.x1 - 0.008 &&
        (hOverlap(line.x0 - 0.018, line.x1 + 0.018, px0, px1) > 0.2 || px1 <= line.x1 + 0.045)) {
      anchors.push({ phrase: p, position: 'below', proximity: clamp(1 - Math.max(0, dyBelow) / 0.036, 0, 1), cues });
    } else if (line.x0 - px1 >= -0.015 && line.x0 - px1 <= 0.095 && Math.abs(pyC - (lineYAtX(line, line.x0) - 0.005)) <= 0.024) {
      anchors.push({ phrase: p, position: 'left', proximity: clamp(1 - Math.max(0, line.x0 - px1) / 0.098, 0, 1), cues });
    } else if (cues.initialCue >= 0.72 && line.length <= 0.18 && px0 - line.x1 >= -0.012 && px0 - line.x1 <= 0.055 && Math.abs(pyC - (lineYAtX(line, line.x1) - 0.005)) <= 0.025) {
      anchors.push({ phrase: p, position: 'right', proximity: clamp(1 - Math.max(0, px0 - line.x1) / 0.06, 0, 1), cues });
    } else {
      const dyOn = localY - (p.rect.y + p.rect.height);
      if (line.length >= 0.48 && dyOn >= -0.004 && dyOn <= 0.032 && px0 >= line.x0 - 0.01 && px1 <= line.x1 - 0.065 &&
          Math.max(cues.sigCue, cues.dateCue, cues.initialCue) >= 0.72 && cues.negativeCue < 0.5) {
        anchors.push({ phrase: p, position: 'on-line-left', proximity: clamp(1 - Math.max(0, dyOn) / 0.034, 0, 1), cues });
      }
    }
  }
  return { anchors, hasX };
}

export function pairSignaturesAndDates(fields: DetectedField[], slopeNorm = 0): DetectedField[] {
  const sigs = fields.filter((f) => f.kind === 'signature');
  const dates = fields.filter((f) => f.kind === 'date');
  if (!sigs.length || !dates.length) return fields;
  const unskew = (f: DetectedField) => f.baselineY - (f.rect.x + f.rect.width * 0.5 - 0.5) * slopeNorm;
  const edges: Array<{ sig: DetectedField; date: DetectedField; score: number }> = [];

  for (const sig of sigs) {
    const sigR = sig.rect.x + sig.rect.width, sigCx = sig.rect.x + sig.rect.width / 2, sigU = unskew(sig);
    for (const date of dates) {
      const dy = unskew(date) - sigU, absDy = Math.abs(dy), dtCx = date.rect.x + date.rect.width / 2;
      const add = (score: number) => { if (score > 0.15) edges.push({ sig, date, score }); };
      if (absDy <= 0.048 && date.rect.x >= sig.rect.x + sig.rect.width * 0.45 && Math.max(0, date.rect.x - sigR) <= 0.36)
        add(1 - absDy * 8 - Math.max(0, date.rect.x - sigR) * 1.4);
      if (absDy <= 0.04 && sig.rect.x >= date.rect.x + date.rect.width * 0.5 && Math.max(0, sig.rect.x - (date.rect.x + date.rect.width)) <= 0.22)
        add(0.72 - absDy * 8 - Math.max(0, sig.rect.x - (date.rect.x + date.rect.width)) * 1.6);
      if (dy > 0.025 && dy <= 0.18) {
        const xDiff = Math.min(Math.abs(sig.rect.x - date.rect.x), Math.abs(sigCx - dtCx));
        if (xDiff <= 0.15 || hOverlap(sig.rect.x - 0.05, sigR + 0.05, date.rect.x - 0.05, date.rect.x + date.rect.width + 0.05) > 0.25)
          add(0.88 - dy * 3.2 - xDiff * 2.2);
      }
      if (dy < -0.02 && dy >= -0.095) {
        const sameCol = Math.abs(sig.rect.x - date.rect.x) <= 0.1 ||
          hOverlap(sig.rect.x - 0.03, sigR + 0.04, date.rect.x - 0.03, date.rect.x + date.rect.width + 0.04) > 0.25;
        if (sameCol) add(0.64 - absDy * 4 - Math.min(Math.abs(sig.rect.x - date.rect.x), Math.abs(sigR - (date.rect.x + date.rect.width))) * 1.2);
      }
    }
  }
  edges.sort((a, b) => b.score - a.score);
  const used = new Set<string>();
  for (const { sig, date } of edges) {
    if (used.has(sig.id) || used.has(date.id)) continue;
    sig.pairedFieldId = date.id; date.pairedFieldId = sig.id;
    used.add(sig.id); used.add(date.id);
  }
  return fields;
}

const mkFeats = (o: Partial<CandidateFeatures>): CandidateFeatures => ({
  sigCue: 0, initialCue: 0, dateCue: 0, negativeCue: 0, hasVisualLine: 1, widthScore: 0.5, whitespaceCleanliness: 1,
  labelBelow: 0, labelLeft: 0, hasXMarker: 0, pageY: 0.5, blockContext: 0.5, isAcroForm: 0,
  lineQuality: 0.5, labelProximity: 0.9, narrowDateWidth: 0.1, isUnfilled: 1, ...o,
});

const cleanInitialLabel = (raw: string) => {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (/initialed\s+for\s+id/i.test(s)) {
    const m = s.match(/\b(buyer|seller|landlord|tenant)\b/i);
    return m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} Initials` : 'Initials';
  }
  const paren = s.match(/\((initial\s+only\s+if\s+\w+)\)/i);
  if (paren) return paren[1].replace(/^initial\s+only\s+if\s+/i, 'Initial: ');
  const stripped = stripNotes(s).replace(/[:\s]+$/, '').trim();
  return stripped || 'Initials';
};

export function analyzePageWithVisionML(input: PageAnalysisInput): DetectedField[] {
  const { pageIndex, rgba, width: w, height: h, textTokens, acroFormFields } = input;
  const threshold = clamp(input.detectionThreshold ?? 0.52, 0.25, 0.88);
  const ad = computeAdaptiveBinaryPage(rgba, w, h);
  const skew = estimateSkewAngleDeg(ad.darkMask, w, h, !ad.isDegradedScan);
  const slopeNorm = Math.tan((skew * Math.PI) / 180) * (w / Math.max(1, h));

  const pLines = detectVisualLines(rgba, w, h, { adaptive: ad, skewAngleDeg: skew });
  const { phrases, uLines } = preprocessTokens(textTokens, ad, w, h, slopeNorm, skew);
  const visualLines = [...pLines, ...uLines.filter((u) => !pLines.some((p) => Math.abs(p.yCenter - u.yCenter) < 0.014 && hOverlap(p.x0, p.x1, u.x0, u.x1) > 0.65))];

  const blockStartY = phrases.reduce<number | null>((best, p) => (BLOCK_HDR_RE.test(p.text) && (best === null || p.rect.y < best) ? p.rect.y : best), null);
  const doNotSignY = phrases.reduce<number | null>((best, p) => (isDoNotSignNotice(p.text) && (best === null || p.rect.y < best) ? p.rect.y : best), null);
  const pageIsDoNotSign = doNotSignY !== null && (blockStartY === null || blockStartY < doNotSignY) && !phrases.some((p) => p.rect.y > doNotSignY + 0.03 && STRONG_SIG_RE.test(stripNotes(p.text)) && !NEG_SIG_RE.test(p.text));

  const vSrc: DetectedField['source'] = textTokens.some((t) => t.source === 'ocr') ? 'vision-ocr' : 'vision-ml';
  const raw: RawCandidate[] = [];
  const push = (rect: NormalizedRect, baselineY: number, rotation: number, labelText: string, source: DetectedField['source'], feats: Partial<CandidateFeatures>, hintFrom?: string) =>
    raw.push({ rect, baselineY, rotation: normalizeAngleDeg(rotation), labelText, source, dateFormatHint: inferDateFormatHint(hintFrom), features: mkFeats({ widthScore: clamp(rect.width / 0.42, 0, 1), pageY: clamp(baselineY, 0, 1), narrowDateWidth: narrowScore(rect.width), ...feats }) });

  // 1. AcroForm
  for (const af of acroFormFields) {
    const isSig = af.fieldType === 'Sig', cues = scoreCues(af.fieldName);
    const sigCue = isSig ? 1 : cues.sigCue, initialCue = isSig ? 0 : cues.initialCue, dateCue = isSig ? 0 : cues.dateCue;
    if (sigCue >= 0.5 || initialCue >= 0.5 || dateCue >= 0.5) {
      push(af.rect, af.rect.y + af.rect.height * 0.88, 0, af.fieldName || (isSig ? 'Signature' : initialCue >= 0.5 ? 'Initials' : 'Date'), 'acroform',
        { sigCue, initialCue, dateCue, negativeCue: isSig ? 0 : cues.negativeCue, whitespaceCleanliness: af.hasValue ? 0.15 : 0.96, blockContext: 0.9, isAcroForm: 1, lineQuality: 0.95, labelProximity: 0.95, isUnfilled: af.hasValue ? 0 : 1 }, af.fieldName);
    }
  }

  // Bind each phrase to its best visual line
  const bestForPhrase = new Map<TextToken, { line: VisualLine; anchor: LineAnchor; score: number }>();
  const lineHasX = new Map<VisualLine, boolean>();
  for (const line of visualLines) {
    // Only reject phantom lines embedded directly through inked text characters (never clean blanks)
    const isPhantomTextInk =
      line.aboveInkDensity > 0.085 &&
      line.length < 0.18 &&
      phrases.some((p) => {
        const px0 = p.rect.x, px1 = px0 + p.rect.width;
        const py0 = p.rect.y, py1 = py0 + p.rect.height;
        return line.y >= py0 + 0.002 && line.y <= py1 + 0.001 && hOverlap(line.x0, line.x1, px0, px1) > 0.7;
      });
    if (isPhantomTextInk) continue;
    const { anchors, hasX } = findAnchors(line, phrases);
    lineHasX.set(line, hasX);
    for (const anchor of anchors) {
      const sameBaselineLeftBonus =
        anchor.position === 'left' &&
        Math.abs(lineYAtX(line, line.x0) - (anchor.phrase.rect.y + anchor.phrase.rect.height)) <= 0.012 &&
        line.x0 - (anchor.phrase.rect.x + anchor.phrase.rect.width) <= 0.03
          ? 0.45
          : 0;
      const score =
        anchor.proximity +
        (1 - clamp(line.aboveInkDensity * 4, 0, 1)) * 0.65 +
        (anchor.position !== 'on-line-left' ? 0.18 : 0) +
        sameBaselineLeftBonus;
      if ((bestForPhrase.get(anchor.phrase)?.score ?? -1) < score) bestForPhrase.set(anchor.phrase, { line, anchor, score });
    }
  }
  const byLine = new Map<VisualLine, LineAnchor[]>();
  for (const { line, anchor } of bestForPhrase.values()) byLine.set(line, [...(byLine.get(line) ?? []), anchor]);

  // 2a. Row-level initial propagation (e.g., "Initialed for identification by Buyer ___ ___ and Seller ___ ___")
  const unskewLineY = (l: VisualLine) => l.yCenter;
  const unskewPhraseY = (p: TextToken) => p.rect.y + p.rect.height * 0.5 - (p.rect.x + p.rect.width * 0.5 - 0.5) * slopeNorm;

  const initInstructionPhrases = phrases.filter((p) => {
    const t = p.text.trim();
    return /\bin[il1!]t[il1!]al/i.test(t) && !NEG_INIT_RE.test(t);
  });

  // Propagate to party-prefixed short lines on the same row as an explicit initials phrase (e.g., "and Seller ___ ___")
  for (const line of visualLines) {
    if ((byLine.get(line)?.length ?? 0) > 0 || line.length > 0.16 || line.aboveInkDensity > 0.16) continue;
    const ly = unskewLineY(line);
    const sameRowInit = initInstructionPhrases.some((ip) => Math.abs(unskewPhraseY(ip) - ly) <= 0.018);
    if (sameRowInit) {
      const leftParty = phrases.find((p) => {
        const px1 = p.rect.x + p.rect.width;
        return line.x0 - px1 >= -0.012 && line.x0 - px1 <= 0.055 && Math.abs(unskewPhraseY(p) - ly) <= 0.022 &&
          /\b(buyer|seller|landlord|tenant|co-?tenant|lessor|lessee|client|provider)\b/i.test(p.text);
      });
      if (leftParty) {
        const m = leftParty.text.match(/\b(buyer|seller|landlord|tenant|co-?tenant|lessor|lessee|client|provider)\b/i);
        const partyName = m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} Initials` : 'Initials';
        byLine.set(line, [{
          phrase: leftParty, position: 'left', proximity: 0.9, labelOverride: partyName,
          cues: { sigCue: 0, initialCue: 0.92, dateCue: 0, negativeCue: 0, partyCue: 0 },
        }]);
      }
    }
  }

  // Propagate to immediately adjacent sibling short initial lines (e.g., Buyer's Initials _____ _____)
  const linesSorted = [...visualLines].sort((a, b) => (Math.abs(a.yCenter - b.yCenter) > 0.015 ? a.yCenter - b.yCenter : a.x0 - b.x0));
  for (const line of linesSorted) {
    const ancs = byLine.get(line);
    if (!ancs?.length || line.length > 0.16) continue;
    const initAnc = ancs.find((a) => a.position === 'left' && a.cues.initialCue >= 0.72);
    if (!initAnc) continue;
    const ly = unskewLineY(line);
    const sibling = linesSorted.find((other) => {
      if (other === line || (byLine.get(other)?.length ?? 0) > 0) return false;
      if (other.length < 0.032 || other.length > 0.16 || other.aboveInkDensity > 0.16) return false;
      const gap = other.x0 - line.x1;
      if (gap < 0.004 || gap > 0.065 || Math.abs(unskewLineY(other) - ly) > 0.016) return false;
      const blocker = phrases.some((p) => {
        const cx = p.rect.x + p.rect.width * 0.5;
        return cx > line.x1 + 0.002 && cx < other.x0 - 0.002 && Math.abs(unskewPhraseY(p) - ly) <= 0.022 && /[a-zA-Z]{2,}/.test(p.text);
      });
      return !blocker;
    });
    if (sibling) {
      byLine.set(sibling, [{
        phrase: initAnc.phrase, position: 'left', proximity: 0.88,
        labelOverride: initAnc.labelOverride ?? cleanInitialLabel(initAnc.phrase.text),
        cues: { ...initAnc.cues },
      }]);
    }
  }

  // 2b. EPA-style lettered/roman item short lines under an explicit "(initial ...)" section instruction
  const sectionInitPrompts = phrases.filter((p) => /\(\s*in[il1!]t[il1!]al\b/i.test(p.text) && !NEG_INIT_RE.test(p.text));
  if (sectionInitPrompts.length) {
    for (const line of visualLines) {
      if ((byLine.get(line)?.length ?? 0) > 0 || line.length < 0.032 || line.length > 0.12 || line.aboveInkDensity > 0.15) continue;
      const ly = unskewLineY(line);
      const nearPrompt = sectionInitPrompts.some((sp) => {
        const dy = ly - unskewPhraseY(sp);
        return dy >= 0.008 && dy <= 0.14;
      });
      if (!nearPrompt) continue;
      const itemMarker = phrases.find((p) => {
        const px1 = p.rect.x + p.rect.width;
        return line.x0 - px1 >= -0.008 && line.x0 - px1 <= 0.035 && Math.abs(unskewPhraseY(p) - ly) <= 0.02 &&
          /^\([a-f]|i{1,3}\)|^\(?[a-f]\)|^\(i{1,3}\)$/i.test(p.text.trim());
      });
      if (itemMarker) {
        byLine.set(line, [{
          phrase: itemMarker, position: 'left', proximity: 0.9, labelOverride: `Initial ${itemMarker.text.trim()}`,
          cues: { sigCue: 0, initialCue: 0.90, dateCue: 0, negativeCue: 0, partyCue: 0 },
        }]);
      }
    }
  }

  // 2c. Visual Rules
  const matched = new Set<TextToken>();
  const dateLines: VisualLine[] = [];
  for (const [line, ancs] of byLine.entries()) {
    if (ancs.some((a) => a.cues.dateCue >= 0.7)) dateLines.push(line);
  }
  const dateRowYs = dateLines.map((l) => unskewLineY(l));

  for (const line of visualLines) {
    const anchors = (byLine.get(line) ?? []).sort((a, b) => a.phrase.rect.x - b.phrase.rect.x);
    const hasX = lineHasX.get(line) ?? false;

    if (!anchors.length && hasX && line.length >= 0.065 && line.length <= 0.62 && !pageIsDoNotSign) {
      const { rect, segY } = alignedBoxForLine(line.x0, line.x1, line, 0.048, 0.88, w, h);
      const localInk = measureInk(ad, w, h, line.x0 + line.length * 0.08, line.x1 - line.length * 0.08, (nx) => lineYAtX(line, nx) - 0.03, (nx) => lineYAtX(line, nx) - 0.005, 16);
      push(rect, segY, line.angleDeg, 'Signature', vSrc, {
        sigCue: 0.78, whitespaceCleanliness: clamp(1 - localInk * 8, 0, 1), labelLeft: 1, hasXMarker: 1,
        blockContext: blockStartY !== null && segY >= blockStartY - 0.02 ? 1 : 0.7, lineQuality: line.solidity, labelProximity: 0.88,
        narrowDateWidth: 0.1, isUnfilled: hasFilledText(rect, segY, phrases, new Set(), line) ? 0 : 1,
      });
      continue;
    }

    // Unlabeled signature line sitting directly to the left of a Date line inside an explicit SIGNATURES block
    if (!anchors.length && !pageIsDoNotSign && blockStartY !== null && line.y >= blockStartY && line.length >= 0.18 && line.length <= 0.52 && line.aboveInkDensity <= 0.06) {
      const ly = unskewLineY(line);
      const rightDate = dateLines.find((dl) => Math.abs(unskewLineY(dl) - ly) <= 0.012 && dl.x0 > line.x1 + 0.02 && dl.x0 - line.x1 <= 0.28);
      if (rightDate) {
        const { rect, segY } = alignedBoxForLine(line.x0, line.x1, line, 0.046, 0.9, w, h);
        if (!hasFilledText(rect, segY, phrases, new Set(), line)) {
          push(rect, segY, line.angleDeg, 'Signature', vSrc, {
            sigCue: 0.86, whitespaceCleanliness: clamp(1 - line.aboveInkDensity * 8, 0, 1),
            blockContext: 1, lineQuality: line.solidity, labelProximity: 0.85,
          });
          continue;
        }
      }
    }

    anchors.forEach((anc, i) => {
      matched.add(anc.phrase);
      let { sigCue, initialCue, dateCue, negativeCue, partyCue } = anc.cues;

      // Promote party-only labels (Buyer, Seller, Lessor, Lessee, Landlord) on clean wide signature lines
      if (partyCue >= 0.8 && sigCue < 0.7 && initialCue < 0.7 && !pageIsDoNotSign && line.length >= 0.15) {
        const ly = unskewLineY(line);
        const hasNearbyDate = anchors.some((o) => o !== anc && o.cues.dateCue >= 0.7) ||
          dateRowYs.some((dy) => Math.abs(dy - ly) <= 0.035);
        const inExecBlock = blockStartY !== null && ly >= blockStartY - 0.02;
        if (hasNearbyDate || inExecBlock) sigCue = 0.90;
      }

      if (pageIsDoNotSign && sigCue > 0 && initialCue < 0.7) {
        sigCue = 0.05;
        negativeCue = 0.95;
      }

      if (sigCue < 0.25 && initialCue < 0.5 && dateCue < 0.25) return;
      const isInitial = initialCue >= 0.7 && initialCue >= sigCue;
      const isDate = !isInitial && dateCue > sigCue && !(hasX && i === 0);
      const maxBound = anchors[i + 1] ? anchors[i + 1].phrase.rect.x - 0.015 : line.x1;
      let x0: number, x1: number;
      if (anc.position === 'on-line-left') { x0 = anc.phrase.rect.x + anc.phrase.rect.width + 0.012; x1 = Math.min(maxBound, x0 + (isInitial ? 0.12 : isDate ? 0.24 : 0.44)); }
      else if (anc.position === 'right') { x0 = line.x0; x1 = line.x1; }
      else if (anc.position === 'left') { x0 = line.x0; x1 = Math.min(maxBound, line.length <= 0.62 ? line.x1 : x0 + (isInitial ? 0.12 : isDate ? 0.26 : 0.46)); }
      else if (anchors.length === 1 && line.length <= 0.62) { x0 = line.x0; x1 = line.x1; }
      else { x0 = Math.max(line.x0, anc.phrase.rect.x - 0.008); x1 = Math.min(maxBound, x0 + (isInitial ? 0.12 : isDate ? 0.24 : 0.48)); }

      const minSpan = isInitial ? 0.032 : 0.06;
      if (x1 - x0 < minSpan) return;
      const fh = isInitial ? 0.028 : isDate ? 0.032 : 0.046;
      const { rect, segY } = alignedBoxForLine(x0, x1, line, fh, 0.9, w, h);
      const localInk = measureInk(ad, w, h, x0 + (x1 - x0) * 0.08, x1 - (x1 - x0) * 0.08, (nx) => lineYAtX(line, nx) - 0.018, (nx) => lineYAtX(line, nx) - 0.004, 16);
      const labelText = isInitial
        ? (anc.labelOverride ?? cleanInitialLabel(anc.phrase.text))
        : (stripNotes(anc.phrase.text).replace(/[:\s]+$/, '').trim() || (isDate ? 'Date' : 'Signature'));
      push(rect, segY, line.angleDeg, labelText, vSrc, {
        sigCue: hasX && i === 0 && !isInitial ? Math.max(sigCue, 0.78) : sigCue,
        initialCue,
        dateCue,
        negativeCue,
        whitespaceCleanliness: clamp(1 - localInk * 6, 0, 1),
        labelBelow: anc.position === 'below' ? 1 : 0,
        labelLeft: anc.position !== 'below' ? 1 : 0,
        hasXMarker: hasX && i === 0 && !isInitial ? 1 : 0,
        blockContext: blockStartY !== null && segY >= blockStartY - 0.02 ? 1 : segY >= 0.52 ? 0.7 : 0.25,
        lineQuality: line.solidity,
        labelProximity: anc.proximity,
        isUnfilled: hasFilledText(rect, segY, phrases, new Set([anc.phrase]), line) ? 0 : 1,
      }, anc.phrase.text);
    });
  }

  // 3. Label-Anchored Angled Lines & Blank Whitespace
  for (const p of phrases) {
    if (matched.has(p) || FILLED_DATE_RE.test(p.text.trim()) || pageIsDoNotSign) continue;
    const trimmed = p.text.trim(), cues = scoreCues(trimmed), core = stripNotes(trimmed);
    if ((cues.sigCue < 0.72 && cues.dateCue < 0.75 && cues.initialCue < 0.85) || cues.negativeCue >= 0.75 || /^sign\s+here$/i.test(core)) continue;
    if (/^sign$/i.test(core) && p.rect.x < 0.14) continue;
    const isInitial = cues.initialCue >= 0.85 && cues.initialCue >= cues.sigCue;
    if (!isInitial && !trimmed.endsWith(':') && (trimmed.endsWith('.') || (core.length > 28 && !/^(signature|authorized\s+signature|employee'?s?\s+signature|spouse'?s?\s+signature|date|date\s+signed)$/i.test(core)))) continue;

    const isDate = !isInitial && cues.dateCue > cues.sigCue;
    const estH = isInitial ? 0.028 : isDate ? 0.032 : 0.046;
    const inBlock = blockStartY !== null && p.rect.y >= blockStartY - 0.02 ? 1 : p.rect.y >= 0.48 ? 0.65 : 0.2;
    const label = isInitial ? cleanInitialLabel(trimmed) : (core.replace(/[:\s]+$/, '').trim() || (isDate ? 'Date' : 'Signature'));
    const ignore = new Set([p]);
    const fallbackRot = normalizeAngleDeg(p.angleDeg ?? skew);
    let added = false;

    if (!isInitial) {
      const angledLine = findAngledLineNearLabel(ad, w, h, p, isDate);
      if (angledLine && Math.abs(angledLine.angleDeg - skew) >= 2.0) {
        const { rect, segY } = alignedBoxForLine(angledLine.x0, angledLine.x1, angledLine, estH, 0.9, w, h);
        const localInk = measureInk(ad, w, h, angledLine.x0 + angledLine.length * 0.08, angledLine.x1 - angledLine.length * 0.08, (nx) => lineYAtX(angledLine, nx) - 0.018, (nx) => lineYAtX(angledLine, nx) - 0.004, 16);
        if (!hasFilledText(rect, segY, phrases, ignore, angledLine) && localInk < 0.14) {
          added = true;
          push(rect, segY, angledLine.angleDeg, label, vSrc, {
            ...cues, hasVisualLine: 1, whitespaceCleanliness: clamp(1 - localInk * 6, 0, 1),
            labelBelow: trimmed.endsWith(':') ? 0 : 1, labelLeft: trimmed.endsWith(':') ? 1 : 0,
            blockContext: inBlock, lineQuality: angledLine.solidity, labelProximity: 0.9,
            narrowDateWidth: isDate ? narrowScore(rect.width) : 0.1,
          }, trimmed);
        }
      }
    }

    if (!added && (!isInitial || trimmed.endsWith(':'))) {
      const rW = isInitial ? 0.09 : isDate ? 0.16 : 0.28, rX = p.rect.x + p.rect.width + 0.012, rBaseY = p.rect.y + p.rect.height * 0.95;
      if (rX + rW <= 0.97) {
        const rect = { x: rX, y: clamp(rBaseY - estH * 0.82, 0.01, 0.95), width: rW, height: estH };
        const inkD = measureRectInk(ad, w, h, rect);
        if (!hasFilledText(rect, rBaseY, phrases, ignore) && inkD < 0.04) {
          added = true;
          push(rect, rBaseY, fallbackRot, label, vSrc, { ...cues, hasVisualLine: 0.25, whitespaceCleanliness: clamp(1 - inkD * 10, 0, 1), labelLeft: 1, blockContext: inBlock, lineQuality: 0.3, labelProximity: 0.92, narrowDateWidth: isDate ? 0.95 : 0.2 }, trimmed);
        }
      }
    }
    if (!added && !isInitial && p.rect.y >= 0.06 && !trimmed.endsWith(':') && inBlock >= 0.65) {
      const aY = p.rect.y - 0.004, aW = isDate ? 0.16 : 0.34;
      const rect = { x: clamp(p.rect.x, 0.01, 0.99 - aW), y: clamp(aY - estH * 0.88, 0.01, 0.94), width: aW, height: estH };
      const inkD = measureRectInk(ad, w, h, { x: rect.x + rect.width * 0.08, y: Math.max(0.01, aY - 0.022), width: rect.width * 0.84, height: 0.015 });
      if (!hasFilledText(rect, aY, phrases, ignore) && inkD < 0.05) {
        push(rect, aY, fallbackRot, label, vSrc, { ...cues, hasVisualLine: 0.55, whitespaceCleanliness: clamp(1 - inkD * 8, 0, 1), labelBelow: 1, blockContext: inBlock, lineQuality: 0.5, labelProximity: 0.92, narrowDateWidth: isDate ? 0.95 : 0.15 }, trimmed);
      }
    }
  }

  // Classify, NMS, Pair & Sort
  const accepted: DetectedField[] = [];
  raw.forEach((c, i) => {
    const r = classifyCandidate(c.features);
    if (r.predictedClass === 'ignore' || r.confidence < threshold) return;
    accepted.push({
      id: `field-p${pageIndex}-${r.predictedClass as FieldKind}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      pageIndex, kind: r.predictedClass, rect: c.rect, baselineY: c.baselineY, rotation: c.rotation,
      confidence: Number(r.confidence.toFixed(3)), source: c.source,
      labelText: c.labelText.replace(/[:\s]+$/, '').trim() || (r.predictedClass === 'signature' ? 'Signature' : r.predictedClass === 'initials' ? 'Initials' : 'Date'),
      dateFormatHint: c.dateFormatHint, status: 'pending',
    });
  });

  const kept: DetectedField[] = [];
  for (const f of accepted.sort((a, b) => b.confidence - a.confidence)) {
    const yTol = f.kind === 'initials' ? 0.016 : 0.028;
    if (!kept.some((o) => rectIoU(f.rect, o.rect) > 0.25 || (Math.abs(f.baselineY - o.baselineY) < yTol && hOverlap(f.rect.x, f.rect.x + f.rect.width, o.rect.x, o.rect.x + o.rect.width) > 0.5))) {
      kept.push(f);
    }
  }

  pairSignaturesAndDates(kept, slopeNorm);
  return kept
    .filter((f) => f.kind !== 'date' || Boolean(f.pairedFieldId) || STRONG_DATE_RE.test(f.labelText ?? '') || kept.some((s) => s.kind === 'signature' && Math.abs(s.baselineY - f.baselineY) < 0.16))
    .sort((a, b) => (Math.abs(a.baselineY - b.baselineY) > 0.03 ? a.baselineY - b.baselineY : a.rect.x - b.rect.x));
}
