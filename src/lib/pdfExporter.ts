import type * as pdfjsLib from 'pdfjs-dist';
import { PDFDict, PDFDocument, PDFName, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import type { NormalizedRect, PdfPageInfo, PlacedStamp, TextFontFamily } from '../types';
import { getCssFontFamily } from './textStyleUtils';

export interface PdfSecurityInfo {
  isEncrypted: boolean;
  hasDigitalSignatures: boolean;
}

export interface RenderedFlattenedPage {
  width: number;
  height: number;
  jpegBytes: Uint8Array;
}

const isEncryptionError = (err: unknown): boolean =>
  err instanceof Error && (err.name === 'EncryptedPDFError' || /encrypt/i.test(err.message));

const dataUrlToBytes = (url: string, expectedPrefix = 'data:image/png;base64,') => {
  if (typeof url !== 'string' || !url.startsWith(expectedPrefix)) {
    throw new Error('Invalid signature image format.');
  }
  const b64 = url.slice(url.indexOf(',') + 1);
  return typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(b64, 'base64')) : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

const normalizeHexColor = (hex?: string): string =>
  hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#172542';

const parseHex = (hex?: string) => {
  if (!hex || !/^#?[0-9a-fA-F]{6}$/.test(hex)) return rgb(0.09, 0.14, 0.26);
  const c = hex.replace(/^#/, '');
  return rgb(parseInt(c.slice(0, 2), 16) / 255, parseInt(c.slice(2, 4), 16) / 255, parseInt(c.slice(4, 6), 16) / 255);
};

function canEncodeWithFont(font: PDFFont, text: string): boolean {
  try {
    font.encodeText(text);
    return true;
  } catch {
    return false;
  }
}

export function fallbackWinAnsiText(font: PDFFont, text: string): string {
  const normalized = text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');
  let out = '';
  for (const ch of normalized) {
    if (canEncodeWithFont(font, ch)) {
      out += ch;
    } else {
      const stripped = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      if (stripped && canEncodeWithFont(font, stripped)) {
        out += stripped;
      } else {
        out += '?';
      }
    }
  }
  return out;
}

function renderUnicodeTextToPngBytes(
  text: string,
  widthPt: number,
  heightPt: number,
  sizePt: number,
  stamp: PlacedStamp
): Uint8Array | null {
  if (typeof document === 'undefined') return null;
  const scale = 3;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(widthPt * scale));
  canvas.height = Math.max(2, Math.round(heightPt * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    let fontSizePx = sizePt * scale;
    const stylePrefix = `${stamp.fontItalic ? 'italic ' : ''}${stamp.fontBold ? 'bold ' : ''}`;
    const cssFamily = getCssFontFamily(stamp.fontFamily);
    ctx.font = `${stylePrefix}${fontSizePx}px ${cssFamily}`;
    const measured = ctx.measureText(text).width;
    if (measured > canvas.width * 0.98 && measured > 0) {
      fontSizePx = Math.max(6 * scale, fontSizePx * ((canvas.width * 0.98) / measured));
      ctx.font = `${stylePrefix}${fontSizePx}px ${cssFamily}`;
    }
    ctx.fillStyle = normalizeHexColor(stamp.fontColor);
    ctx.textBaseline = 'bottom';
    ctx.fillText(text, 2 * scale, canvas.height - Math.max(2 * scale, (canvas.height - fontSizePx) * 0.28));
    return dataUrlToBytes(canvas.toDataURL('image/png'));
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function resolveStandardFont(fontFamily?: TextFontFamily, bold?: boolean, italic?: boolean): StandardFonts {
  if (fontFamily === 'serif') {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (fontFamily === 'mono') {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

export async function inspectPdfSecurity(pdfBytes: Uint8Array): Promise<PdfSecurityInfo> {
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  } catch (err) {
    if (isEncryptionError(err)) {
      return { isEncrypted: true, hasDigitalSignatures: false };
    }
    throw err;
  }

  let hasDigitalSignatures = false;
  const typeKey = PDFName.of('Type');
  const sigName = PDFName.of('Sig');
  const byteRangeKey = PDFName.of('ByteRange');
  const ftKey = PDFName.of('FT');
  const vKey = PDFName.of('V');

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    if (
      obj.get(typeKey) === sigName ||
      obj.has(byteRangeKey) ||
      (obj.get(ftKey) === sigName && obj.has(vKey))
    ) {
      hasDigitalSignatures = true;
      break;
    }
  }

  return { isEncrypted: pdfDoc.isEncrypted, hasDigitalSignatures };
}

function mapRect(page: PDFPage, rect: NormalizedRect) {
  const { x: bx, y: by, width: bw, height: bh } = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const swapped = angle === 90 || angle === 270;
  const [vw, vh] = [swapped ? bh : bw, swapped ? bw : bh];
  const [vx, vy] = [rect.x * vw, (1 - rect.y - rect.height) * vh];
  const [x, y] = angle === 90 ? [bx + bw - vy, by + vx] : angle === 180 ? [bx + bw - vx, by + bh - vy] : angle === 270 ? [bx + vy, by + bh - vx] : [bx + vx, by + vy];
  const width = rect.width * vw, height = rect.height * vh;
  const rad = (angle * Math.PI) / 180;
  const at = (ox: number, oy: number) => ({ x: x + ox * Math.cos(rad) - oy * Math.sin(rad), y: y + ox * Math.sin(rad) + oy * Math.cos(rad) });
  const atRotated = (ox: number, oy: number, rotDeg: number) => {
    if (!rotDeg) return at(ox, oy);
    const rRad = (-rotDeg * Math.PI) / 180;
    const cosR = Math.cos(rRad), sinR = Math.sin(rRad);
    const dx = ox - width * 0.5, dy = oy - height * 0.5;
    return at(width * 0.5 + dx * cosR - dy * sinR, height * 0.5 + dx * sinR + dy * cosR);
  };
  return { width, height, vh, angle, at, atRotated };
}

export async function exportSignedPdf(originalPdfBytes: Uint8Array, stamps: PlacedStamp[]): Promise<Uint8Array> {
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(originalPdfBytes, { updateMetadata: false });
  } catch (err) {
    if (isEncryptionError(err)) {
      throw new Error('This PDF is encrypted and cannot be saved safely. Please decrypt it first.', { cause: err });
    }
    throw err;
  }

  const pages = pdfDoc.getPages();
  const fontCache = new Map<StandardFonts, PDFFont>();
  const getEmbeddedFont = async (stamp: PlacedStamp): Promise<PDFFont> => {
    const key = resolveStandardFont(stamp.fontFamily, stamp.fontBold, stamp.fontItalic);
    let embedded = fontCache.get(key);
    if (!embedded) {
      embedded = await pdfDoc.embedFont(key);
      fontCache.set(key, embedded);
    }
    return embedded;
  };
  const pngCache = new Map<string, PDFImage>();

  for (const stamp of stamps) {
    const page = pages[stamp.pageIndex];
    if (!page) continue;
    const m = mapRect(page, stamp.rect);
    const rotDeg = typeof stamp.rotation === 'number' && Number.isFinite(stamp.rotation) ? stamp.rotation : 0;
    const drawAngle = m.angle - rotDeg;

    if ((stamp.kind === 'signature' || stamp.kind === 'initials') && stamp.signatureDataUrl) {
      let png = pngCache.get(stamp.signatureDataUrl);
      if (!png) { png = await pdfDoc.embedPng(dataUrlToBytes(stamp.signatureDataUrl)); pngCache.set(stamp.signatureDataUrl, png); }
      const imgA = png.width / Math.max(1, png.height), boxA = m.width / Math.max(1, m.height);
      const drawW = imgA > boxA ? m.width : m.height * imgA;
      const drawH = imgA > boxA ? m.width / imgA : m.height;
      const pos = m.atRotated(imgA > boxA ? 0 : (m.width - drawW) * 0.5, 0, rotDeg);
      page.drawImage(png, { ...pos, width: drawW, height: drawH, rotate: degrees(drawAngle) });
    } else if ((stamp.kind === 'date' || stamp.kind === 'text' || stamp.kind === 'initials') && stamp.text?.trim()) {
      const text = stamp.text.trim();
      const font = await getEmbeddedFont(stamp);
      const maxPt = Math.max(144, m.vh * 0.28);
      const base = Math.max(6, Math.min(maxPt, (stamp.fontSizeRatio ?? 0.0145) * m.vh));
      if (canEncodeWithFont(font, text)) {
        const measured = font.widthOfTextAtSize(text, base);
        const size = Math.max(6, base * (measured > m.width * 0.98 ? (m.width * 0.98) / measured : 1));
        page.drawText(text, { ...m.atRotated(2, Math.max(2, (m.height - size) * 0.28), rotDeg), size, font, color: parseHex(stamp.fontColor), rotate: degrees(drawAngle) });
      } else {
        const unicodePngBytes = renderUnicodeTextToPngBytes(text, m.width, m.height, base, stamp);
        if (unicodePngBytes) {
          const embedded = await pdfDoc.embedPng(unicodePngBytes);
          page.drawImage(embedded, { ...m.atRotated(0, 0, rotDeg), width: m.width, height: m.height, rotate: degrees(drawAngle) });
        } else {
          const safeText = fallbackWinAnsiText(font, text);
          const measured = font.widthOfTextAtSize(safeText, base);
          const size = Math.max(6, base * (measured > m.width * 0.98 ? (m.width * 0.98) / measured : 1));
          page.drawText(safeText, { ...m.atRotated(2, Math.max(2, (m.height - size) * 0.28), rotDeg), size, font, color: parseHex(stamp.fontColor), rotate: degrees(drawAngle) });
        }
      }
    }
  }
  return pdfDoc.save();
}

export async function buildFlattenedPdfFromPageImages(renderedPages: RenderedFlattenedPage[]): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  // Strip all Info dictionary metadata (Producer, Creator, dates, author, title, etc.)
  delete pdfDoc.context.trailerInfo.Info;

  for (const pageImg of renderedPages) {
    const width = Math.max(1, pageImg.width);
    const height = Math.max(1, pageImg.height);
    const embedded = await pdfDoc.embedJpg(pageImg.jpegBytes);
    const page = pdfDoc.addPage([width, height]);
    page.drawImage(embedded, { x: 0, y: 0, width, height });
  }

  return pdfDoc.save();
}

async function loadImageFromPngDataUrl(dataUrl: string, cache: Map<string, HTMLImageElement>): Promise<HTMLImageElement> {
  if (!dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('Invalid signature image format.');
  }
  const existing = cache.get(dataUrl);
  if (existing) return existing;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to decode signature image.'));
    el.src = dataUrl;
  });
  cache.set(dataUrl, img);
  return img;
}

export async function exportFlattenedPdf(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pages: PdfPageInfo[],
  stamps: PlacedStamp[]
): Promise<Uint8Array> {
  const imgCache = new Map<string, HTMLImageElement>();
  const renderedPages: RenderedFlattenedPage[] = [];

  for (const pageInfo of pages) {
    const page = await pdfDoc.getPage(pageInfo.pageIndex + 1);
    const baseVp = page.getViewport({ scale: 1 });
    const renderScale = Math.min(2, 2400 / Math.max(baseVp.width, baseVp.height, 1));
    const vp = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));

    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to initialize canvas for flattened PDF export.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const pageStamps = stamps.filter((s) => s.pageIndex === pageInfo.pageIndex);
      for (const stamp of pageStamps) {
        const boxX = stamp.rect.x * canvas.width;
        const boxY = stamp.rect.y * canvas.height;
        const boxW = stamp.rect.width * canvas.width;
        const boxH = stamp.rect.height * canvas.height;
        const rotDeg = typeof stamp.rotation === 'number' && Number.isFinite(stamp.rotation) ? stamp.rotation : 0;

        ctx.save();
        if (rotDeg) {
          ctx.translate(boxX + boxW * 0.5, boxY + boxH * 0.5);
          ctx.rotate((rotDeg * Math.PI) / 180);
          ctx.translate(-(boxX + boxW * 0.5), -(boxY + boxH * 0.5));
        }

        if ((stamp.kind === 'signature' || stamp.kind === 'initials') && stamp.signatureDataUrl) {
          const img = await loadImageFromPngDataUrl(stamp.signatureDataUrl, imgCache);
          const imgA = (img.naturalWidth || img.width) / Math.max(1, img.naturalHeight || img.height);
          const boxA = boxW / Math.max(1, boxH);
          const drawW = imgA > boxA ? boxW : boxH * imgA;
          const drawH = imgA > boxA ? boxW / imgA : boxH;
          const drawX = boxX + (imgA > boxA ? 0 : (boxW - drawW) * 0.5);
          const drawY = boxY + (imgA > boxA ? boxH - drawH : 0);
          ctx.drawImage(img, drawX, drawY, drawW, drawH);
        } else if ((stamp.kind === 'date' || stamp.kind === 'text' || stamp.kind === 'initials') && stamp.text?.trim()) {
          const text = stamp.text.trim();
          const ptScale = canvas.height / Math.max(1, pageInfo.height);
          const maxPt = Math.max(144, pageInfo.height * 0.28);
          const basePt = Math.max(6, Math.min(maxPt, (stamp.fontSizeRatio ?? 0.0145) * pageInfo.height));
          let fontSizePx = basePt * ptScale;
          const stylePrefix = `${stamp.fontItalic ? 'italic ' : ''}${stamp.fontBold ? 'bold ' : ''}`;
          const cssFamily = getCssFontFamily(stamp.fontFamily);
          ctx.font = `${stylePrefix}${fontSizePx}px ${cssFamily}`;
          const measured = ctx.measureText(text).width;
          if (measured > boxW * 0.98 && measured > 0) {
            fontSizePx = Math.max(6 * ptScale, fontSizePx * ((boxW * 0.98) / measured));
            ctx.font = `${stylePrefix}${fontSizePx}px ${cssFamily}`;
          }
          ctx.fillStyle = normalizeHexColor(stamp.fontColor);
          ctx.textBaseline = 'bottom';
          ctx.fillText(text, boxX + 2 * ptScale, boxY + boxH - Math.max(2 * ptScale, (boxH - fontSizePx) * 0.28));
        }
        ctx.restore();
      }

      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.92);
      renderedPages.push({
        width: pageInfo.width,
        height: pageInfo.height,
        jpegBytes: dataUrlToBytes(jpegDataUrl, 'data:image/jpeg;base64,'),
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return buildFlattenedPdfFromPageImages(renderedPages);
}
