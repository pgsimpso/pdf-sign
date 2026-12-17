import type {
  DetectedField,
  FieldKind,
  NormalizedRect,
  VlmDetectedBox,
} from '../types';
import { classifyCandidate, type CandidateFeatures } from './mlClassifier';
import { inferDateFormatHint } from './dateUtils';
import type { TextToken } from './ocrEngine';

export interface AcroFormCandidate {
  fieldName: string;
  fieldType: string; // 'Sig' | 'Tx' | ...
  rect: NormalizedRect;
  hasValue: boolean;
}

export interface PageAnalysisInput {
  pageIndex: number;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  textTokens: TextToken[];
  acroFormFields: AcroFormCandidate[];
  detectionThreshold?: number;
}

export interface VisualLine {
  x0: number;
  x1: number;
  /** Normalized y center of the line (0..1 from top) */
  y: number;
  length: number;
  thicknessPx: number;
  solidity: number;
  /** Fraction of dark pixels in the writable strip directly above the line */
  aboveInkDensity: number;
  source: 'pixel' | 'underscore';
}

interface GroupedPhrase {
  text: string;
  rect: NormalizedRect;
  source: 'pdf-text' | 'ocr';
}

interface RawCandidate {
  rect: NormalizedRect;
  baselineY: number;
  labelText: string;
  source: DetectedField['source'];
  features: CandidateFeatures;
  dateFormatHint?: DetectedField['dateFormatHint'];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function rectIoU(a: NormalizedRect, b: NormalizedRect): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  if (inter <= 0) return 0;
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  return inter / Math.max(1e-9, areaA + areaB - inter);
}

function horizontalOverlapRatio(ax0: number, ax1: number, bx0: number, bx1: number): number {
  const inter = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
  const minW = Math.max(1e-6, Math.min(ax1 - ax0, bx1 - bx0));
  return inter / minW;
}

/**
 * Computes dark-pixel density inside a normalized rectangle on the rendered page image.
 * Low density (< 0.03) indicates blank writable whitespace.
 */
export function measureRegionInkDensity(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rect: NormalizedRect
): number {
  if (width <= 0 || height <= 0 || rgba.length === 0) return 0;
  const x0 = clamp(Math.floor(rect.x * width), 0, width - 1);
  const y0 = clamp(Math.floor(rect.y * height), 0, height - 1);
  const x1 = clamp(Math.ceil((rect.x + rect.width) * width), x0 + 1, width);
  const y1 = clamp(Math.ceil((rect.y + rect.height) * height), y0 + 1, height);

  let dark = 0;
  let total = 0;
  const stepX = Math.max(1, Math.floor((x1 - x0) / 140));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 40));

  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      if (lum < 180) dark++;
      total++;
    }
  }
  return total > 0 ? dark / total : 0;
}

/**
 * Computer-vision horizontal rule & signature-line detector operating directly
 * on rendered page pixels. Detects solid, dashed, dotted, drawn vector, and scanned lines.
 */
