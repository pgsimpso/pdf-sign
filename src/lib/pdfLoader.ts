import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfPageInfo } from '../types';
import {
  computeBaselineTextSizePt,
  getPagePointScale,
  type TextSizeSample,
} from './textStyleUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

async function estimateDocumentBaselineTextSizePt(
  doc: pdfjsLib.PDFDocumentProxy,
  pages: PdfPageInfo[]
): Promise<number> {
  const sampleCount = Math.min(3, pages.length);
  const textSamples: TextSizeSample[] = [];
  const fieldHeightsPt: number[] = [];

  for (let i = 0; i < sampleCount; i++) {
    const pageInfo = pages[i];
    const pointScale = getPagePointScale(pageInfo);
    try {
      const page = await doc.getPage(i + 1);
      try {
        const textContent = await page.getTextContent();
        for (const rawItem of textContent.items) {
          if (!('str' in rawItem) || !('transform' in rawItem)) continue;
          const trimmed = rawItem.str.trim();
          if (!trimmed) continue;
          const t = rawItem.transform;
          const rawHeight = Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]);
          const equivalentPt = rawHeight / pointScale;
          if (equivalentPt >= 5 && equivalentPt <= 72) {
            textSamples.push({ pt: equivalentPt, weight: Math.min(20, trimmed.length) });
          }
        }
      } catch {
        // Ignore text extraction issues on individual pages
      }

      try {
        const annotations = await page.getAnnotations();
        for (const ann of annotations) {
          if (
            ann &&
            ann.subtype === 'Widget' &&
            ann.fieldType === 'Tx' &&
            Array.isArray(ann.rect) &&
            ann.rect.length === 4
          ) {
            const rawH = Math.abs(Number(ann.rect[3]) - Number(ann.rect[1]));
            const equivalentH = rawH / pointScale;
            if (equivalentH >= 12 && equivalentH <= 56) {
              fieldHeightsPt.push(equivalentH);
            }
          }
        }
      } catch {
        // Ignore annotation extraction issues
      }
    } catch {
      // Ignore page access issues
    }
  }

  return computeBaselineTextSizePt(textSamples, fieldHeightsPt);
}

export async function loadPdfDocument(bytes: Uint8Array) {
  const doc = await pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    enableXfa: false,
  }).promise;
  const pages: PdfPageInfo[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), vp = p.getViewport({ scale: 1 });
    pages.push({ pageIndex: i - 1, width: vp.width, height: vp.height, rotation: p.rotate || 0 });
  }
  const baselineTextSizePt = await estimateDocumentBaselineTextSizePt(doc, pages);
  return { doc, numPages: doc.numPages, pages, baselineTextSizePt };
}
