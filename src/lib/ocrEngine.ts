import type { NormalizedRect } from '../types';

export interface TextToken {
  text: string;
  rect: NormalizedRect;
  source: 'pdf-text' | 'ocr';
}

let tesseractWorkerPromise: Promise<import('tesseract.js').Worker> | null = null;

async function getOcrWorker(): Promise<import('tesseract.js').Worker> {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = (async () => {
      const Tesseract = await import('tesseract.js');
      const worker = await Tesseract.createWorker('eng');
      return worker;
    })();
  }
  return tesseractWorkerPromise;
}

/**
 * Runs local WASM LSTM neural OCR (Tesseract.js) on a rendered PDF page canvas
 * when a page is scanned / image-only and lacks an embedded PDF text layer.
 */
export async function runLocalOcrOnCanvas(canvas: HTMLCanvasElement): Promise<TextToken[]> {
  try {
    const worker = await getOcrWorker();
    const result = await worker.recognize(canvas);
    const words = result.data.words ?? [];
    const w = Math.max(1, canvas.width);
    const h = Math.max(1, canvas.height);

    const tokens: TextToken[] = [];
    for (const word of words) {
      const text = (word.text ?? '').trim();
      if (!text || word.confidence < 35) continue;
      const bbox = word.bbox;
      if (!bbox) continue;
      tokens.push({
        text,
        rect: {
          x: Math.max(0, bbox.x0 / w),
          y: Math.max(0, bbox.y0 / h),
          width: Math.max(0.002, (bbox.x1 - bbox.x0) / w),
          height: Math.max(0.004, (bbox.y1 - bbox.y0) / h),
        },
        source: 'ocr',
      });
    }
    return tokens;
  } catch (err) {
    console.warn('[SignFlow] Local OCR fallback unavailable:', err);
    return [];
  }
}

export async function terminateOcrWorker(): Promise<void> {
  if (tesseractWorkerPromise) {
    try {
      const worker = await tesseractWorkerPromise;
      await worker.terminate();
    } catch {
      // Ignore cleanup errors
    } finally {
      tesseractWorkerPromise = null;
    }
  }
}
