import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfPageInfo } from '../types';
import type { AcroFormCandidate } from './visionEngine';
import type { TextToken } from './ocrEngine';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LoadedPdfDocument {
  doc: pdfjsLib.PDFDocumentProxy;
  numPages: number;
  pages: PdfPageInfo[];
}

export async function loadPdfDocument(bytes: Uint8Array): Promise<LoadedPdfDocument> {
  // Pass a fresh copy so PDF.js worker transfer doesn't detach the caller's bytes
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const loadingTask = pdfjsLib.getDocument({ data: copy });
  const doc = await loadingTask.promise;
  const pages: PdfPageInfo[] = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    pages.push({
      pageIndex: i - 1,
      width: viewport.width,
      height: viewport.height,
      rotation: page.rotate || 0,
    });
  }

  return {
    doc,
    numPages: doc.numPages,
    pages,
  };
}

/**
 * Renders a PDF page onto an offscreen canvas at a controlled analysis scale
 * and extracts normalized text tokens + AcroForm fields in the exact same
 * top-left 0..1 coordinate space.
 */
export async function renderPageForAnalysis(
  doc: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  targetWidth = 1050
): Promise<{
  canvas: HTMLCanvasElement;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  textTokens: TextToken[];
  acroFormFields: AcroFormCandidate[];
}> {
  const page = await doc.getPage(pageIndex + 1);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.max(1.2, Math.min(2.2, targetWidth / Math.max(1, baseViewport.width)));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to create 2D canvas context for PDF analysis.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  // Extract text tokens with exact normalized bounding boxes
  const textContent = await page.getTextContent();
  const textTokens: TextToken[] = [];

  for (const item of textContent.items) {
    if (!('str' in item) || !item.str || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeightPx = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || 12;
    const widthPx = Math.max(2, (item.width || 0) * viewport.scale);
    const xPx = tx[4];
    const yBottomPx = tx[5];
    const yTopPx = yBottomPx - fontHeightPx * 0.88;

    const nx = Math.max(0, Math.min(1, xPx / canvas.width));
    const ny = Math.max(0, Math.min(1, yTopPx / canvas.height));
    const nw = Math.max(0.002, Math.min(1 - nx, widthPx / canvas.width));
    const nh = Math.max(0.005, Math.min(1 - ny, fontHeightPx / canvas.height));

    textTokens.push({
      text: item.str,
      rect: { x: nx, y: ny, width: nw, height: nh },
      source: 'pdf-text',
    });
  }

  // Extract native PDF AcroForm widgets (Signature & Text fields)
  const annotations = await page.getAnnotations();
  const acroFormFields: AcroFormCandidate[] = [];

  for (const annot of annotations) {
    if (annot.subtype !== 'Widget' || !Array.isArray(annot.rect)) continue;
    const fieldType = String(annot.fieldType || '');
    if (fieldType !== 'Sig' && fieldType !== 'Tx') continue;

    const vr = viewport.convertToViewportRectangle(annot.rect);
    const x0 = Math.min(vr[0], vr[2]) / canvas.width;
    const y0 = Math.min(vr[1], vr[3]) / canvas.height;
    const x1 = Math.max(vr[0], vr[2]) / canvas.width;
    const y1 = Math.max(vr[1], vr[3]) / canvas.height;
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 0.03 || h < 0.01) continue;

    const rawVal = annot.fieldValue;
    const hasValue = typeof rawVal === 'string' ? rawVal.trim().length > 0 : Boolean(rawVal);

    acroFormFields.push({
      fieldName: String(annot.fieldName || annot.alternativeText || ''),
      fieldType,
      rect: {
        x: Math.max(0, Math.min(1, x0)),
        y: Math.max(0, Math.min(1, y0)),
        width: Math.max(0.03, Math.min(1, w)),
        height: Math.max(0.015, Math.min(1, h)),
      },
      hasValue,
    });
  }

  return {
    canvas,
    rgba: imageData.data,
    width: canvas.width,
    height: canvas.height,
    textTokens,
    acroFormFields,
  };
}
