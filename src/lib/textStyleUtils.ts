import type { NormalizedRect, PdfPageInfo, PlacedStamp, TextFontFamily, TextSizeMode } from '../types';
import { clamp } from './mathUtils';

export const MIN_TEXT_SIZE_PT = 6;
export const MAX_TEXT_SIZE_PT = 96;
export const FALLBACK_TEXT_SIZE_PT = 14;
export const DEFAULT_TEXT_COLOR = '#172542';
export const STANDARD_PAGE_HEIGHT_PT = 792;

export const TEXT_SIZE_PRESETS = [10, 12, 14, 16, 18, 24, 32, 48] as const;
export const OBJECT_SIZE_OPTIONS = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72] as const;

export const TEXT_FONT_OPTIONS: ReadonlyArray<{ id: TextFontFamily; label: string; css: string }> = [
  { id: 'sans', label: 'Sans', css: 'Helvetica, Arial, sans-serif' },
  { id: 'serif', label: 'Serif', css: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', label: 'Mono', css: '"Courier New", Courier, monospace' },
];

export const TEXT_COLOR_PRESETS: ReadonlyArray<{ id: string; label: string; hex: string }> = [
  { id: 'navy', label: 'Navy', hex: '#172542' },
  { id: 'black', label: 'Black', hex: '#111827' },
  { id: 'blue', label: 'Blue', hex: '#1d4ed8' },
  { id: 'red', label: 'Red', hex: '#b91c1c' },
  { id: 'gray', label: 'Gray', hex: '#475569' },
];

export interface TextStyleDefaults {
  sizeMode: TextSizeMode;
  sizePt: number;
  font: TextFontFamily;
  color: string;
  bold: boolean;
  italic: boolean;
}

export function sanitizeTextSizePt(value: unknown, fallback = FALLBACK_TEXT_SIZE_PT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(clamp(value, MIN_TEXT_SIZE_PT, MAX_TEXT_SIZE_PT));
}

export function sanitizeTextSizeMode(value: unknown): TextSizeMode {
  return value === 'fixed' ? 'fixed' : 'auto';
}

export function sanitizeTextFont(value: unknown): TextFontFamily {
  return value === 'serif' || value === 'mono' ? value : 'sans';
}

export function sanitizeTextColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : DEFAULT_TEXT_COLOR;
}

export function getCssFontFamily(font?: TextFontFamily): string {
  if (font === 'serif') return TEXT_FONT_OPTIONS[1].css;
  if (font === 'mono') return TEXT_FONT_OPTIONS[2].css;
  return TEXT_FONT_OPTIONS[0].css;
}

/**
 * Standard physical PDFs (A5 through Tabloid ~1224pt) use 1:1 PDF points.
 * Raw pixel-dimension scans (e.g. 2550x3300pt from 300 DPI images) scale proportionally to Letter
 * so an explicit "14pt" or "32pt" still looks visually proportional to the page.
 */
export function getPagePointScale(page?: Pick<PdfPageInfo, 'width' | 'height'>): number {
  if (!page) return 1;
  const longEdge = Math.max(page.width, page.height);
  return longEdge > 1400 ? longEdge / STANDARD_PAGE_HEIGHT_PT : 1;
}

export function ptToFontSizeRatio(pt: number, page?: Pick<PdfPageInfo, 'width' | 'height'>): number {
  const clampedPt = clamp(pt, MIN_TEXT_SIZE_PT, MAX_TEXT_SIZE_PT);
  const pageHeight = Math.max(1, page?.height ?? STANDARD_PAGE_HEIGHT_PT);
  const scale = getPagePointScale(page);
  return Number(clamp((clampedPt * scale) / pageHeight, 0.005, 0.28).toFixed(5));
}

export function fontSizeRatioToPt(
  ratio: number | undefined,
  page?: Pick<PdfPageInfo, 'width' | 'height'>
): number {
  const pageHeight = Math.max(1, page?.height ?? STANDARD_PAGE_HEIGHT_PT);
  const scale = getPagePointScale(page);
  const effectiveRatio =
    typeof ratio === 'number' && Number.isFinite(ratio)
      ? ratio
      : (FALLBACK_TEXT_SIZE_PT * scale) / pageHeight;
  return Math.round(clamp((effectiveRatio * pageHeight) / scale, MIN_TEXT_SIZE_PT, MAX_TEXT_SIZE_PT));
}

