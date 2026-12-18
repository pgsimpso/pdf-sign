import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { AppUpdaterController, type UpdateChannel } from './updater';
import { normalizeUpdateChannel } from './releaseTrack';
import { SessionStore, type SessionSaveRequest } from './sessionStore';

interface SigBase {
  id: string; name: string; width: number; height: number; createdAt: string;
  sourceType: 'image' | 'drawn' | 'typed'; inkColor: 'original' | 'black' | 'blue' | 'navy';
  assetKind?: 'signature' | 'initials';
}
type SigRecord = SigBase & { fileName: string };
type SigPayload = SigBase & { dataUrl: string };
interface AppSettings {
  defaultDateFormat: 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY' | 'DD/MM/YYYY';
  activeSignatureId: string | null;
  activeInitialsId?: string | null;
  autoCheckUpdates?: boolean;
  updateChannel?: UpdateChannel;
}
interface DiskMeta { signatures: SigRecord[]; settings: AppSettings; }

const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY',
  activeSignatureId: null,
  activeInitialsId: null,
  autoCheckUpdates: true,
  updateChannel: 'stable',
};
const sanitize = (r?: Partial<AppSettings>): AppSettings => ({
  defaultDateFormat: r?.defaultDateFormat ?? DEFAULT_SETTINGS.defaultDateFormat,
  activeSignatureId: typeof r?.activeSignatureId === 'string' ? r.activeSignatureId : null,
  activeInitialsId: typeof r?.activeInitialsId === 'string' ? r.activeInitialsId : null,
  autoCheckUpdates: typeof r?.autoCheckUpdates === 'boolean' ? r.autoCheckUpdates : true,
  updateChannel: normalizeUpdateChannel(r?.updateChannel, app.getVersion()),
});

let mainWindow: BrowserWindow | null = null;
let updater: AppUpdaterController | null = null;
let sessionStore: SessionStore | null = null;
const storeDir = () => path.join(app.getPath('userData'), 'yellowtab-vault');
const sigsDir = () => path.join(storeDir(), 'signatures');
const sessionsDir = () => path.join(storeDir(), 'sessions');
const metaPath = () => path.join(storeDir(), 'store.json');
const getSessionStore = () => (sessionStore ??= new SessionStore(sessionsDir()));

async function readMeta(): Promise<DiskMeta> {
  await fs.mkdir(sigsDir(), { recursive: true });
  try {
    const p = JSON.parse(await fs.readFile(metaPath(), 'utf-8')) as Partial<DiskMeta>;
    return { signatures: Array.isArray(p.signatures) ? p.signatures : [], settings: sanitize(p.settings) };
  } catch {
    return { signatures: [], settings: sanitize() };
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
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 640, title: 'Yellowtab — Fill & Sign PDF', backgroundColor: '#f1f5f9',
    icon: resolveWindowIcon(),
    autoHideMenuBar: !isMac,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  if (!isMac) {
    mainWindow.setMenu(null);
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F11' && !input.control && !input.alt && !input.meta) {
        event.preventDefault();
        mainWindow?.setFullScreen(!mainWindow.isFullScreen());
      } else if (
        input.key === 'F12' ||
        (input.control && input.shift && input.key.toLowerCase() === 'i')
      ) {
        event.preventDefault();
        mainWindow?.webContents.toggleDevTools();
      } else if (!app.isPackaged && input.control && input.shift && input.key.toLowerCase() === 'r') {
        event.preventDefault();
        mainWindow?.webContents.reloadIgnoringCache();
      }
    });
  }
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
    if (meta.settings.updateChannel) {
      updater?.setChannel(meta.settings.updateChannel);
    }
  });
  ipcMain.handle('session:list', () => getSessionStore().listSessions());
  ipcMain.handle('session:save', (_e, request: SessionSaveRequest) => getSessionStore().saveSession(request));
  ipcMain.on('session:flush-sync', (event, request: SessionSaveRequest) => {
    event.returnValue = getSessionStore().saveSessionSync(request);
  });
  ipcMain.handle('session:load', (_e, sessionId: string) => getSessionStore().loadSession(sessionId));
  ipcMain.handle('session:delete', (_e, sessionId: string) => getSessionStore().deleteSession(sessionId));
  ipcMain.handle('session:clear', () => getSessionStore().clearSessions());
  ipcMain.handle('updater:get-state', () => updater?.getState() ?? null);
  ipcMain.handle('updater:check', (_e, silent?: boolean) => updater?.checkForUpdates(Boolean(silent)) ?? null);
  ipcMain.handle('updater:download', () => updater?.downloadUpdate() ?? { ok: false, error: 'Updater not ready.' });
  ipcMain.handle('updater:install', () => { updater?.installUpdate(); });
  ipcMain.handle('shell:open-external', (_e, url: string) => updater?.openExternalUrl(url));
  ipcMain.handle('window:toggle-fullscreen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });
  ipcMain.handle('window:toggle-devtools', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.toggleDevTools();
    }
  });
  ipcMain.handle('app:quit', () => { app.quit(); });
}

app.whenReady().then(async () => {
  const meta = await readMeta();
  updater = new AppUpdaterController(() => mainWindow, meta.settings.updateChannel);
  const isMac = process.platform === 'darwin';
  if (isMac) {
    const checkUpdateItem: Electron.MenuItemConstructorOptions = {
      label: 'Check for Updates…',
      click: () => { void updater?.checkForUpdates(false); },
    };
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: [{ role: 'about' }, checkUpdateItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] as Electron.MenuItemConstructorOptions[] },
      { label: 'File', submenu: [{ role: 'close' }] },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }
  registerIpc();
  createWindow();

  if (meta.settings.autoCheckUpdates !== false) {
    setTimeout(() => { void updater?.checkForUpdates(true); }, 3500);
  }

  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