export function detectVisualLines(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): VisualLine[] {
  if (width < 40 || height < 40 || rgba.length === 0) return [];

  const minLinePx = Math.max(24, Math.round(width * 0.065));
  const maxLinePx = Math.round(width * 0.68);
  const maxGapPx = Math.max(2, Math.round(width * 0.004));

  interface RowRun {
    y: number;
    x0: number;
    x1: number;
    darkCount: number;
  }

  const runs: RowRun[] = [];
  const yStart = Math.floor(height * 0.04);
  const yEnd = Math.ceil(height * 0.96);

  for (let y = yStart; y < yEnd; y++) {
    let inRun = false;
    let runStart = 0;
    let lastDark = 0;
    let darkCount = 0;
    const rowOff = y * width;

    for (let x = 0; x < width; x++) {
      const idx = (rowOff + x) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const isDark = lum < 192;

      if (isDark) {
        if (!inRun) {
          inRun = true;
          runStart = x;
          darkCount = 1;
        } else {
          darkCount++;
        }
        lastDark = x;
      } else if (inRun && x - lastDark > maxGapPx) {
        const len = lastDark - runStart + 1;
        if (len >= minLinePx && len <= maxLinePx && darkCount / len >= 0.45) {
          runs.push({ y, x0: runStart, x1: lastDark, darkCount });
        }
        inRun = false;
      }
    }

    if (inRun) {
      const len = lastDark - runStart + 1;
      if (len >= minLinePx && len <= maxLinePx && darkCount / len >= 0.45) {
        runs.push({ y, x0: runStart, x1: lastDark, darkCount });
      }
    }
  }

  // Merge vertically adjacent runs belonging to the same line (thickness 1..6 px)
  interface LineCluster {
    x0: number;
    x1: number;
    yMin: number;
    yMax: number;
    totalSolidity: number;
    rows: number;
  }

  const clusters: LineCluster[] = [];
  for (const r of runs) {
    let matched: LineCluster | null = null;
    for (let i = clusters.length - 1; i >= 0; i--) {
      const c = clusters[i];
      if (r.y - c.yMax > 2) break;
      const ov = horizontalOverlapRatio(r.x0, r.x1, c.x0, c.x1);
      if (ov >= 0.72) {
        matched = c;
        break;
      }
    }
    const solidity = r.darkCount / Math.max(1, r.x1 - r.x0 + 1);
    if (matched) {
      matched.x0 = Math.min(matched.x0, r.x0);
      matched.x1 = Math.max(matched.x1, r.x1);
      matched.yMax = r.y;
      matched.totalSolidity += solidity;
      matched.rows++;
    } else {
      clusters.push({
        x0: r.x0,
        x1: r.x1,
        yMin: r.y,
        yMax: r.y,
        totalSolidity: solidity,
        rows: 1,
      });
    }
  }

  const maxThicknessPx = Math.max(5, Math.round(height * 0.008));
  const lines: VisualLine[] = [];

  for (const c of clusters) {
    const thicknessPx = c.yMax - c.yMin + 1;
    // Reject thick filled bars / banners / header blocks
    if (thicknessPx > maxThicknessPx) continue;

    const x0 = c.x0 / width;
    const x1 = c.x1 / width;
    const y = (c.yMin + c.yMax) / 2 / height;
    const length = x1 - x0;
    if (length < 0.065 || length > 0.68) continue;

    // Measure ink density in the writable strip directly above the line
    const stripTop = Math.max(0, y - 0.032);
    const stripBottom = Math.max(stripTop + 0.004, y - Math.max(0.005, (thicknessPx + 2) / height));
    const aboveInkDensity = measureRegionInkDensity(rgba, width, height, {
      x: x0 + length * 0.06,
      y: stripTop,
      width: length * 0.88,
      height: stripBottom - stripTop,
    });

    lines.push({
      x0,
      x1,
      y,
      length,
      thicknessPx,
      solidity: clamp(c.totalSolidity / Math.max(1, c.rows), 0, 1),
      aboveInkDensity,
      source: 'pixel',
    });
  }

  return lines;
}

/**
 * Splits text tokens that contain inline underscores (e.g. "Signature: ____________")
 * into clean text tokens AND explicit underscore visual lines, then groups adjacent
 * text tokens into logical phrases while respecting column gaps.
 */
