import { PDFDict, PDFDocument, PDFName, StandardFonts, degrees, rgb, type PDFImage, type PDFPage } from 'pdf-lib';
import type { NormalizedRect, PlacedStamp } from '../types';

export interface PdfSecurityInfo {
  isEncrypted: boolean;
  hasDigitalSignatures: boolean;
}

const isEncryptionError = (err: unknown): boolean =>
  err instanceof Error && (err.name === 'EncryptedPDFError' || /encrypt/i.test(err.message));

const dataUrlToBytes = (url: string) => {
  if (typeof url !== 'string' || !url.startsWith('data:image/png;base64,')) {
    throw new Error('Invalid signature image format.');
  }
  const b64 = url.slice(url.indexOf(',') + 1);
  return typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(b64, 'base64')) : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

const parseHex = (hex?: string) => {
  if (!hex || !/^#?[0-9a-fA-F]{6}$/.test(hex)) return rgb(0.09, 0.14, 0.26);
  const c = hex.replace(/^#/, '');
  return rgb(parseInt(c.slice(0, 2), 16) / 255, parseInt(c.slice(2, 4), 16) / 255, parseInt(c.slice(4, 6), 16) / 255);
};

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
      throw new Error('This PDF is encrypted and cannot be saved safely. Please decrypt it first.');
    }
    throw err;
  }

  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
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
      const pos = m.atRotated(imgA > boxA ? 0 : (m.width - drawW) * 0.5, imgA > boxA ? Math.max(0, (m.height - drawH) * 0.25) : 0, rotDeg);
      page.drawImage(png, { ...pos, width: drawW, height: drawH, rotate: degrees(drawAngle) });
    } else if ((stamp.kind === 'date' || stamp.kind === 'text' || stamp.kind === 'initials') && stamp.text?.trim()) {
      const text = stamp.text.trim();
      const base = Math.max(7, Math.min(32, (stamp.fontSizeRatio ?? 0.0145) * m.vh));
      const measured = font.widthOfTextAtSize(text, base);
      const size = Math.max(7.5, base * (measured > m.width * 0.98 ? (m.width * 0.98) / measured : 1));
      page.drawText(text, { ...m.atRotated(2, Math.max(2, (m.height - size) * 0.28), rotDeg), size, font, color: parseHex(stamp.fontColor), rotate: degrees(drawAngle) });
    }
  }
  return pdfDoc.save();
}