export function stepTextSizePt(currentPt: number, direction: -1 | 1): number {
  const cur = sanitizeTextSizePt(currentPt);
  let step = 2;
  if (direction > 0) {
    if (cur < 14) step = 1;
    else if (cur >= 32) step = 4;
  } else {
    if (cur <= 14) step = 1;
    else if (cur > 32) step = 4;
  }
  return sanitizeTextSizePt(cur + direction * step);
}

export function getMinTextBoxHeight(fontSizeRatio: number): number {
  return clamp(fontSizeRatio * 1.65, 0.026, 0.36);
}

export function computeInitialTextStampBox(
  kind: 'date' | 'text',
  fontSizeRatio: number,
  pageAspect: number
): { width: number; height: number } {
  const safeAspect = Math.max(0.35, pageAspect);
  const height = getMinTextBoxHeight(fontSizeRatio);
  const width =
    kind === 'date'
      ? clamp(Math.max(0.16, (fontSizeRatio * 7.8) / safeAspect), 0.16, 0.58)
      : clamp(Math.max(0.22, (fontSizeRatio * 10.5) / safeAspect), 0.22, 0.72);
  return { width, height };
}

export function buildResizedTextStampPatch(
  stamp: PlacedStamp,
  nextPt: number,
  page?: Pick<PdfPageInfo, 'width' | 'height'>
): Partial<PlacedStamp> {
  const prevRatio =
    typeof stamp.fontSizeRatio === 'number' && stamp.fontSizeRatio > 0
      ? stamp.fontSizeRatio
      : ptToFontSizeRatio(FALLBACK_TEXT_SIZE_PT, page);
  const nextRatio = ptToFontSizeRatio(nextPt, page);
  const patch: Partial<PlacedStamp> = { fontSizeRatio: nextRatio };

  const minHeight = getMinTextBoxHeight(nextRatio);
  let nextRect: NormalizedRect | null = null;

  if (stamp.rect.height < minHeight) {
    nextRect = {
      ...stamp.rect,
      height: minHeight,
      y: clamp(stamp.rect.y, 0, Math.max(0, 1 - minHeight)),
    };
  }

  if (nextRatio > prevRatio && prevRatio > 0) {
    const baseRect = nextRect ?? stamp.rect;
    const scaleFactor = nextRatio / prevRatio;
    const grownWidth = clamp(baseRect.width * scaleFactor, baseRect.width, 0.96);
    if (grownWidth > baseRect.width) {
      nextRect = {
        ...baseRect,
        width: grownWidth,
        x: clamp(baseRect.x, 0, Math.max(0, 1 - grownWidth)),
      };
    }
  }

  if (nextRect) {
    patch.rect = nextRect;
  }
  return patch;
}

export interface TextSizeSample {
  pt: number;
  weight: number;
}

/**
 * Pure baseline estimator: computes a comfortable fill-in font size (in equivalent pt)
 * from sampled document text runs and optional AcroForm text-field heights.
 */
export function computeBaselineTextSizePt(
  textSamples: ReadonlyArray<TextSizeSample>,
  formFieldHeightsPt: ReadonlyArray<number> = []
): number {
  const weightedMedian = (samples: ReadonlyArray<TextSizeSample>): number | null => {
    const valid = samples
      .filter((s) => Number.isFinite(s.pt) && s.pt >= 5 && s.pt <= 72 && s.weight > 0)
      .sort((a, b) => a.pt - b.pt);
    if (valid.length === 0) return null;
    const totalWeight = valid.reduce((sum, s) => sum + s.weight, 0);
    const half = totalWeight / 2;
    let acc = 0;
    for (const s of valid) {
      acc += s.weight;
      if (acc >= half) return s.pt;
    }
    return valid[valid.length - 1].pt;
  };

  const bodyMedian = weightedMedian(textSamples);

  const validFieldHeights = formFieldHeightsPt
    .filter((h) => Number.isFinite(h) && h >= 12 && h <= 56)
    .sort((a, b) => a - b);
  const fieldMedianHeight =
    validFieldHeights.length > 0
      ? validFieldHeights[Math.floor(validFieldHeights.length / 2)]
      : null;

  const fromBody = bodyMedian !== null ? bodyMedian * 1.3 : null;
  const fromFields = fieldMedianHeight !== null ? fieldMedianHeight * 0.62 : null;

  if (fromBody !== null && fromFields !== null) {
    return Math.round(clamp(Math.max(fromBody, fromFields), 12, 36));
  }
  if (fromBody !== null) {
    return Math.round(clamp(fromBody, 12, 36));
  }
  if (fromFields !== null) {
    return Math.round(clamp(fromFields, 12, 36));
  }
  return FALLBACK_TEXT_SIZE_PT;
}