function preprocessTextAndUnderscores(
  tokens: TextToken[],
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { phrases: GroupedPhrase[]; underscoreLines: VisualLine[] } {
  const cleanTokens: TextToken[] = [];
  const underscoreLines: VisualLine[] = [];

  for (const tok of tokens) {
    const raw = tok.text;
    if (!raw || !raw.trim()) continue;

    // Check for underscore runs of length >= 4 inside the token
    const regex = /_{4,}/g;
    let match: RegExpExecArray | null;
    let lastIdx = 0;
    let hadUnderscore = false;
    const totalLen = Math.max(1, raw.length);

    while ((match = regex.exec(raw)) !== null) {
      hadUnderscore = true;
      const before = raw.slice(lastIdx, match.index).trim();
      if (before) {
        const subX = tok.rect.x + (lastIdx / totalLen) * tok.rect.width;
        const subW = ((match.index - lastIdx) / totalLen) * tok.rect.width;
        cleanTokens.push({
          text: before,
          rect: { x: subX, y: tok.rect.y, width: Math.max(0.005, subW), height: tok.rect.height },
          source: tok.source,
        });
      }

      const uX0 = tok.rect.x + (match.index / totalLen) * tok.rect.width;
      const uX1 = tok.rect.x + ((match.index + match[0].length) / totalLen) * tok.rect.width;
      const uY = tok.rect.y + tok.rect.height * 0.9;
      const uLen = uX1 - uX0;

      if (uLen >= 0.055 && uLen <= 0.68) {
        const aboveInkDensity = measureRegionInkDensity(rgba, width, height, {
          x: uX0 + uLen * 0.05,
          y: Math.max(0, uY - 0.03),
          width: uLen * 0.9,
          height: 0.022,
        });
        underscoreLines.push({
          x0: uX0,
          x1: uX1,
          y: uY,
          length: uLen,
          thicknessPx: 1,
          solidity: 0.85,
          aboveInkDensity,
          source: 'underscore',
        });
      }

      lastIdx = match.index + match[0].length;
    }

    if (hadUnderscore) {
      const tail = raw.slice(lastIdx).trim();
      if (tail) {
        const subX = tok.rect.x + (lastIdx / totalLen) * tok.rect.width;
        const subW = ((raw.length - lastIdx) / totalLen) * tok.rect.width;
        cleanTokens.push({
          text: tail,
          rect: { x: subX, y: tok.rect.y, width: Math.max(0.005, subW), height: tok.rect.height },
          source: tok.source,
        });
      }
    } else {
      cleanTokens.push({
        text: raw.trim(),
        rect: tok.rect,
        source: tok.source,
      });
    }
  }

  // Sort by y then x and group closely-spaced tokens on the same line into phrases
  cleanTokens.sort((a, b) => {
    const dy = a.rect.y - b.rect.y;
    if (Math.abs(dy) > 0.01) return dy;
    return a.rect.x - b.rect.x;
  });

  const phrases: GroupedPhrase[] = [];
  for (const tok of cleanTokens) {
    const prev = phrases[phrases.length - 1];
    const sameRow =
      prev &&
      Math.abs(tok.rect.y + tok.rect.height / 2 - (prev.rect.y + prev.rect.height / 2)) <=
        Math.max(0.011, Math.max(tok.rect.height, prev.rect.height) * 0.75);
    const gap = prev ? tok.rect.x - (prev.rect.x + prev.rect.width) : 999;

    // Keep phrases split across column gaps (> 2.6% page width) or after colon + gap
    const maxGap = prev && prev.text.trim().endsWith(':') ? 0.012 : 0.026;
    if (sameRow && gap >= -0.008 && gap <= maxGap) {
      const x0 = Math.min(prev.rect.x, tok.rect.x);
      const y0 = Math.min(prev.rect.y, tok.rect.y);
      const x1 = Math.max(prev.rect.x + prev.rect.width, tok.rect.x + tok.rect.width);
      const y1 = Math.max(prev.rect.y + prev.rect.height, tok.rect.y + tok.rect.height);
      prev.text = `${prev.text} ${tok.text}`.replace(/\s+/g, ' ').trim();
      prev.rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    } else {
      phrases.push({
        text: tok.text,
        rect: { ...tok.rect },
        source: tok.source,
      });
    }
  }

  return { phrases, underscoreLines };
}

function mergeVisualLines(pixelLines: VisualLine[], underscoreLines: VisualLine[]): VisualLine[] {
  const merged: VisualLine[] = [...pixelLines];
  for (const ul of underscoreLines) {
    const duplicate = merged.some(
      (pl) =>
        Math.abs(pl.y - ul.y) < 0.012 && horizontalOverlapRatio(pl.x0, pl.x1, ul.x0, ul.x1) > 0.65
    );
    if (!duplicate) {
      merged.push(ul);
    }
  }
  return merged;
}

// --- Lexical Cue Scorers ---

const STRONG_SIG_REGEX =
  /\b(signature|sign\s+here|signed\s+by|authorized\s+sig|signer|e-?signature|countersignature|co-?signer|applicant\s+sig|employee\s+sig|client\s+sig|customer\s+sig|witness\s+sig|tenant\s+sig|landlord\s+sig|buyer\s+sig|seller\s+sig|parent\/?guardian\s+sig|patient\s+sig)\b/i;

const MEDIUM_SIG_REGEX = /^(by|signed|sign|authorized\s+representative)\s*:?$/i;

const STRONG_DATE_REGEX =
  /\b(date\s+signed|signing\s+date|signature\s+date|date\s+of\s+signature|today'?s\s+date|dated)\b/i;

const PLAIN_DATE_REGEX = /^\(?date\)?\s*:?(\s*\(?(mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd)\)?)?$/i;
const DATE_CONTAINS_REGEX = /\bdate\b/i;

const NEGATIVE_FIELD_REGEX =
  /\b(print(ed)?\s+name|name\s*\(print\)|full\s+name|your\s+name|typed\s+name|title|position|role|company|organization|employer|address|street|city|state|zip|postal|email|e-mail|phone|telephone|mobile|fax|ssn|social\s+security|tax\s+id|ein|account\s+no|license|date\s+of\s+birth|birth\s+date|dob|expiration\s+date|expiry|due\s+date|invoice\s+date|hire\s+date|start\s+date|end\s+date|termination\s+date|issue\s+date|effective\s+date|page\s+\d)\b/i;

const BLOCK_HEADER_REGEX =
  /\b(in\s+witness\s+whereof|agreed\s+and\s+accepted|acknowledged\s+and\s+agreed|signatures?|execution|signed\s+this|authorized\s+signatories|acceptance|consent|certification)\b/i;

const FILLED_DATE_VALUE_REGEX =
  /\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4})\b/i;

