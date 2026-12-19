import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib';

const P1_BODY = [
  'This Mutual Services and Confidentiality Agreement ("Agreement") is entered into between',
  'Northstar Digital Systems, Inc. ("Provider") and the undersigned client ("Client").', '',
  '1. SCOPE OF SERVICES. Provider agrees to perform the technical advisory, software',
  'architecture, and design services described in Exhibit A in a timely and workmanlike manner.', '',
  '2. CONFIDENTIAL INFORMATION. Each party agrees to hold the other party\'s proprietary',
  'source code, financial information, and customer records in strict confidence.', '',
  '3. INTELLECTUAL PROPERTY. Upon full payment, all custom deliverables authored specifically',
  'for Client shall become the exclusive property of Client.', '',
  '4. TERM AND TERMINATION. This Agreement remains in effect for twelve (12) months from',
  'the date of execution unless terminated earlier upon thirty (30) days written notice.',
];

const P2_BODY = [
  '5. GOVERNING LAW. This Agreement shall be governed by applicable commercial law.', '',
  '6. ENTIRE AGREEMENT. This document supersedes all prior discussions and representations.', '',
  'IN WITNESS WHEREOF, the parties hereto have executed this Agreement by their duly',
  'authorized representatives as of the dates written below.',
];

export async function generateSampleContractPdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const [regular, bold, italic] = await Promise.all([
    pdfDoc.embedFont(StandardFonts.Helvetica), pdfDoc.embedFont(StandardFonts.HelveticaBold), pdfDoc.embedFont(StandardFonts.HelveticaOblique),
  ]);
  const [ink, muted, accent, lineGray] = [rgb(0.11, 0.15, 0.22), rgb(0.38, 0.44, 0.52), rgb(0.11, 0.22, 0.44), rgb(0.25, 0.3, 0.38)];
  const rule = (p: PDFPage, x0: number, x1: number, y: number, color = lineGray) =>
    p.drawLine({ start: { x: x0, y }, end: { x: x1, y }, thickness: 1, color });
  const drawBody = (p: PDFPage, lines: string[], startY: number, step: number) =>
    lines.forEach((l, i) => l && p.drawText(l, { x: 54, y: startY - i * step, size: 10.5, font: regular, color: ink }));

  const p1 = pdfDoc.addPage([612, 792]);
  p1.drawRectangle({ x: 54, y: 730, width: 504, height: 3, color: accent });
  p1.drawText('MUTUAL SERVICES & CONFIDENTIALITY AGREEMENT', { x: 54, y: 744, size: 14, font: bold, color: accent });
  p1.drawText('Document ID: SF-2026-0842   |   Effective Date: December 17, 2026', { x: 54, y: 712, size: 9.5, font: regular, color: muted });
  drawBody(p1, P1_BODY, 672, 17);

  p1.drawRectangle({ x: 54, y: 160, width: 504, height: 155, borderColor: rgb(0.8, 0.84, 0.9), borderWidth: 1, color: rgb(0.985, 0.99, 0.998) });
  p1.drawText('SECTION 5 — PRELIMINARY ACKNOWLEDGEMENT', { x: 72, y: 290, size: 10.5, font: bold, color: accent });
  p1.drawText('By signing below, Client acknowledges receipt and review of Section 1 through Section 4.', { x: 72, y: 270, size: 9.8, font: italic, color: muted });
  p1.drawText('X', { x: 74, y: 215, size: 13, font: bold, color: ink });
  rule(p1, 92, 345, 212); p1.drawText('Client Signature', { x: 92, y: 196, size: 9, font: regular, color: muted });
  rule(p1, 385, 535, 212); p1.drawText('Date Signed (MM/DD/YYYY)', { x: 385, y: 196, size: 9, font: regular, color: muted });
  p1.drawText('Page 1 of 2', { x: 280, y: 36, size: 9, font: regular, color: muted });

  const p2 = pdfDoc.addPage([612, 792]);
  p2.drawText('EXECUTION & FINAL ACCEPTANCE', { x: 54, y: 730, size: 13, font: bold, color: accent });
  rule(p2, 54, 558, 720, rgb(0.82, 0.85, 0.9));
  drawBody(p2, P2_BODY, 682, 18);
  p2.drawText('CLIENT / AUTHORIZED SIGNATORY', { x: 54, y: 470, size: 10, font: bold, color: accent });
  p2.drawText('PROVIDER — NORTHSTAR DIGITAL', { x: 332, y: 470, size: 10, font: bold, color: accent });

  ([[400, 280, 'Authorized Signature'], [330, 215, 'Date'], [262, 280, 'Printed Name & Title']] as const).forEach(([y, x1, label]) => {
    rule(p2, 54, x1, y); p2.drawText(label, { x: 54, y: y - 16, size: 9, font: regular, color: muted });
  });
  ([[400, 386, 558, 'Signature:'], [330, 365, 495, 'Date:'], [262, 365, 558, 'Title:']] as const).forEach(([y, x0, x1, label]) => {
    p2.drawText(label, { x: 332, y: y + 3, size: 9.5, font: regular, color: ink }); rule(p2, x0, x1, y);
  });

  p2.drawText('Page 2 of 2', { x: 280, y: 36, size: 9, font: regular, color: muted });
  return pdfDoc.save();
}
