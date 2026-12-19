import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { _electron as electron } from 'playwright-core';

const require = createRequire(import.meta.url);
const electronExecutablePath = require('electron');

function parseOutDir() {
  const arg = process.argv.find((a) => a.startsWith('--out='));
  if (arg) return path.resolve(arg.slice('--out='.length));
  return path.resolve(process.cwd(), 'e2e-artifacts');
}

async function createSamplePdfBytes() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const p1 = doc.addPage([612, 792]);
  p1.drawText('YELLOWTAB RUNTIME VERIFICATION CONTRACT', { x: 54, y: 720, size: 14, font: bold, color: rgb(0.1, 0.16, 0.3) });
  p1.drawText('Please sign, date, and print your name below.', { x: 54, y: 690, size: 11, font, color: rgb(0.25, 0.3, 0.4) });
  p1.drawLine({ start: { x: 54, y: 360 }, end: { x: 310, y: 360 }, thickness: 1, color: rgb(0.4, 0.45, 0.55) });
  p1.drawText('Signature', { x: 54, y: 344, size: 9, font, color: rgb(0.4, 0.45, 0.55) });
  p1.drawLine({ start: { x: 350, y: 360 }, end: { x: 540, y: 360 }, thickness: 1, color: rgb(0.4, 0.45, 0.55) });
  p1.drawText('Date', { x: 350, y: 344, size: 9, font, color: rgb(0.4, 0.45, 0.55) });

  const p2 = doc.addPage([612, 792]);
  p2.drawText('PAGE 2 — CONFIRMATION', { x: 54, y: 720, size: 13, font: bold, color: rgb(0.1, 0.16, 0.3) });
  return doc.save();
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