function scoreLexicalCues(label: string): {
  sigCue: number;
  dateCue: number;
  negativeCue: number;
} {
  const trimmed = label.trim();
  if (!trimmed) return { sigCue: 0, dateCue: 0, negativeCue: 0 };

  let sigCue = 0;
  let dateCue = 0;
  let negativeCue = 0;

  // Check if label is a pure "X" signing marker
  if (/^[xX]\s*:?$/.test(trimmed)) {
    sigCue = 0.68;
  }

  if (STRONG_SIG_REGEX.test(trimmed)) {
    sigCue = Math.max(sigCue, 0.96);
  } else if (MEDIUM_SIG_REGEX.test(trimmed)) {
    sigCue = Math.max(sigCue, 0.72);
  }

  if (STRONG_DATE_REGEX.test(trimmed)) {
    dateCue = 0.96;
  } else if (PLAIN_DATE_REGEX.test(trimmed)) {
    dateCue = 0.92;
  } else if (DATE_CONTAINS_REGEX.test(trimmed) && trimmed.length <= 28) {
    dateCue = 0.78;
  }

  if (NEGATIVE_FIELD_REGEX.test(trimmed)) {
    // Wait: "Printed Name & Signature" contains both, only penalize if NOT primarily a signature
    if (sigCue < 0.85 && dateCue < 0.85) {
      negativeCue = 0.95;
    } else if (/\b(date\s+of\s+birth|birth\s+date|dob|expiration\s+date|due\s+date|invoice\s+date|hire\s+date|start\s+date|end\s+date|issue\s+date|effective\s+date)\b/i.test(trimmed)) {
      negativeCue = 0.95;
      dateCue = 0.1;
    } else if (/\b(print(ed)?\s+name|typed\s+name)\b/i.test(trimmed)) {
      negativeCue = 0.95;
      sigCue = 0.1;
    }
  }

  // Long body sentences are rarely field labels
  if (trimmed.length > 52) {
    sigCue *= 0.25;
    dateCue *= 0.25;
    negativeCue = Math.max(negativeCue, 0.75);
  }

  return { sigCue, dateCue, negativeCue };
}

function computeBlockContextY(phrases: GroupedPhrase[]): number | null {
  for (const p of phrases) {
    if (BLOCK_HEADER_REGEX.test(p.text)) {
      return p.rect.y;
    }
  }
  return null;
}

/**
 * Checks whether another text phrase sits directly inside the writable area of a candidate
 * (indicating the line is already filled in, like "Date: Dec 17, 2026" or "Name: John Smith").
 */
