import type { LocalOcrWord, NormalizedRect } from '../types';
import { getDesktopApi } from '../hooks/useDesktopApi';
import { preprocessRgbaForOcr, unrotateOcrTokens } from './scanPreprocessor';

export interface TextToken {
  text: string;
  rect: NormalizedRect;
  source: 'pdf-text' | 'ocr';
  angleDeg?: number;
}

let workerPromise: Promise<import('tesseract.js').Worker> | null = null;
const withTimeout = <T,>(p: Promise<T>, ms: number, label: string) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms))]);

async function getBrowserOcrWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const Tesseract = await import('tesseract.js');
      const langPath = typeof window !== 'undefined' && window.location?.href ? new URL('./tessdata', window.location.href).href : './tessdata';
      const spawn = (opts: Record<string, unknown>) =>
        new Promise<import('tesseract.js').Worker>((res, rej) => {
          let done = false;
          const fail = (e: unknown) => { if (!done) { done = true; rej(e instanceof Error ? e : new Error(String(e))); } };
          Tesseract.createWorker('eng', 1, { ...opts, errorHandler: fail })
            .then((w) => { if (!done) { done = true; res(w); } else w.terminate().catch(() => {}); })
            .catch(fail);
        });
      return withTimeout(spawn({ langPath, cacheMethod: 'none' }), 20000, 'Local OCR init').catch(() =>
        withTimeout(spawn({}), 20000, 'Fallback OCR init')
      );
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

const CUE_WORD_RE = /(s[il1!]gn|in[il1!]t{1,2}[il1!]|dat[eo]|witn|buy|sell|print|lessor|lessee|tenant|landlord|patient)/i;

export function isUsefulOcrWord(text: string, confidence: number): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (confidence >= 30) return true;
  // Horizontal signature lines right above ascenders can depress Tesseract confidence to 10-28 on exact keywords
  return confidence >= 8 && trimmed.length >= 4 && CUE_WORD_RE.test(trimmed);
}

export async function runLocalOcrOnCanvas(canvas: HTMLCanvasElement): Promise<TextToken[]> {
  try {
    const [w, h] = [Math.max(1, canvas.width), Math.max(1, canvas.height)];
    let source = canvas;
    let skew = 0;

    const srcCtx = canvas.getContext('2d', { willReadFrequently: true });
    if (srcCtx) {
      const prep = preprocessRgbaForOcr(srcCtx.getImageData(0, 0, w, h).data, w, h);
      skew = prep.skewAngleDeg;
      const clean = Object.assign(document.createElement('canvas'), { width: prep.width, height: prep.height });
      clean.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(prep.rgba), prep.width, prep.height), 0, 0);
      source = clean;
    }

    const api = getDesktopApi();
    let rawWords: LocalOcrWord[] = [];
    if (api.isElectron && api.runLocalOcr) {
      const res = await withTimeout(api.runLocalOcr(source.toDataURL('image/png')), 35000, 'Electron OCR');
      if (res.ok && res.words) rawWords = res.words;
    } else {
      const res = await withTimeout((await getBrowserOcrWorker()).recognize(source), 30000, 'Browser OCR');
      rawWords = (res.data.words ?? [])
        .filter((wd) => wd.text?.trim() && wd.bbox)
        .map((wd) => ({ text: wd.text.trim(), confidence: wd.confidence, bbox: wd.bbox }));
    }

    return unrotateOcrTokens(
      rawWords
        .filter((wd) => isUsefulOcrWord(wd.text, wd.confidence))
        .map(({ text, bbox }) => ({
          text,
          rect: {
            x: Math.max(0, bbox.x0 / w),
            y: Math.max(0, bbox.y0 / h),
            width: Math.max(0.002, (bbox.x1 - bbox.x0) / w),
            height: Math.max(0.004, (bbox.y1 - bbox.y0) / h),
          },
          source: 'ocr' as const,
        })),
      skew, w, h
    );
  } catch (err) {
    console.warn('[Yellowtab] Local OCR fallback unavailable:', err);
    return [];
  }
}
