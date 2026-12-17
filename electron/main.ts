import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { AppUpdaterController } from './updater';

interface SigBase {
  id: string; name: string; width: number; height: number; createdAt: string;
  sourceType: 'image' | 'drawn' | 'typed'; inkColor: 'original' | 'black' | 'blue' | 'navy';
  assetKind?: 'signature' | 'initials';
}
type SigRecord = SigBase & { fileName: string };
type SigPayload = SigBase & { dataUrl: string };
interface AppSettings {
  defaultDateFormat: 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY' | 'DD/MM/YYYY';
  autoDetectOnLoad: boolean; enableOcrFallback: boolean; detectionThreshold: number;
  activeSignatureId: string | null; activeInitialsId?: string | null;
  autoCheckUpdates?: boolean;
}
interface DiskMeta { signatures: SigRecord[]; settings: AppSettings; }

const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY', autoDetectOnLoad: true, enableOcrFallback: true, detectionThreshold: 0.52,
  activeSignatureId: null, activeInitialsId: null, autoCheckUpdates: true,
};
const sanitize = (r?: Partial<AppSettings>): AppSettings => ({
  defaultDateFormat: r?.defaultDateFormat ?? DEFAULT_SETTINGS.defaultDateFormat,
  autoDetectOnLoad: typeof r?.autoDetectOnLoad === 'boolean' ? r.autoDetectOnLoad : true,
  enableOcrFallback: typeof r?.enableOcrFallback === 'boolean' ? r.enableOcrFallback : true,
  detectionThreshold: typeof r?.detectionThreshold === 'number' && Number.isFinite(r.detectionThreshold) ? r.detectionThreshold : 0.52,
  activeSignatureId: typeof r?.activeSignatureId === 'string' ? r.activeSignatureId : null,
  activeInitialsId: typeof r?.activeInitialsId === 'string' ? r.activeInitialsId : null,
  autoCheckUpdates: typeof r?.autoCheckUpdates === 'boolean' ? r.autoCheckUpdates : true,
});

let mainWindow: BrowserWindow | null = null;
let updater: AppUpdaterController | null = null;
let ocrWorkerPromise: Promise<import('tesseract.js').Worker> | null = null;
const storeDir = () => path.join(app.getPath('userData'), 'yellowtab-vault');
const sigsDir = () => path.join(storeDir(), 'signatures');
const metaPath = () => path.join(storeDir(), 'store.json');

const resetOcrWorker = () => {
  ocrWorkerPromise?.then((w) => w.terminate().catch(() => {})).catch(() => {});
  ocrWorkerPromise = null;
};

async function ensureTessdataDir(): Promise<string> {
  const dir = path.join(storeDir(), 'tessdata');
  await fs.mkdir(dir, { recursive: true });
  const rawFile = path.join(dir, 'eng.traineddata');
  try { if ((await fs.stat(rawFile)).size > 1_000_000) return dir; } catch {}
  const candidates = [
    path.join(process.resourcesPath || '', 'tessdata', 'eng.traineddata.gz'),
    path.join(__dirname, '..', 'dist', 'tessdata', 'eng.traineddata.gz'),
    path.join(__dirname, '..', 'public', 'tessdata', 'eng.traineddata.gz'),
  ];
  let gz = candidates[1];
  for (const f of candidates) { try { await fs.access(f); gz = f; break; } catch {} }
  await fs.writeFile(rawFile, zlib.gunzipSync(await fs.readFile(gz)));
  return dir;
}

function resolveUnpackedTesseractWorkerPath(): string | undefined {
  try {
    const resolved = require.resolve('tesseract.js/src/worker-script/node/index.js');
    const unpacked = resolved.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
    if (unpacked !== resolved && fsSync.existsSync(unpacked)) return unpacked;
  } catch {}
  return undefined;
}

async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const Tesseract = await import('tesseract.js');
      const cachePath = await ensureTessdataDir();
      const workerPath = resolveUnpackedTesseractWorkerPath();
      return new Promise<import('tesseract.js').Worker>((res, rej) => {
        let done = false;
        const fail = (e: unknown) => { if (!done) { done = true; clearTimeout(t); rej(e instanceof Error ? e : new Error(String(e))); } };
        const t = setTimeout(() => fail(new Error('Local OCR worker init timed out after 20s.')), 20000);
        const opts: Partial<import('tesseract.js').WorkerOptions> = { cachePath, cacheMethod: 'readOnly', errorHandler: fail };
        if (workerPath) opts.workerPath = workerPath;
        Tesseract.createWorker('eng', 1, opts)
          .then((w) => { if (!done) { done = true; clearTimeout(t); res(w); } else w.terminate().catch(() => {}); })
          .catch(fail);
      });
    })().catch((e) => { ocrWorkerPromise = null; throw e; });
  }
  return ocrWorkerPromise;
}

