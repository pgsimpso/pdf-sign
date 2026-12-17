import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const OUT_DIR = path.resolve('fixtures/real-docs');

async function buildResidentialLease() {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([612, 792]);

  const ink = rgb(0.1, 0.12, 0.16);
  const muted = rgb(0.35, 0.38, 0.44);
  const line = rgb(0.2, 0.22, 0.28);

  p.drawText('RESIDENTIAL LEASE AGREEMENT', { x: 175, y: 740, size: 15, font: bold, color: ink });
  p.drawLine({ start: { x: 54, y: 728 }, end: { x: 558, y: 728 }, thickness: 1.5, color: ink });

  const info = [
    'Property Address: 742 Evergreen Terrace, Apt 4B, Portland, OR 97205',
    'Lease Start Date: January 1, 2027     Lease End Date: December 31, 2027',
    'Monthly Rent: $2,150.00 due on the 1st of each month   |   Security Deposit: $2,150.00',
    '',
    '1. PREMISES. Landlord leases to Tenant the residential premises identified above for use',
    'solely as a private single-family dwelling. Tenant agrees to maintain the premises in clean',
    'and sanitary condition and to comply with all applicable building and housing codes.',
    '',
    '2. RENT & LATE FEES. Rent is payable in advance on the first day of each calendar month.',
    'A late fee of $50.00 applies if rent is not received within five (5) calendar days.',
    '',
    '3. UTILITIES & MAINTENANCE. Tenant is responsible for electricity, gas, and internet.',
    'Landlord is responsible for structural repairs, water, and municipal waste collection.',
    '',
    'IN WITNESS WHEREOF, Landlord and Tenant have executed this Residential Lease Agreement.',
  ];
  let y = 695;
  for (const t of info) {
    if (t) p.drawText(t, { x: 54, y, size: 10, font: reg, color: ink });
    y -= 17;
  }

  // Two-party dual-column block: Tenant (left) & Landlord (right)
  p.drawText('TENANT', { x: 54, y: 390, size: 10.5, font: bold, color: ink });
  p.drawText('LANDLORD / PROPERTY MANAGER', { x: 325, y: 390, size: 10.5, font: bold, color: ink });

  // Tenant column
  p.drawLine({ start: { x: 54, y: 320 }, end: { x: 278, y: 320 }, thickness: 1, color: line });
  p.drawText('Tenant Signature', { x: 54, y: 304, size: 9, font: reg, color: muted });

  p.drawLine({ start: { x: 54, y: 252 }, end: { x: 200, y: 252 }, thickness: 1, color: line });
  p.drawText('Date', { x: 54, y: 236, size: 9, font: reg, color: muted });

  p.drawLine({ start: { x: 54, y: 185 }, end: { x: 278, y: 185 }, thickness: 1, color: line });
  p.drawText('Printed Name', { x: 54, y: 169, size: 9, font: reg, color: muted });

  // Landlord column
  p.drawLine({ start: { x: 325, y: 320 }, end: { x: 552, y: 320 }, thickness: 1, color: line });
  p.drawText('Landlord Signature', { x: 325, y: 304, size: 9, font: reg, color: muted });

  p.drawLine({ start: { x: 325, y: 252 }, end: { x: 472, y: 252 }, thickness: 1, color: line });
  p.drawText('Date', { x: 325, y: 236, size: 9, font: reg, color: muted });

  p.drawLine({ start: { x: 325, y: 185 }, end: { x: 552, y: 185 }, thickness: 1, color: line });
  p.drawText('Printed Name', { x: 325, y: 169, size: 9, font: reg, color: muted });

  await fs.writeFile(path.join(OUT_DIR, 'residential-lease.pdf'), await doc.save());
}

async function buildHipaaRelease() {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([612, 792]);

  const ink = rgb(0.1, 0.12, 0.16);
  const muted = rgb(0.35, 0.38, 0.44);
  const line = rgb(0.22, 0.25, 0.3);

  p.drawText('AUTHORIZATION FOR RELEASE OF MEDICAL INFORMATION (HIPAA)', {
    x: 54,
    y: 742,
    size: 13,
    font: bold,
    color: ink,
  });
  p.drawLine({ start: { x: 54, y: 730 }, end: { x: 558, y: 730 }, thickness: 1.5, color: ink });

  // Patient demographic distractors (Date of Birth, Phone, Expiration Date!)
  p.drawText('Patient Full Name: Jordan Taylor', { x: 54, y: 696, size: 10, font: reg, color: ink });
  p.drawText('Date of Birth: 04/12/1991', { x: 340, y: 696, size: 10, font: reg, color: ink });
  p.drawText('Phone: (503) 555-0194', { x: 54, y: 672, size: 10, font: reg, color: ink });
  p.drawText('Expiration Date: 12/31/2027', { x: 340, y: 672, size: 10, font: reg, color: ink });

  const body = [
    'I hereby authorize Cascade Health Clinic to disclose my protected health information',
    '(laboratory results, imaging reports, and clinical visit summaries) to the recipient',
    'designated on file for continuity of care and specialist consultation.',
    '',
    'I understand that I may revoke this authorization in writing at any time, except to the',
    'extent that action has already been taken in reliance on it. Treatment, payment, or',
    'eligibility for benefits will not be conditioned on signing this authorization.',
  ];
  let y = 620;
  for (const t of body) {
    if (t) p.drawText(t, { x: 54, y, size: 10.2, font: reg, color: ink });
    y -= 18;
  }

  // Boxed Patient Signature + Date row
  p.drawText('PATIENT OR AUTHORIZED REPRESENTATIVE SIGNATURE', {
    x: 54,
    y: 440,
    size: 10,
    font: bold,
    color: ink,
  });

  // Row 1: Patient Signature + Date Signed
  p.drawLine({ start: { x: 54, y: 360 }, end: { x: 365, y: 360 }, thickness: 1.1, color: line });
  p.drawText('Patient Signature', { x: 54, y: 344, size: 9, font: reg, color: muted });

  p.drawLine({ start: { x: 400, y: 360 }, end: { x: 552, y: 360 }, thickness: 1.1, color: line });
  p.drawText('Date Signed', { x: 400, y: 344, size: 9, font: reg, color: muted });

  // Row 2: Witness Signature + Date
  p.drawLine({ start: { x: 54, y: 260 }, end: { x: 365, y: 260 }, thickness: 1.1, color: line });
  p.drawText('Witness Signature', { x: 54, y: 244, size: 9, font: reg, color: muted });

  p.drawLine({ start: { x: 400, y: 260 }, end: { x: 552, y: 260 }, thickness: 1.1, color: line });
  p.drawText('Date', { x: 400, y: 244, size: 9, font: reg, color: muted });

  await fs.writeFile(path.join(OUT_DIR, 'hipaa-medical-release.pdf'), await doc.save());
}

