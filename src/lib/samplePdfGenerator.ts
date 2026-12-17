import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Generates a realistic 2-page sample consulting agreement PDF featuring:
 * - Page 1: Inline "X ______" acknowledgement signature + paired right-hand Date blank,
 *   plus distractor fields (Effective Date already filled in header, Printed Name) to prove
 *   the Vision/ML model distinguishes true signing blanks from non-signing text.
 * - Page 2: Two-party dual-column execution signature block (Client Signature + Date on left,
 *   Provider Authorized Signature + Date on right) with vector underlines and labels underneath.
 */
export async function generateSampleContractPdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const ink = rgb(0.11, 0.15, 0.22);
  const muted = rgb(0.38, 0.44, 0.52);
  const accent = rgb(0.11, 0.22, 0.44);
  const lineGray = rgb(0.25, 0.3, 0.38);

  // ================= PAGE 1 =================
  const p1 = pdfDoc.addPage([612, 792]);

  // Header band
  p1.drawRectangle({ x: 54, y: 730, width: 504, height: 3, color: accent });
  p1.drawText('MUTUAL SERVICES & CONFIDENTIALITY AGREEMENT', {
    x: 54,
    y: 744,
    size: 14,
    font: bold,
    color: accent,
  });
  p1.drawText('Document ID: SF-2026-0842   |   Effective Date: December 17, 2026', {
    x: 54,
    y: 712,
    size: 9.5,
    font: regular,
    color: muted,
  });

  const bodyLines = [
    'This Mutual Services and Confidentiality Agreement ("Agreement") is entered into between',
    'Northstar Digital Systems, Inc. ("Provider") and the undersigned client ("Client").',
    '',
    '1. SCOPE OF SERVICES. Provider agrees to perform the technical advisory, software',
    'architecture, and design services described in Exhibit A attached hereto in a timely',
    'and workmanlike manner consistent with prevailing industry standards.',
    '',
    '2. CONFIDENTIAL INFORMATION. Each party agrees to hold the other party\'s proprietary',
    'source code, financial information, product roadmaps, and customer records in strict',
    'confidence and to use such information solely to fulfill obligations under this Agreement.',
    '',
    '3. INTELLECTUAL PROPERTY. Upon full payment of applicable fees, all custom deliverables',
    'authored specifically for Client shall become the exclusive property of Client, excluding',
    'Provider\'s pre-existing frameworks and general-purpose engineering tools.',
    '',
    '4. TERM AND TERMINATION. This Agreement remains in effect for twelve (12) months from',
    'the date of execution unless terminated earlier upon thirty (30) days written notice.',
  ];

  let y = 672;
  for (const line of bodyLines) {
    if (line) {
      p1.drawText(line, { x: 54, y, size: 10.5, font: regular, color: ink });
    }
    y -= 17;
  }

  // Exhibit Acknowledgement Box on Page 1
  p1.drawRectangle({
    x: 54,
    y: 160,
    width: 504,
    height: 155,
    borderColor: rgb(0.8, 0.84, 0.9),
    borderWidth: 1,
    color: rgb(0.985, 0.99, 0.998),
  });

  p1.drawText('SECTION 5 — PRELIMINARY ACKNOWLEDGEMENT', {
    x: 72,
    y: 290,
    size: 10.5,
    font: bold,
    color: accent,
  });
  p1.drawText(
    'By signing below, Client acknowledges receipt and review of Section 1 through Section 4.',
    { x: 72, y: 270, size: 9.8, font: italic, color: muted }
  );

  // Horizontal pair: X + Signature line on left, Date line on right
  p1.drawText('X', { x: 74, y: 215, size: 13, font: bold, color: ink });
  p1.drawLine({
    start: { x: 92, y: 212 },
    end: { x: 345, y: 212 },
    thickness: 1,
    color: lineGray,
  });
  p1.drawText('Client Signature', { x: 92, y: 196, size: 9, font: regular, color: muted });

  p1.drawLine({
    start: { x: 385, y: 212 },
    end: { x: 535, y: 212 },
    thickness: 1,
    color: lineGray,
  });
  p1.drawText('Date Signed (MM/DD/YYYY)', { x: 385, y: 196, size: 9, font: regular, color: muted });

  p1.drawText('Page 1 of 2', { x: 280, y: 36, size: 9, font: regular, color: muted });

  // ================= PAGE 2 =================
  const p2 = pdfDoc.addPage([612, 792]);

  p2.drawText('EXECUTION & FINAL ACCEPTANCE', {
    x: 54,
    y: 730,
    size: 13,
    font: bold,
    color: accent,
  });
  p2.drawLine({
    start: { x: 54, y: 720 },
    end: { x: 558, y: 720 },
    thickness: 1,
    color: rgb(0.82, 0.85, 0.9),
  });

  const p2Lines = [
    '5. GOVERNING LAW. This Agreement shall be governed by and construed in accordance',
    'with applicable commercial law, without regard to conflict-of-law principles.',
    '',
    '6. ENTIRE AGREEMENT. This document constitutes the entire understanding between',
    'the parties and supersedes all prior discussions, proposals, and representations.',
    '',
    'IN WITNESS WHEREOF, the parties hereto have executed this Agreement by their duly',
    'authorized representatives as of the dates written below.',
  ];

  y = 682;
  for (const line of p2Lines) {
    if (line) {
      p2.drawText(line, { x: 54, y, size: 10.5, font: regular, color: ink });
    }
    y -= 18;
  }

  // Dual-column signature block: Party A (left) and Party B (right)
  p2.drawText('CLIENT / AUTHORIZED SIGNATORY', {
    x: 54,
    y: 470,
    size: 10,
    font: bold,
    color: accent,
  });
  p2.drawText('PROVIDER — NORTHSTAR DIGITAL', {
    x: 332,
    y: 470,
    size: 10,
    font: bold,
    color: accent,
  });

  // Left Party: Signature + Stacked Date + Distractor Printed Name
  p2.drawLine({ start: { x: 54, y: 400 }, end: { x: 280, y: 400 }, thickness: 1, color: lineGray });
  p2.drawText('Authorized Signature', { x: 54, y: 384, size: 9, font: regular, color: muted });

  p2.drawLine({ start: { x: 54, y: 330 }, end: { x: 215, y: 330 }, thickness: 1, color: lineGray });
  p2.drawText('Date', { x: 54, y: 314, size: 9, font: regular, color: muted });

  p2.drawLine({ start: { x: 54, y: 262 }, end: { x: 280, y: 262 }, thickness: 1, color: lineGray });
  p2.drawText('Printed Name & Title', { x: 54, y: 246, size: 9, font: regular, color: muted });

  // Right Party: Inline labels "Signature: ______" and "Date: ______"
  p2.drawText('Signature:', { x: 332, y: 403, size: 9.5, font: regular, color: ink });
  p2.drawLine({ start: { x: 386, y: 400 }, end: { x: 558, y: 400 }, thickness: 1, color: lineGray });

  p2.drawText('Date:', { x: 332, y: 333, size: 9.5, font: regular, color: ink });
  p2.drawLine({ start: { x: 365, y: 330 }, end: { x: 495, y: 330 }, thickness: 1, color: lineGray });

  p2.drawText('Title:', { x: 332, y: 265, size: 9.5, font: regular, color: ink });
  p2.drawLine({ start: { x: 365, y: 262 }, end: { x: 558, y: 262 }, thickness: 1, color: lineGray });

  p2.drawText('Page 2 of 2', { x: 280, y: 36, size: 9, font: regular, color: muted });

  return pdfDoc.save();
}
