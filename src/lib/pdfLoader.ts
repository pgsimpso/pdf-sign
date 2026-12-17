import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfPageInfo } from '../types';
import type { AcroFormCandidate } from './visionEngine';
import type { TextToken } from './ocrEngine';
import { clamp } from './scanPreprocessor';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function loadPdfDocument(bytes: Uint8Array) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
  const pages: PdfPageInfo[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), vp = p.getViewport({ scale: 1 });
    pages.push({ pageIndex: i - 1, width: vp.width, height: vp.height, rotation: p.rotate || 0 });
  }
  return { doc, numPages: doc.numPages, pages };
}

export async function renderPageForAnalysis(doc: pdfjsLib.PDFDocumentProxy, pageIndex: number, targetWidth = 1400) {
  const page = await doc.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale: clamp(targetWidth / Math.max(1, page.getViewport({ scale: 1 }).width), 1.4, 2.6) });
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(vp.width)), height: Math.max(1, Math.round(vp.height)) });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to create 2D canvas context for PDF analysis.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

  const textTokens: TextToken[] = [];
  for (const item of (await page.getTextContent()).items) {
    if (!('str' in item) || !item.str?.trim()) continue;
    const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
    const fontH = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || 12;
    const lenPx = Math.max(2, (item.width || 0) * vp.scale);
    const rawDeg = (Math.atan2(tx[1], tx[0]) * 180) / Math.PI;
    const angleDeg = Math.abs(rawDeg) >= 0.4 ? Number(rawDeg.toFixed(2)) : 0;
    const rad = (angleDeg * Math.PI) / 180;
    const cx = tx[4] + lenPx * 0.5 * Math.cos(rad) + fontH * 0.38 * Math.sin(rad);
    const cy = tx[5] + lenPx * 0.5 * Math.sin(rad) - fontH * 0.38 * Math.cos(rad);
    const nx = clamp((cx - lenPx * 0.5) / canvas.width, 0, 1);
    const ny = clamp((cy - fontH * 0.5) / canvas.height, 0, 1);
    textTokens.push({
      text: item.str, source: 'pdf-text', angleDeg: angleDeg || undefined,
      rect: { x: nx, y: ny, width: clamp(lenPx / canvas.width, 0.002, 1 - nx), height: clamp(fontH / canvas.height, 0.005, 1 - ny) },
    });
  }

  const acroFormFields: AcroFormCandidate[] = [];
  for (const a of await page.getAnnotations()) {
    const fieldType = String(a.fieldType || '');
    if (a.subtype !== 'Widget' || !Array.isArray(a.rect) || (fieldType !== 'Sig' && fieldType !== 'Tx')) continue;
    const vr = vp.convertToViewportRectangle(a.rect);
    const [x0, x1] = [Math.min(vr[0], vr[2]) / canvas.width, Math.max(vr[0], vr[2]) / canvas.width];
    const [y0, y1] = [Math.min(vr[1], vr[3]) / canvas.height, Math.max(vr[1], vr[3]) / canvas.height];
    if (x1 - x0 < 0.03 || y1 - y0 < 0.01) continue;
    acroFormFields.push({
      fieldName: String(a.fieldName || a.alternativeText || ''), fieldType,
      rect: { x: clamp(x0, 0, 1), y: clamp(y0, 0, 1), width: clamp(x1 - x0, 0.03, 1), height: clamp(y1 - y0, 0.015, 1) },
      hasValue: typeof a.fieldValue === 'string' ? a.fieldValue.trim().length > 0 : Boolean(a.fieldValue),
    });
  }

  return { canvas, rgba, width: canvas.width, height: canvas.height, textTokens, acroFormFields };
}