async function buildPermissionSlip() {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([612, 792]);

  const ink = rgb(0.1, 0.12, 0.16);
  const line = rgb(0.2, 0.22, 0.28);

  p.drawText('OAKRIDGE ELEMENTARY — FIELD TRIP PERMISSION SLIP', {
    x: 78,
    y: 736,
    size: 14,
    font: bold,
    color: ink,
  });
  p.drawText('Destination: Science & Natural History Museum   |   Trip Date: March 14, 2027', {
    x: 78,
    y: 710,
    size: 10,
    font: reg,
    color: ink,
  });

  const body = [
    'Dear Parents and Guardians,',
    '',
    'Our 5th grade class will visit the Science & Natural History Museum by school bus.',
    'Students will depart at 8:45 AM and return before 2:30 PM dismissal. Please pack a',
    'disposable sack lunch and comfortable walking shoes.',
    '',
    'I give permission for my child to participate in this school-sponsored field trip and',
    'authorize school staff to seek emergency medical care if I cannot be reached.',
  ];
  let y = 660;
  for (const t of body) {
    if (t) p.drawText(t, { x: 64, y, size: 10.5, font: reg, color: ink });
    y -= 19;
  }

  p.drawText('Student Name: _________________________________', { x: 64, y: 455, size: 10.5, font: reg, color: ink });
  p.drawText('Emergency Phone: ______________________________', { x: 64, y: 410, size: 10.5, font: reg, color: ink });

  // Classic X signature line + inline Date line
  p.drawText('X', { x: 64, y: 312, size: 14, font: bold, color: ink });
  p.drawLine({ start: { x: 84, y: 310 }, end: { x: 356, y: 310 }, thickness: 1.2, color: line });
  p.drawText('Parent/Guardian Signature', { x: 84, y: 292, size: 9.5, font: reg, color: ink });

  p.drawText('Date:', { x: 382, y: 313, size: 10.5, font: reg, color: ink });
  p.drawLine({ start: { x: 416, y: 310 }, end: { x: 548, y: 310 }, thickness: 1.2, color: line });

  await fs.writeFile(path.join(OUT_DIR, 'school-permission-slip.pdf'), await doc.save());
}

async function buildMutualNda() {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([612, 792]);

  const ink = rgb(0.1, 0.12, 0.16);
  const line = rgb(0.2, 0.22, 0.28);

  p.drawText('MUTUAL NON-DISCLOSURE AGREEMENT', { x: 165, y: 740, size: 14, font: bold, color: ink });
  p.drawText('Effective Date: December 17, 2026', { x: 225, y: 718, size: 10, font: reg, color: ink });

  const body = [
    'This Mutual Non-Disclosure Agreement ("NDA") governs the exchange of confidential business,',
    'technical, and financial information between Party A and Party B for evaluating a potential',
    'commercial partnership.',
    '',
    'Each receiving party agrees to protect confidential information using at least the same',
    'degree of care it uses for its own proprietary information, and not to disclose such',
    'information to any third party without prior written consent.',
    '',
    'AGREED AND ACCEPTED BY THE UNDERSIGNED AUTHORIZED REPRESENTATIVES:',
  ];
  let y = 668;
  for (const t of body) {
    if (t) p.drawText(t, { x: 54, y, size: 10.2, font: reg, color: ink });
    y -= 18;
  }

  // Inline label-left signature & date pair
  p.drawText('Signature:', { x: 54, y: 423, size: 10.5, font: bold, color: ink });
  p.drawLine({ start: { x: 118, y: 420 }, end: { x: 365, y: 420 }, thickness: 1.1, color: line });

  p.drawText('Date:', { x: 392, y: 423, size: 10.5, font: bold, color: ink });
  p.drawLine({ start: { x: 428, y: 420 }, end: { x: 554, y: 420 }, thickness: 1.1, color: line });

  p.drawText('Printed Name:', { x: 54, y: 363, size: 10, font: reg, color: ink });
  p.drawLine({ start: { x: 132, y: 360 }, end: { x: 365, y: 360 }, thickness: 1, color: line });

  await fs.writeFile(path.join(OUT_DIR, 'mutual-nda.pdf'), await doc.save());
}

await fs.mkdir(OUT_DIR, { recursive: true });
await Promise.all([
  buildResidentialLease(),
  buildHipaaRelease(),
  buildPermissionSlip(),
  buildMutualNda(),
]);
console.log('Generated 4 additional real-world signature PDFs in', OUT_DIR);