async function runNodeOcr(pngDataUrl: string) {
  try {
    const buf = Buffer.from(pngDataUrl.slice(pngDataUrl.indexOf(',') + 1), 'base64');
    const res = await Promise.race([
      (await getOcrWorker()).recognize(buf),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('OCR recognition timed out after 30s.')), 30000)),
    ]);
    const words = (res.data.words ?? [])
      .filter((w) => w.text?.trim() && w.bbox)
      .map(({ text, confidence, bbox: { x0, y0, x1, y1 } }) => ({ text: text.trim(), confidence, bbox: { x0, y0, x1, y1 } }));
    return { ok: true, words };
  } catch (err) {
    resetOcrWorker();
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function readMeta(): Promise<DiskMeta> {
  await fs.mkdir(sigsDir(), { recursive: true });
  try {
    const p = JSON.parse(await fs.readFile(metaPath(), 'utf-8')) as Partial<DiskMeta>;
    return { signatures: Array.isArray(p.signatures) ? p.signatures : [], settings: sanitize(p.settings) };
  } catch {
    return { signatures: [], settings: { ...DEFAULT_SETTINGS } };
  }
}

async function writeMeta(meta: DiskMeta) {
  await fs.mkdir(sigsDir(), { recursive: true });
  await fs.writeFile(metaPath(), JSON.stringify(meta, null, 2), 'utf-8');
}

function resolveWindowIcon(): string | undefined {
  const name = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = [
    path.join(process.resourcesPath || '', name),
    path.join(__dirname, '..', 'build', name),
  ];
  return candidates.find((p) => fsSync.existsSync(p));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 640, title: 'Yellowtab — Click-to-Sign PDF', backgroundColor: '#f1f5f9',
    icon: resolveWindowIcon(),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
  if (!app.isPackaged && process.env.NODE_ENV !== 'production') {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173').catch(() => mainWindow?.loadFile(distIndex));
  } else mainWindow.loadFile(distIndex);
  mainWindow.on('closed', () => { mainWindow = null; });
}

function registerIpc() {
  const pdfFilter = [{ name: 'PDF Documents', extensions: ['pdf'] }];
  ipcMain.handle('pdf:open-dialog', async () => {
    const res = await dialog.showOpenDialog({ title: 'Open PDF Document', properties: ['openFile'], filters: pdfFilter });
    if (res.canceled || !res.filePaths.length) return null;
    const filePath = res.filePaths[0];
    return { filePath, fileName: path.basename(filePath), bytes: new Uint8Array(await fs.readFile(filePath)) };
  });
  ipcMain.handle('pdf:save-dialog', async (_e, { defaultName, bytes }: { defaultName: string; bytes: number[] }) => {
    const res = await dialog.showSaveDialog({ title: 'Save Signed PDF', defaultPath: defaultName, filters: pdfFilter });
    if (res.canceled || !res.filePath) return { saved: false };
    try { await fs.writeFile(res.filePath, Buffer.from(bytes)); return { saved: true, filePath: res.filePath }; }
    catch (err) { return { saved: false, error: err instanceof Error ? err.message : 'Failed to write PDF file.' }; }
  });
  ipcMain.handle('shell:reveal', (_e, p: string) => { if (p) shell.showItemInFolder(p); });
  ipcMain.handle('shell:open', async (_e, p: string) => { if (p) await shell.openPath(p); });
  ipcMain.handle('store:load', async () => {
    const meta = await readMeta();
    const signatures: SigPayload[] = [];
    for (const { fileName, ...rest } of meta.signatures) {
      try { signatures.push({ ...rest, dataUrl: `data:image/png;base64,${(await fs.readFile(path.join(sigsDir(), fileName))).toString('base64')}` }); } catch {}
    }
    return { signatures, settings: meta.settings };
  });
  ipcMain.handle('store:save-signatures', async (_e, { signatures, activeSignatureId, activeInitialsId }: { signatures: SigPayload[]; activeSignatureId: string | null; activeInitialsId?: string | null }) => {
    const meta = await readMeta();
    const kept = new Set<string>(), records: SigRecord[] = [];
    for (const { dataUrl, ...rest } of signatures) {
      const fileName = `${rest.id.replace(/[^a-zA-Z0-9_-]/g, '')}.png`;
      kept.add(fileName);
      await fs.writeFile(path.join(sigsDir(), fileName), Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
      records.push({ ...rest, fileName });
    }
    try { for (const f of await fs.readdir(sigsDir())) if (f.endsWith('.png') && !kept.has(f)) await fs.unlink(path.join(sigsDir(), f)).catch(() => {}); } catch {}
    meta.signatures = records;
    meta.settings.activeSignatureId = activeSignatureId;
    if (activeInitialsId !== undefined) meta.settings.activeInitialsId = activeInitialsId;
    await writeMeta(meta);
  });
  ipcMain.handle('store:save-settings', async (_e, settings: AppSettings) => {
    const meta = await readMeta();
    meta.settings = sanitize(settings);
    await writeMeta(meta);
  });
  ipcMain.handle('ocr:recognize', (_e, { pngDataUrl }: { pngDataUrl: string }) => runNodeOcr(pngDataUrl));
  ipcMain.handle('updater:get-state', () => updater?.getState() ?? null);
  ipcMain.handle('updater:check', () => updater?.checkForUpdates(false) ?? null);
  ipcMain.handle('updater:download', () => updater?.downloadUpdate() ?? { ok: false, error: 'Updater not ready.' });
  ipcMain.handle('updater:install', () => { updater?.installUpdate(); });
  ipcMain.handle('shell:open-external', (_e, url: string) => updater?.openExternalUrl(url));
}

app.whenReady().then(async () => {
  updater = new AppUpdaterController(() => mainWindow);
  const isMac = process.platform === 'darwin';
  const checkUpdateItem: Electron.MenuItemConstructorOptions = {
    label: 'Check for Updates…',
    click: () => { void updater?.checkForUpdates(false); },
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ label: app.name, submenu: [{ role: 'about' }, checkUpdateItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] as Electron.MenuItemConstructorOptions[] }] : []),
    { label: 'File', submenu: [{ role: isMac ? 'close' : 'quit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    ...(!isMac ? [{ label: 'Help', submenu: [checkUpdateItem] as Electron.MenuItemConstructorOptions[] }] : []),
  ]));
  registerIpc();
  createWindow();

  const meta = await readMeta();
  if (meta.settings.autoCheckUpdates !== false) {
    setTimeout(() => { void updater?.checkForUpdates(true); }, 3500);
  }

  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('before-quit', resetOcrWorker);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