async function main() {
  const outDir = parseOutDir();
  await fs.mkdir(outDir, { recursive: true });
  const tmpUserData = await fs.mkdtemp(path.join(os.tmpdir(), 'yellowtab-e2e-'));
  const consoleErrors = [];
  const pageErrors = [];
  let app = null;

  try {
    const pdfBytes = await createSamplePdfBytes();
    const pdfBase64 = Buffer.from(pdfBytes).toString('base64');

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    app = await electron.launch({
      executablePath: electronExecutablePath,
      args: [process.cwd(), `--user-data-dir=${tmpUserData}`],
      env,
      timeout: 30_000,
    });

    const page = await app.firstWindow({ timeout: 25_000 });
    await page.setViewportSize({ width: 1380, height: 900 });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Welcome screen
    await page.getByRole('heading', { name: 'Fill & Sign' }).waitFor({ timeout: 15_000 });
    await page.screenshot({ path: path.join(outDir, '01-welcome.png') });

    // 2. Open Signature Studio, draw a signature, save it
    await page.getByRole('button', { name: /Signature/i }).click();
    const sigDialog = page.getByRole('dialog');
    await sigDialog.waitFor({ timeout: 5_000 });
    await sigDialog.getByRole('button', { name: 'Draw', exact: true }).click();
    const drawCanvas = sigDialog.locator('canvas');
    const canvasBox = await drawCanvas.boundingBox();
    assert(canvasBox && canvasBox.width > 100, 'Signature draw canvas did not render');
    await page.mouse.move(canvasBox.x + 80, canvasBox.y + canvasBox.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(canvasBox.x + 170, canvasBox.y + canvasBox.height * 0.35, { steps: 8 });
    await page.mouse.move(canvasBox.x + 260, canvasBox.y + canvasBox.height * 0.65, { steps: 8 });
    await page.mouse.move(canvasBox.x + 340, canvasBox.y + canvasBox.height * 0.45, { steps: 8 });
    await page.mouse.up();
    await sigDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await sigDialog.waitFor({ state: 'detached', timeout: 5_000 });

    // 3. Drop generated PDF onto the Welcome dropzone
    await page.evaluate((b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], 'verification-contract.pdf', { type: 'application/pdf' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const zone = document.querySelector('[data-empty-state="pdf-dropzone"]');
      if (!zone) throw new Error('Missing pdf-dropzone');
      zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, pdfBase64);

    const firstPage = page.locator('[data-page-index="0"]');
    await firstPage.waitFor({ timeout: 15_000 });
    await page.locator('[data-page-index="1"]').waitFor({ timeout: 10_000 });
    await page.screenshot({ path: path.join(outDir, '02-workspace.png') });

    const pageBox = await firstPage.boundingBox();
    assert(pageBox && pageBox.width > 200, 'PDF page 1 did not render');

    // 4. Place Signature (S), Date (D), and Text (T)
    await page.keyboard.press('s');
    await page.mouse.click(pageBox.x + pageBox.width * 0.3, pageBox.y + pageBox.height * 0.52);
    await page.locator('[data-stamp-id]').first().waitFor({ timeout: 5_000 });

    await page.keyboard.press('d');
    await page.mouse.click(pageBox.x + pageBox.width * 0.7, pageBox.y + pageBox.height * 0.52);

    await page.keyboard.press('t');
    await page.mouse.click(pageBox.x + pageBox.width * 0.35, pageBox.y + pageBox.height * 0.64);
    await page.keyboard.type('Alex Rivera');
    await page.keyboard.press('Enter');

    const countBeforeUndo = await page.locator('[data-stamp-id]').count();
    assert(countBeforeUndo === 3, `Expected 3 stamps, got ${countBeforeUndo}`);

    // 5. Verify Undo (Ctrl+Z) and Redo (Ctrl+Y)
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    // Text edit recorded before typing + placement -> undo twice or check count drops
    await page.keyboard.press('Control+z');
    const countAfterUndo = await page.locator('[data-stamp-id]').count();
    assert(countAfterUndo === 2, `Expected 2 stamps after Undo, got ${countAfterUndo}`);
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+y');
    const countAfterRedo = await page.locator('[data-stamp-id]').count();
    assert(countAfterRedo === 3, `Expected 3 stamps after Redo, got ${countAfterRedo}`);

    // 6. Verify drag via Pointer Capture moves stamp without error
    const firstStamp = page.locator('[data-stamp-id]').first();
    const beforeDrag = await firstStamp.boundingBox();
    assert(beforeDrag, 'Missing stamp bounding box');
    await page.mouse.move(beforeDrag.x + beforeDrag.width / 2, beforeDrag.y + beforeDrag.height / 2);
    await page.mouse.down();
    await page.mouse.move(beforeDrag.x + beforeDrag.width / 2 + 40, beforeDrag.y + beforeDrag.height / 2 - 20, { steps: 6 });
    await page.mouse.up();
    const afterDrag = await firstStamp.boundingBox();
    assert(afterDrag && Math.abs(afterDrag.x - beforeDrag.x) > 15, 'Stamp did not move after drag');
    await page.screenshot({ path: path.join(outDir, '03-stamped.png') });

    // 6b. Verify TopBar Text Style popover paints strictly above overlapping PDF stamps
    await page.keyboard.press('d');
    await page.mouse.click(pageBox.x + pageBox.width * 0.45, pageBox.y + 90);
    await page.getByRole('button', { name: 'Text style' }).click();
    const textPopover = page.getByRole('dialog', { name: 'Text style' });
    await textPopover.waitFor({ timeout: 5_000 });
    const overlapCheck = await page.evaluate(() => {
      const popover = document.querySelector('[role="dialog"][aria-label="Text style"]');
      if (!popover) return { ok: false, reason: 'missing popover' };
      const pRect = popover.getBoundingClientRect();
      const stamps = Array.from(document.querySelectorAll('[data-stamp-id]'));
      let testedOverlap = false;
      for (const stamp of stamps) {
        const sRect = stamp.getBoundingClientRect();
        const ix0 = Math.max(pRect.left, sRect.left);
        const iy0 = Math.max(pRect.top, sRect.top);
        const ix1 = Math.min(pRect.right, sRect.right);
        const iy1 = Math.min(pRect.bottom, sRect.bottom);
        if (ix1 > ix0 + 4 && iy1 > iy0 + 4) {
          testedOverlap = true;
          const cx = (ix0 + ix1) / 2;
          const cy = (iy0 + iy1) / 2;
          const stack = document.elementsFromPoint(cx, cy);
          const popoverIdx = stack.findIndex((el) => popover.contains(el));
          const stampIdx = stack.findIndex((el) => stamp.contains(el));
          if (popoverIdx === -1 || (stampIdx !== -1 && stampIdx < popoverIdx)) {
            return { ok: false, reason: `stamp painted above popover (stampIdx=${stampIdx}, popoverIdx=${popoverIdx})` };
          }
        }
      }
      return { ok: testedOverlap, reason: testedOverlap ? 'ok' : 'no overlapping stamp tested' };
    });
    assert(overlapCheck.ok, `Text style popover z-index check failed: ${overlapCheck.reason}`);
    await page.screenshot({ path: path.join(outDir, '03b-text-popover-layering.png') });
    await page.keyboard.press('Escape');
    await textPopover.waitFor({ state: 'detached', timeout: 5_000 });
    // Undo the extra overlap-test date stamp so downstream counts remain 3
    await page.keyboard.press('Control+z');

    // 7. Verify Settings modal dialog role & Escape close (without touching PDF behind it)
    await page.getByRole('button', { name: 'Settings' }).click();
    const settingsDialog = page.getByRole('dialog');
    await settingsDialog.waitFor({ timeout: 5_000 });
    await page.screenshot({ path: path.join(outDir, '04-settings.png') });
    await page.keyboard.press('Escape');
    await settingsDialog.waitFor({ state: 'detached', timeout: 5_000 });
    assert((await page.locator('[data-stamp-id]').count()) === 3, 'Closing modal mutated stamps');

    // 8. Close document, verify auto-saved draft appears, and resume it
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Yellowtab' }).click();
    await page.getByText('verification-contract.pdf').waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Resume' }).first().click();
    await page.locator('[data-page-index="0"]').waitFor({ timeout: 15_000 });
    const countAfterResume = await page.locator('[data-stamp-id]').count();
    assert(countAfterResume === 3, `Expected 3 restored stamps after Resume, got ${countAfterResume}`);
    await page.screenshot({ path: path.join(outDir, '05-resumed.png') });

    assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join('; ')}`);
    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);

    const report = {
      ok: true,
      verifiedAt: new Date().toISOString(),
      screenshots: ['01-welcome.png', '02-workspace.png', '03-stamped.png', '04-settings.png', '05-resumed.png'],
      stampsPlaced: 3,
      stampsAfterResume: countAfterResume,
      consoleErrors,
      pageErrors,
    };
    await fs.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`E2E verification PASSED. Artifacts saved to ${outDir}`);
  } finally {
    if (app) await app.close().catch(() => {});
    await fs.rm(tmpUserData, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('E2E verification FAILED:', err);
  process.exit(1);
});
