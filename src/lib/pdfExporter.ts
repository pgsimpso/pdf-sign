import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { PlacedStamp } from '../types';

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseHexColor(hex?: string): { r: number; g: number; b: number } {
  if (!hex || !/^#?[0-9a-fA-F]{6}$/.test(hex)) {
    return { r: 0.09, g: 0.14, b: 0.26 };
  }
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  return {
    r: parseInt(clean.slice(0, 2), 16) / 255,
    g: parseInt(clean.slice(2, 4), 16) / 255,
    b: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

/**
 * Maps a visual screen-space rectangle (normalized 0..1, top-left origin) onto
 * pdf-lib's unrotated PDF coordinate space while accurately honoring CropBox
 * offsets and 0/90/180/270 degree page rotation.
 */
function mapVisualRectToPdf(
  page: import('pdf-lib').PDFPage,
  rect: { x: number; y: number; width: number; height: number }
): {
  x: number;
  y: number;
  width: number;
  height: number;
  visualPageW: number;
  visualPageH: number;
  rotationAngle: number;
} {
  const cropBox = page.getCropBox();
  const bx = cropBox.x;
  const by = cropBox.y;
  const bw = cropBox.width;
  const bh = cropBox.height;

  const angle = ((page.getRotation().angle % 360) + 360) % 360;

  if (angle === 90) {
    const visualPageW = bh;
    const visualPageH = bw;
    const drawW = rect.width * visualPageW;
    const drawH = rect.height * visualPageH;
    // Bottom-left of the visual rect in visual coordinates:
    const vx = rect.x * visualPageW;
    const vyBottom = (1 - rect.y - rect.height) * visualPageH;
    return {
      x: bx + (bw - vyBottom),
      y: by + vx,
      width: drawW,
      height: drawH,
      visualPageW,
      visualPageH,
      rotationAngle: 90,
    };
  }

  if (angle === 180) {
    const visualPageW = bw;
    const visualPageH = bh;
    const drawW = rect.width * visualPageW;
    const drawH = rect.height * visualPageH;
    const vx = rect.x * visualPageW;
    const vyBottom = (1 - rect.y - rect.height) * visualPageH;
    return {
      x: bx + (bw - vx),
      y: by + (bh - vyBottom),
      width: drawW,
      height: drawH,
      visualPageW,
      visualPageH,
      rotationAngle: 180,
    };
  }

  if (angle === 270) {
    const visualPageW = bh;
    const visualPageH = bw;
    const drawW = rect.width * visualPageW;
    const drawH = rect.height * visualPageH;
    const vx = rect.x * visualPageW;
    const vyBottom = (1 - rect.y - rect.height) * visualPageH;
    return {
      x: bx + vyBottom,
      y: by + (bh - vx),
      width: drawW,
      height: drawH,
      visualPageW,
      visualPageH,
      rotationAngle: 270,
    };
  }

  // Standard 0-degree page
  const drawW = rect.width * bw;
  const drawH = rect.height * bh;
  return {
    x: bx + rect.x * bw,
    y: by + (1 - rect.y - rect.height) * bh,
    width: drawW,
    height: drawH,
    visualPageW: bw,
    visualPageH: bh,
    rotationAngle: 0,
  };
}

/**
 * Losslessly embeds transparent PNG signatures and editable date/text stamps
 * directly into the original PDF bytes, preserving selectable text, vectors, and metadata.
 */
export async function exportSignedPdf(
  originalPdfBytes: Uint8Array,
  stamps: PlacedStamp[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalPdfBytes, {
    ignoreEncryption: true,
  });

  const pages = pdfDoc.getPages();
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Cache embedded PNGs by dataUrl so multi-signature PDFs stay compact!
  const pngCache = new Map<string, import('pdf-lib').PDFImage>();

  for (const stamp of stamps) {
    const page = pages[stamp.pageIndex];
    if (!page) continue;

    const mapped = mapVisualRectToPdf(page, stamp.rect);

    if (stamp.kind === 'signature' && stamp.signatureDataUrl) {
      let pngImage = pngCache.get(stamp.signatureDataUrl);
      if (!pngImage) {
        const pngBytes = dataUrlToUint8Array(stamp.signatureDataUrl);
        pngImage = await pdfDoc.embedPng(pngBytes);
        pngCache.set(stamp.signatureDataUrl, pngImage);
      }

      // Preserve aspect ratio fitted cleanly inside the stamp box and bottom-centered on baseline
      const imgAspect = pngImage.width / Math.max(1, pngImage.height);
      const boxAspect = mapped.width / Math.max(1, mapped.height);

      let drawW = mapped.width;
      let drawH = mapped.height;
      let offsetX = 0;
      let offsetY = 0;

      if (imgAspect > boxAspect) {
        drawW = mapped.width;
        drawH = mapped.width / imgAspect;
        offsetY = Math.max(0, (mapped.height - drawH) * 0.25);
      } else {
        drawH = mapped.height;
        drawW = mapped.height * imgAspect;
        offsetX = (mapped.width - drawW) * 0.5;
      }

      const angleRad = (mapped.rotationAngle * Math.PI) / 180;
      const rx = mapped.x + offsetX * Math.cos(angleRad) - offsetY * Math.sin(angleRad);
      const ry = mapped.y + offsetX * Math.sin(angleRad) + offsetY * Math.cos(angleRad);

      page.drawImage(pngImage, {
        x: rx,
        y: ry,
        width: drawW,
        height: drawH,
        rotate: degrees(mapped.rotationAngle),
      });
    } else if ((stamp.kind === 'date' || stamp.kind === 'text') && stamp.text?.trim()) {
      const text = stamp.text.trim();
      const baseFontSize = Math.max(
        8,
        Math.min(22, (stamp.fontSizeRatio ?? 0.0145) * mapped.visualPageH)
      );

      // Auto-shrink slightly if user typed a long date/text so it never overflows the blank
      const measuredW = helvetica.widthOfTextAtSize(text, baseFontSize);
      const scaleFit = measuredW > mapped.width * 0.98 ? (mapped.width * 0.98) / measuredW : 1;
      const fontSize = Math.max(7.5, baseFontSize * scaleFit);

      const { r, g, b } = parseHexColor(stamp.fontColor);
      const offsetX = 2;
      const offsetY = Math.max(2, (mapped.height - fontSize) * 0.28);
      const angleRad = (mapped.rotationAngle * Math.PI) / 180;
      const rx = mapped.x + offsetX * Math.cos(angleRad) - offsetY * Math.sin(angleRad);
      const ry = mapped.y + offsetX * Math.sin(angleRad) + offsetY * Math.cos(angleRad);

      page.drawText(text, {
        x: rx,
        y: ry,
        size: fontSize,
        font: helvetica,
        color: rgb(r, g, b),
        rotate: degrees(mapped.rotationAngle),
      });
    }
  }

  return pdfDoc.save();
}