function hasFilledTextInside(
  blankRect: NormalizedRect,
  phrases: GroupedPhrase[],
  ignorePhrase?: GroupedPhrase
): boolean {
  for (const p of phrases) {
    if (p === ignorePhrase) continue;
    const t = p.text.trim();
    if (!t || /^[xX*_\-:()\[\]\/\.]+$/.test(t)) continue;
    // Check if phrase center falls inside the writable area
    const cx = p.rect.x + p.rect.width / 2;
    const cy = p.rect.y + p.rect.height / 2;
    if (
      cx >= blankRect.x + 0.008 &&
      cx <= blankRect.x + blankRect.width - 0.004 &&
      cy >= blankRect.y + 0.002 &&
      cy <= blankRect.y + blankRect.height + 0.004
    ) {
      // Allow format placeholders like "MM/DD/YYYY" or "(Signature)" inside blank boxes
      if (/^(mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd|\(?sign\s*here\)?|\(?signature\)?|\(?date\)?)$/i.test(t)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

/**
 * Finds the best nearby text label for a visual horizontal line (below, left, or above).
 */
function matchLabelForLine(
  line: VisualLine,
  phrases: GroupedPhrase[]
): {
  phrase: GroupedPhrase | null;
  position: 'below' | 'left' | 'above' | 'none';
  hasXMarker: boolean;
  proximity: number;
} {
  let bestPhrase: GroupedPhrase | null = null;
  let bestPos: 'below' | 'left' | 'above' | 'none' = 'none';
  let bestScore = -1;
  let bestProximity = 0;
  let hasXMarker = false;

  for (const p of phrases) {
    const px0 = p.rect.x;
    const px1 = p.rect.x + p.rect.width;
    const pyCenter = p.rect.y + p.rect.height / 2;

    // Check for explicit "X" marker just left of or sitting on the left start of the line
    if (
      /^[xX]\s*:?$/.test(p.text.trim()) &&
      Math.abs(pyCenter - (line.y - 0.008)) < 0.022 &&
      px0 >= line.x0 - 0.04 &&
      px1 <= line.x0 + 0.045
    ) {
      hasXMarker = true;
    }

    const cues = scoreLexicalCues(p.text);
    const relevance = Math.max(cues.sigCue, cues.dateCue, cues.negativeCue * 0.8);

    // 1. Label BELOW the line (e.g., ___________________ \n Authorized Signature)
    const dyBelow = p.rect.y - line.y;
    if (dyBelow >= -0.004 && dyBelow <= 0.036) {
      const overlap = horizontalOverlapRatio(line.x0 - 0.015, line.x1 + 0.015, px0, px1);
      const startsNear = px0 >= line.x0 - 0.025 && px0 <= line.x1 - 0.01;
      if (overlap > 0.25 || startsNear) {
        const prox = clamp(1 - dyBelow / 0.038, 0, 1);
        const score = prox * 0.55 + relevance * 0.9 + (startsNear ? 0.15 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestPhrase = p;
          bestPos = 'below';
          bestProximity = prox;
        }
      }
    }

    // 2. Label LEFT of the line (e.g., Signature: ___________________ or Date: __________)
    const gapLeft = line.x0 - px1;
    const dyRow = Math.abs(pyCenter - (line.y - 0.004));
    if (gapLeft >= -0.015 && gapLeft <= 0.09 && dyRow <= 0.02) {
      const prox = clamp(1 - Math.max(0, gapLeft) / 0.095, 0, 1);
      const score = prox * 0.65 + relevance * 0.95;
      if (score > bestScore) {
        bestScore = score;
        bestPhrase = p;
        bestPos = 'left';
        bestProximity = prox;
      }
    }

    // 3. Label ABOVE the line (e.g., Signed by: \n ___________________)
    const dyAbove = line.y - (p.rect.y + p.rect.height);
    if (dyAbove >= 0.012 && dyAbove <= 0.052 && relevance >= 0.65) {
      const overlap = horizontalOverlapRatio(line.x0 - 0.015, line.x1 + 0.015, px0, px1);
      if (overlap > 0.25 && Math.abs(px0 - line.x0) < 0.06) {
        const prox = clamp(1 - dyAbove / 0.055, 0, 1);
        const score = prox * 0.4 + relevance * 0.65;
        if (score > bestScore) {
          bestScore = score;
          bestPhrase = p;
          bestPos = 'above';
          bestProximity = prox;
        }
      }
    }
  }

  return {
    phrase: bestPhrase,
    position: bestPos,
    hasXMarker,
    proximity: bestProximity,
  };
}

function makeFieldId(pageIndex: number, kind: FieldKind, idx: number): string {
  return `field-p${pageIndex}-${kind}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Pairs each detected signature blank with its corresponding date blank on the same page
 * using a greedy optimal bipartite spatial affinity match.
 * Supports:
 *  - Side-by-side rows:  [Signature _______]   [Date _______]
 *  - Stacked columns:    [Signature _______]
 *                        [Date ____________]
 *  - Multi-party blocks: Left Party (Sig+Date) vs Right Party (Sig+Date)
 */
export function pairSignaturesAndDates(fields: DetectedField[]): DetectedField[] {
  const sigs = fields.filter((f) => f.kind === 'signature');
  const dates = fields.filter((f) => f.kind === 'date');
  if (sigs.length === 0 || dates.length === 0) return fields;

  interface PairEdge {
    sig: DetectedField;
    date: DetectedField;
    score: number;
  }

  const edges: PairEdge[] = [];

  for (const sig of sigs) {
    const sigRight = sig.rect.x + sig.rect.width;
    const sigCenterX = sig.rect.x + sig.rect.width / 2;

    for (const dt of dates) {
      const dtCenterX = dt.rect.x + dt.rect.width / 2;
      const dyBaseline = dt.baselineY - sig.baselineY;
      const absDy = Math.abs(dyBaseline);

      // Case 1: Same horizontal row, Date to the right of Signature
      if (absDy <= 0.045 && dt.rect.x >= sig.rect.x + sig.rect.width * 0.5) {
        const hGap = Math.max(0, dt.rect.x - sigRight);
        if (hGap <= 0.34) {
          const score = 1.0 - absDy * 8 - hGap * 1.4;
          if (score > 0.15) {
            edges.push({ sig, date: dt, score });
          }
        }
      }

      // Case 2: Same horizontal row, Date to the left of Signature (rarer, lower priority)
      if (absDy <= 0.04 && sig.rect.x >= dt.rect.x + dt.rect.width * 0.5) {
        const hGap = Math.max(0, sig.rect.x - (dt.rect.x + dt.rect.width));
        if (hGap <= 0.22) {
          const score = 0.72 - absDy * 8 - hGap * 1.6;
          if (score > 0.15) {
            edges.push({ sig, date: dt, score });
          }
        }
      }

      // Case 3: Stacked vertically in the same party column (Date below Signature)
      if (dyBaseline > 0.025 && dyBaseline <= 0.18) {
        const xAlignDiff = Math.min(Math.abs(sig.rect.x - dt.rect.x), Math.abs(sigCenterX - dtCenterX));
        const xOverlap = horizontalOverlapRatio(
          sig.rect.x - 0.05,
          sigRight + 0.05,
          dt.rect.x - 0.05,
          dt.rect.x + dt.rect.width + 0.05
        );
        if (xAlignDiff <= 0.15 || xOverlap > 0.25) {
          const score = 0.88 - dyBaseline * 3.2 - xAlignDiff * 2.2;
          if (score > 0.15) {
            edges.push({ sig, date: dt, score });
          }
        }
      }

      // Case 4: Stacked vertically (Date slightly above Signature in compact block)
      if (dyBaseline < -0.025 && dyBaseline >= -0.09) {
        const xAlignDiff = Math.abs(sig.rect.x - dt.rect.x);
        if (xAlignDiff <= 0.1) {
          const score = 0.62 - Math.abs(dyBaseline) * 4.0 - xAlignDiff * 2.5;
          if (score > 0.15) {
            edges.push({ sig, date: dt, score });
          }
        }
      }
    }
  }

  edges.sort((a, b) => b.score - a.score);

  const pairedSigs = new Set<string>();
  const pairedDates = new Set<string>();

  for (const edge of edges) {
    if (pairedSigs.has(edge.sig.id) || pairedDates.has(edge.date.id)) continue;
    edge.sig.pairedFieldId = edge.date.id;
    edge.date.pairedFieldId = edge.sig.id;
    pairedSigs.add(edge.sig.id);
    pairedDates.add(edge.date.id);
  }

  return fields;
}

/**
 * Full Local Vision + ML detection pipeline for a single rendered PDF page.
 */
export function analyzePageWithVisionML(input: PageAnalysisInput): DetectedField[] {
  const { pageIndex, rgba, width, height, textTokens, acroFormFields } = input;
  const threshold = clamp(input.detectionThreshold ?? 0.52, 0.25, 0.88);

  const pixelLines = detectVisualLines(rgba, width, height);
  const { phrases, underscoreLines } = preprocessTextAndUnderscores(textTokens, rgba, width, height);
  const visualLines = mergeVisualLines(pixelLines, underscoreLines);

  const blockStartY = computeBlockContextY(phrases);
  const usedOcr = textTokens.some((t) => t.source === 'ocr');
  const rawCandidates: RawCandidate[] = [];

  // --- Proposal Stream 1: Native PDF AcroForm Widgets ---
  for (const af of acroFormFields) {
    const isSigWidget = af.fieldType === 'Sig';
    const cues = scoreLexicalCues(af.fieldName);
    const sigCue = isSigWidget ? 1.0 : cues.sigCue;
    const dateCue = isSigWidget ? 0 : cues.dateCue;
    if (sigCue < 0.5 && dateCue < 0.5) continue;

    const baselineY = af.rect.y + af.rect.height * 0.88;
    const narrowDateWidth =
      af.rect.width >= 0.07 && af.rect.width <= 0.26 ? 1 : af.rect.width < 0.34 ? 0.5 : 0.1;

    rawCandidates.push({
      rect: af.rect,
      baselineY,
      labelText: af.fieldName || (isSigWidget ? 'Signature' : 'Date'),
      source: 'acroform',
      dateFormatHint: inferDateFormatHint(af.fieldName),
      features: {
        sigCue,
        dateCue,
        negativeCue: isSigWidget ? 0 : cues.negativeCue,
        hasVisualLine: 1,
        widthScore: clamp(af.rect.width / 0.42, 0, 1),
        whitespaceCleanliness: af.hasValue ? 0.15 : 0.96,
        labelBelow: 0,
        labelLeft: 0,
        hasXMarker: 0,
        pageY: clamp(baselineY, 0, 1),
        blockContext: 0.9,
        isAcroForm: 1,
        lineQuality: 0.95,
        labelProximity: 0.95,
        narrowDateWidth,
        isUnfilled: af.hasValue ? 0 : 1,
      },
    });
  }

  // Track which phrases have already been matched to a visual line
  const matchedPhrases = new Set<GroupedPhrase>();

  // --- Proposal Stream 2: Vision-Detected Horizontal Lines & Underscores ---
  for (const line of visualLines) {
    const match = matchLabelForLine(line, phrases);
    const labelText = match.phrase?.text ?? (match.hasXMarker ? 'X Signature' : '');
    const cues = scoreLexicalCues(labelText);

    // Skip lines that have no signing/date cue and no X marker
    if (cues.sigCue < 0.2 && cues.dateCue < 0.2 && !match.hasXMarker) {
      continue;
    }

    if (match.phrase) {
      matchedPhrases.add(match.phrase);
    }

    const isLikelyDate = cues.dateCue > cues.sigCue && !match.hasXMarker;
    const fieldHeight = isLikelyDate ? 0.032 : 0.048;
    const blankRect: NormalizedRect = {
      x: clamp(line.x0, 0.01, 0.95),
      y: clamp(line.y - fieldHeight * 0.88, 0.01, 0.96),
      width: clamp(line.length, 0.065, 0.58),
      height: fieldHeight,
    };

    const filledByText = hasFilledTextInside(blankRect, phrases, match.phrase ?? undefined);
    const whitespaceCleanliness = clamp(1 - line.aboveInkDensity * 9, 0, 1);
    const inBlock =
      blockStartY !== null && line.y >= blockStartY - 0.02
        ? 1
        : line.y >= 0.52
          ? 0.65
          : 0.25;

    const narrowDateWidth =
      line.length >= 0.07 && line.length <= 0.25
        ? 1.0
        : line.length > 0.25 && line.length <= 0.32
          ? 0.45
          : 0.1;

    rawCandidates.push({
      rect: blankRect,
      baselineY: line.y,
      labelText: labelText || 'Signature',
      source: usedOcr ? 'vision-ocr' : 'vision-ml',
      dateFormatHint: inferDateFormatHint(labelText),
      features: {
        sigCue: match.hasXMarker ? Math.max(cues.sigCue, 0.72) : cues.sigCue,
        dateCue: cues.dateCue,
        negativeCue: cues.negativeCue,
        hasVisualLine: 1,
        widthScore: clamp(line.length / 0.42, 0, 1),
        whitespaceCleanliness,
        labelBelow: match.position === 'below' ? 1 : 0,
        labelLeft: match.position === 'left' ? 1 : 0,
        hasXMarker: match.hasXMarker ? 1 : 0,
        pageY: clamp(line.y, 0, 1),
        blockContext: inBlock,
        isAcroForm: 0,
        lineQuality: line.solidity,
        labelProximity: match.proximity || (match.hasXMarker ? 0.85 : 0.4),
        narrowDateWidth,
        isUnfilled: filledByText ? 0 : 1,
      },
    });
  }

  // --- Proposal Stream 3: Label-Anchored Blank Whitespace (forms without underlines) ---
  for (const p of phrases) {
    if (matchedPhrases.has(p)) continue;
    const trimmed = p.text.trim();
    // Skip labels that already contain a filled date value like "Date: 12/17/2026"
    if (FILLED_DATE_VALUE_REGEX.test(trimmed)) continue;

    const cues = scoreLexicalCues(trimmed);
    if (cues.sigCue < 0.72 && cues.dateCue < 0.75) continue;
    if (cues.negativeCue >= 0.8) continue;

    // Require colon or standalone short label to avoid catching words inside prose sentences
    const looksLikeFormLabel =
      trimmed.endsWith(':') ||
      trimmed.length <= 24 ||
      /^(signature|sign\s+here|authorized\s+signature|date|date\s+signed)$/i.test(trimmed);
    if (!looksLikeFormLabel) continue;

    const isDate = cues.dateCue > cues.sigCue;
    const estW = isDate ? 0.16 : 0.28;
    const estH = isDate ? 0.03 : 0.046;
    const rightX = p.rect.x + p.rect.width + 0.012;
    const baselineY = p.rect.y + p.rect.height * 0.95;

    if (rightX + estW <= 0.97) {
      const rightRect: NormalizedRect = {
        x: rightX,
        y: clamp(baselineY - estH * 0.82, 0.01, 0.96),
        width: estW,
        height: estH,
      };
      const inkDensity = measureRegionInkDensity(rgba, width, height, rightRect);
      const filledByText = hasFilledTextInside(rightRect, phrases, p);

      if (!filledByText && inkDensity < 0.03) {
        const inBlock =
          blockStartY !== null && p.rect.y >= blockStartY - 0.02
            ? 1
            : p.rect.y >= 0.48
              ? 0.65
              : 0.2;

        rawCandidates.push({
          rect: rightRect,
          baselineY,
          labelText: trimmed,
          source: usedOcr ? 'vision-ocr' : 'vision-ml',
          dateFormatHint: inferDateFormatHint(trimmed),
          features: {
            sigCue: cues.sigCue,
            dateCue: cues.dateCue,
            negativeCue: cues.negativeCue,
            hasVisualLine: 0.2,
            widthScore: clamp(estW / 0.42, 0, 1),
            whitespaceCleanliness: clamp(1 - inkDensity * 12, 0, 1),
            labelBelow: 0,
            labelLeft: 1,
            hasXMarker: 0,
            pageY: clamp(baselineY, 0, 1),
            blockContext: inBlock,
            isAcroForm: 0,
            lineQuality: 0.25,
            labelProximity: 0.92,
            narrowDateWidth: isDate ? 0.95 : 0.2,
            isUnfilled: 1,
          },
        });
      }
    }
  }

  // --- Classify all candidates using the MLP neural network ---
  const accepted: DetectedField[] = [];
  let idx = 0;

  for (const cand of rawCandidates) {
    const result = classifyCandidate(cand.features);
    if (result.predictedClass === 'ignore') continue;
    if (result.confidence < threshold) continue;

    accepted.push({
      id: makeFieldId(pageIndex, result.predictedClass, idx++),
      pageIndex,
      kind: result.predictedClass,
      rect: cand.rect,
      baselineY: cand.baselineY,
      confidence: Number(result.confidence.toFixed(3)),
      source: cand.source,
      labelText: cand.labelText.replace(/[:\s]+$/, '').trim() || (result.predictedClass === 'signature' ? 'Signature' : 'Date'),
      dateFormatHint: cand.dateFormatHint,
      status: 'pending',
    });
  }

  // --- Non-Maximum Suppression (deduplicate overlapping detections) ---
  accepted.sort((a, b) => b.confidence - a.confidence);
  const kept: DetectedField[] = [];
  for (const field of accepted) {
    const overlapsExisting = kept.some((other) => {
      if (rectIoU(field.rect, other.rect) > 0.28) return true;
      // Also collapse near-identical baselines with heavy horizontal overlap
      const dy = Math.abs(field.baselineY - other.baselineY);
      const hOv = horizontalOverlapRatio(
        field.rect.x,
        field.rect.x + field.rect.width,
        other.rect.x,
        other.rect.x + other.rect.width
      );
      return dy < 0.025 && hOv > 0.55;
    });
    if (!overlapsExisting) {
      kept.push(field);
    }
  }

  // --- Pair Signatures with their corresponding Date fields ---
  pairSignaturesAndDates(kept);

  // Sort in natural reading order (top-to-bottom bands, then left-to-right)
  kept.sort((a, b) => {
    const dy = a.baselineY - b.baselineY;
    if (Math.abs(dy) > 0.045) return dy;
    return a.rect.x - b.rect.x;
  });

  return kept;
}

/**
 * Converts Vision LLM JSON bounding boxes into DetectedFields, snapping baselines
 * against pixel-detected visual lines for razor-sharp alignment and pairing groups.
 */
export function buildFieldsFromVlmBoxes(
  pageIndex: number,
  boxes: VlmDetectedBox[],
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): DetectedField[] {
  const pixelLines = detectVisualLines(rgba, width, height);
  const fields: DetectedField[] = [];
  const pairGroups = new Map<number, DetectedField[]>();

  boxes.forEach((box, idx) => {
    if (box.kind !== 'signature' && box.kind !== 'date') return;
    const rect: NormalizedRect = {
      x: clamp(Number(box.x) || 0, 0.01, 0.94),
      y: clamp(Number(box.y) || 0, 0.01, 0.94),
      width: clamp(Number(box.width) || 0.2, 0.05, 0.65),
      height: clamp(Number(box.height) || 0.04, 0.02, 0.16),
    };

    let baselineY = clamp(
      typeof box.baselineY === 'number' ? box.baselineY : rect.y + rect.height * 0.9,
      0.02,
      0.98
    );

    // Snap baselineY to nearest visual line within 2.5% page height
    let bestLine: VisualLine | null = null;
    let bestDist = 0.025;
    for (const line of pixelLines) {
      const dist = Math.abs(line.y - baselineY);
      const ov = horizontalOverlapRatio(rect.x, rect.x + rect.width, line.x0, line.x1);
      if (dist < bestDist && ov > 0.35) {
        bestDist = dist;
        bestLine = line;
      }
    }
    if (bestLine) {
      baselineY = bestLine.y;
      rect.y = clamp(baselineY - rect.height * 0.88, 0.01, 0.95);
    }

    const field: DetectedField = {
      id: makeFieldId(pageIndex, box.kind, idx),
      pageIndex,
      kind: box.kind,
      rect,
      baselineY,
      confidence: clamp(Number(box.confidence) || 0.92, 0.5, 0.99),
      source: 'vision-llm',
      labelText: box.label || (box.kind === 'signature' ? 'Signature' : 'Date'),
      dateFormatHint: inferDateFormatHint(box.label),
      status: 'pending',
    };

    fields.push(field);

    if (typeof box.pairGroup === 'number') {
      const list = pairGroups.get(box.pairGroup) ?? [];
      list.push(field);
      pairGroups.set(box.pairGroup, list);
    }
  });

  // Apply explicit VLM pair groups first
  for (const group of pairGroups.values()) {
    const sig = group.find((f) => f.kind === 'signature');
    const dt = group.find((f) => f.kind === 'date');
    if (sig && dt) {
      sig.pairedFieldId = dt.id;
      dt.pairedFieldId = sig.id;
    }
  }

  // Fill any remaining unpaired signature/date pairs spatially
  const unpaired = fields.filter((f) => !f.pairedFieldId);
  pairSignaturesAndDates(unpaired);

  fields.sort((a, b) => {
    const dy = a.baselineY - b.baselineY;
    if (Math.abs(dy) > 0.045) return dy;
    return a.rect.x - b.rect.x;
  });

  return fields;
}
