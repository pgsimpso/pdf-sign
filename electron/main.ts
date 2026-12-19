import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell } from 'electron';
import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AppSettings, SessionSaveRequest, SignatureAsset } from '../shared/types';
import { sanitizeAppSettings } from '../shared/settings';
import { resolveAppRoot } from './paths';
import { AppUpdaterController } from './updater';
import { normalizeUpdateChannel } from './releaseTrack';
import { SessionStore } from './sessionStore';
import {
  type AppUrlPolicy,
  MAX_OPEN_PDF_BYTES,
  MAX_SIGNATURES_COUNT,
  MAX_SIGNATURE_BYTES,
  PRODUCTION_CSP,
  decodeAndValidatePngDataUrl,
  isAllowedDevServerUrl,
  isAllowedRendererRequestUrl,
  isPngBuffer,
  isSafeLocalPdfPath,
  isTrustedAppUrl,
  resolvePathInsideDir,
  sanitizeSavedFileName,
  sanitizeSignatureId,
} from './security';
import { PRIVATE_DIR_MODE, type VaultCipher, initVaultCipher, writeFileAtomic } from './vaultCrypto';

type SigRecord = Omit<SignatureAsset, 'dataUrl'> & { fileName: string };
type SigPayload = SignatureAsset;
interface DiskMeta {
  signatures: SigRecord[];
  settings: AppSettings;
}

const sanitize = (raw?: Partial<AppSettings>): AppSettings =>
  sanitizeAppSettings(raw, (channel) => normalizeUpdateChannel(channel, app.getVersion()));

const appRoot = resolveAppRoot(__dirname);
const distIndexPath = path.join(appRoot, 'dist', 'index.html');
const devServerUrl =
  !app.isPackaged && process.env.NODE_ENV !== 'production'
    ? (isAllowedDevServerUrl(process.env.VITE_DEV_SERVER_URL)
      ? process.env.VITE_DEV_SERVER_URL!.trim()
      : 'http://localhost:5173')
    : undefined;
const appUrlPolicy: AppUrlPolicy = {
  isPackaged: app.isPackaged,
  distIndexPath,
  devServerUrl,
};

const savedPdfPaths = new Set<string>();
const sigContentHashes = new Map<string, string>();
let metaQueue: Promise<unknown> = Promise.resolve();
let mainWindow: BrowserWindow | null = null;
let updater: AppUpdaterController | null = null;
let sessionStore: SessionStore | null = null;
let vaultCipher: VaultCipher | null = null;

function enqueueMetaOp<T>(task: () => Promise<T>): Promise<T> {
  const next = metaQueue.then(task, task);
  metaQueue = next.then(() => undefined, () => undefined);
  return next;
}

const hashBuffer = (buf: Buffer): string => crypto.createHash('sha256').update(buf).digest('hex');

const storeDir = () => path.join(app.getPath('userData'), 'yellowtab-vault');
const sigsDir = () => path.join(storeDir(), 'signatures');
const sessionsDir = () => path.join(storeDir(), 'sessions');
const metaPath = () => path.join(storeDir(), 'store.json');
const getSessionStore = () => (sessionStore ??= new SessionStore(sessionsDir(), { cipher: vaultCipher }));

function assertTrustedSender(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): void {
  const isMainSender = Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
  const frameUrl = event.senderFrame?.url;
  if (!isMainSender || !isTrustedAppUrl(frameUrl, appUrlPolicy)) {
    throw new Error('Unauthorized IPC sender.');
  }
}

async function ensurePrivateDirs(): Promise<void> {
  await fs.mkdir(storeDir(), { recursive: true, mode: PRIVATE_DIR_MODE });
  await fs.chmod(storeDir(), PRIVATE_DIR_MODE).catch(() => {});
  await fs.mkdir(sigsDir(), { recursive: true, mode: PRIVATE_DIR_MODE });
  await fs.chmod(sigsDir(), PRIVATE_DIR_MODE).catch(() => {});
}

async function readMeta(): Promise<DiskMeta> {
  await ensurePrivateDirs();
  let raw: Buffer;
  try {
    raw = await fs.readFile(metaPath());
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return { signatures: [], settings: sanitize() };
    }
    throw err;
  }
  const text = vaultCipher ? vaultCipher.decryptText(raw) : raw.toString('utf-8');
  const p = JSON.parse(text) as Partial<DiskMeta>;
  return { signatures: Array.isArray(p.signatures) ? p.signatures : [], settings: sanitize(p.settings) };
}

async function writeMeta(meta: DiskMeta) {
  await ensurePrivateDirs();
  const serialized = JSON.stringify(meta, null, 2);
  const payload = vaultCipher ? vaultCipher.encryptText(serialized) : Buffer.from(serialized, 'utf-8');
  await writeFileAtomic(metaPath(), payload);
}

function resolveWindowIcon(): string | undefined {
  const name = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = [
    path.join(process.resourcesPath || '', name),
    path.join(appRoot, 'build', name),
  ];
  return candidates.find((p) => fsSync.existsSync(p));
}

function configureSessionSecurity(): void {
  const defaultSession = session.defaultSession;
  defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  defaultSession.setPermissionCheckHandler(() => false);
  defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedRendererRequestUrl(details.url, appUrlPolicy) });
  });
  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith('http:') && !details.url.startsWith('https:')) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const headers: Record<string, string[]> = { ...(details.responseHeaders ?? {}) };
    headers['X-Content-Type-Options'] = ['nosniff'];
    if (app.isPackaged) {
      headers['Content-Security-Policy'] = [`${PRODUCTION_CSP}; frame-ancestors 'none'`];
    }
    callback({ responseHeaders: headers });
  });
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 640, title: 'Yellowtab — Fill & Sign PDF', backgroundColor: '#f1f5f9',
    icon: resolveWindowIcon(),
    autoHideMenuBar: !isMac,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url, appUrlPolicy)) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  if (!isMac) {
    mainWindow.setMenu(null);
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F11' && !input.control && !input.alt && !input.meta) {
        event.preventDefault();
        mainWindow?.setFullScreen(!mainWindow.isFullScreen());
      } else if (
        !app.isPackaged &&
        (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))
      ) {
        event.preventDefault();
        mainWindow?.webContents.toggleDevTools();
      } else if (!app.isPackaged && input.control && input.shift && input.key.toLowerCase() === 'r') {
        event.preventDefault();
        mainWindow?.webContents.reloadIgnoringCache();
      }
    });
  }

  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl).catch(() => mainWindow?.loadFile(distIndexPath));
  } else {
    mainWindow.loadFile(distIndexPath);
  }
  mainWindow.on('closed', () => { mainWindow = null; });
}

function registerIpc() {
  const pdfFilter = [{ name: 'PDF Documents', extensions: ['pdf'] }];

  ipcMain.handle('pdf:open-dialog', async (e) => {
    assertTrustedSender(e);
    const res = await dialog.showOpenDialog({ title: 'Open PDF Document', properties: ['openFile'], filters: pdfFilter });
    if (res.canceled || !res.filePaths.length) return null;
    const filePath = res.filePaths[0];
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_OPEN_PDF_BYTES) {
      throw new Error('PDF exceeds the 100 MB maximum file size.');
    }
    return { fileName: path.basename(filePath), bytes: new Uint8Array(await fs.readFile(filePath)) };
  });

  ipcMain.handle('pdf:save-dialog', async (e, { defaultName, bytes }: { defaultName: string; bytes: Uint8Array | number[] }) => {
    assertTrustedSender(e);
    const safeDefault = sanitizeSavedFileName(defaultName);
    const buf =
      bytes instanceof Uint8Array
        ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : Array.isArray(bytes)
          ? Buffer.from(bytes)
          : null;
    if (!buf) {
      return { saved: false, error: 'Invalid PDF data.' };
    }
    if (buf.byteLength > MAX_OPEN_PDF_BYTES) {
      return { saved: false, error: 'PDF exceeds the 100 MB maximum file size.' };
    }
    const res = await dialog.showSaveDialog({ title: 'Save Signed PDF', defaultPath: safeDefault, filters: pdfFilter });
    if (res.canceled || !res.filePath) return { saved: false };
    try {
      await fs.writeFile(res.filePath, buf);
      savedPdfPaths.add(path.resolve(res.filePath));
      return { saved: true, filePath: res.filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : 'Failed to write PDF file.' };
    }
  });

  ipcMain.handle('shell:reveal', (e, p: string) => {
    assertTrustedSender(e);
    if (!isSafeLocalPdfPath(p)) return;
    const resolved = path.resolve(p);
    if (!savedPdfPaths.has(resolved)) return;
    shell.showItemInFolder(resolved);
  });

  ipcMain.handle('shell:open', async (e, p: string) => {
    assertTrustedSender(e);
    if (!isSafeLocalPdfPath(p)) return;
    const resolved = path.resolve(p);
    if (!savedPdfPaths.has(resolved)) return;
    await shell.openPath(resolved);
  });

  ipcMain.handle('store:load', async (e) => {
    assertTrustedSender(e);
    return enqueueMetaOp(async () => {
      const meta = await readMeta();
      const signatures: SigPayload[] = [];
      for (const { fileName, ...rest } of meta.signatures) {
        const sigPath = resolvePathInsideDir(sigsDir(), fileName);
        if (!sigPath) continue;
        try {
          const raw = await fs.readFile(sigPath);
          const pngBytes = vaultCipher ? vaultCipher.decrypt(raw) : raw;
          if (!isPngBuffer(pngBytes)) continue;
          sigContentHashes.set(rest.id, hashBuffer(pngBytes));
          signatures.push({ ...rest, dataUrl: `data:image/png;base64,${pngBytes.toString('base64')}` });
        } catch {}
      }
      return { signatures, settings: meta.settings };
    });
  });

  ipcMain.handle(
    'store:save-signatures',
    async (
      e,
      { signatures, activeSignatureId, activeInitialsId }: { signatures: SigPayload[]; activeSignatureId: string | null; activeInitialsId?: string | null }
    ) => {
      assertTrustedSender(e);
      if (!Array.isArray(signatures) || signatures.length > MAX_SIGNATURES_COUNT) {
        throw new Error(`Cannot save more than ${MAX_SIGNATURES_COUNT} signatures.`);
      }
      return enqueueMetaOp(async () => {
        const meta = await readMeta();
        const previousIds = new Set(meta.signatures.map((s) => s.id));
        const kept = new Set<string>();
        const nextIds = new Set<string>();
        const records: SigRecord[] = [];

        for (const sig of signatures) {
          const safeId = sanitizeSignatureId(sig?.id);
          const pngBuf = decodeAndValidatePngDataUrl(sig?.dataUrl, MAX_SIGNATURE_BYTES);
          const fileName = `${safeId}.png`;
          const sigPath = resolvePathInsideDir(sigsDir(), fileName);
          if (!sigPath) throw new Error('Invalid signature file path.');

          const nextHash = hashBuffer(pngBuf);
          const needsWrite = sigContentHashes.get(safeId) !== nextHash || !fsSync.existsSync(sigPath);
          if (needsWrite) {
            const payload = vaultCipher ? vaultCipher.encrypt(pngBuf) : pngBuf;
            await writeFileAtomic(sigPath, payload);
            sigContentHashes.set(safeId, nextHash);
          }

          kept.add(fileName);
          nextIds.add(safeId);
          records.push({
            id: safeId,
            name: typeof sig.name === 'string' ? sig.name.slice(0, 120) : 'Signature',
            width: typeof sig.width === 'number' && Number.isFinite(sig.width) ? sig.width : 400,
            height: typeof sig.height === 'number' && Number.isFinite(sig.height) ? sig.height : 140,
            createdAt: typeof sig.createdAt === 'string' ? sig.createdAt : new Date().toISOString(),
            sourceType: sig.sourceType === 'image' || sig.sourceType === 'drawn' || sig.sourceType === 'typed' ? sig.sourceType : 'drawn',
            inkColor:
              sig.inkColor === 'original' || sig.inkColor === 'black' || sig.inkColor === 'blue' || sig.inkColor === 'navy'
                ? sig.inkColor
                : 'original',
            assetKind: sig.assetKind === 'initials' ? 'initials' : 'signature',
            fileName,
          });
        }

        const deletedIds = [...previousIds].filter((id) => !nextIds.has(id));
        if (deletedIds.length > 0) {
          for (const id of deletedIds) sigContentHashes.delete(id);
          await getSessionStore().purgeSignatureIds(deletedIds);
        }

        try {
          for (const f of await fs.readdir(sigsDir())) {
            if (f.endsWith('.png') && !kept.has(f)) {
              const target = resolvePathInsideDir(sigsDir(), f);
              if (target) await fs.unlink(target).catch(() => {});
            }
          }
        } catch {}

        meta.signatures = records;
        meta.settings.activeSignatureId = typeof activeSignatureId === 'string' ? activeSignatureId : null;
        if (activeInitialsId !== undefined) {
          meta.settings.activeInitialsId = typeof activeInitialsId === 'string' ? activeInitialsId : null;
        }
        await writeMeta(meta);
      });
    }
  );

  ipcMain.handle('store:save-settings', async (e, settings: AppSettings) => {
    assertTrustedSender(e);
    return enqueueMetaOp(async () => {
      const meta = await readMeta();
      meta.settings = sanitize(settings);
      await writeMeta(meta);
      if (meta.settings.updateChannel) {
        updater?.setChannel(meta.settings.updateChannel);
      }
    });
  });

  ipcMain.handle('session:list', (e) => {
    assertTrustedSender(e);
    return getSessionStore().listSessions();
  });
  ipcMain.handle('session:save', (e, request: SessionSaveRequest) => {
    assertTrustedSender(e);
    return getSessionStore().saveSession(request);
  });
  ipcMain.on('session:flush-sync', (event, request: SessionSaveRequest) => {
    try {
      assertTrustedSender(event);
      event.returnValue = getSessionStore().saveSessionSync(request);
    } catch {
      event.returnValue = false;
    }
  });
  ipcMain.handle('session:load', (e, sessionId: string) => {
    assertTrustedSender(e);
    return getSessionStore().loadSession(sessionId);
  });
  ipcMain.handle('session:delete', (e, sessionId: string) => {
    assertTrustedSender(e);
    return getSessionStore().deleteSession(sessionId);
  });
  ipcMain.handle('session:clear', (e) => {
    assertTrustedSender(e);
    return getSessionStore().clearSessions();
  });

  ipcMain.handle('updater:get-state', (e) => {
    assertTrustedSender(e);
    return updater?.getState() ?? null;
  });
  ipcMain.handle('updater:check', (e, silent?: boolean) => {
    assertTrustedSender(e);
    return updater?.checkForUpdates(Boolean(silent)) ?? null;
  });
  ipcMain.handle('updater:download', (e) => {
    assertTrustedSender(e);
    return updater?.downloadUpdate() ?? { ok: false, error: 'Updater not ready.' };
  });
  ipcMain.handle('updater:install', (e) => {
    assertTrustedSender(e);
    updater?.installUpdate();
  });

  ipcMain.handle('window:toggle-fullscreen', (e) => {
    assertTrustedSender(e);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });
  ipcMain.handle('app:quit', (e) => {
    assertTrustedSender(e);
    app.quit();
  });
}

app.whenReady().then(async () => {
  try {
    vaultCipher = await initVaultCipher(storeDir(), safeStorage);
  } catch (err) {
    dialog.showErrorBox(
      'Yellowtab Vault Error',
      err instanceof Error ? err.message : 'Unable to unlock the local encrypted vault.'
    );
    app.quit();
    return;
  }
  configureSessionSecurity();

  let meta: DiskMeta;
  try {
    meta = await readMeta();
  } catch (err) {
    dialog.showErrorBox(
      'Yellowtab Vault Error',
      err instanceof Error ? err.message : 'Stored vault metadata could not be decrypted.'
    );
    app.quit();
    return;
  }
  updater = new AppUpdaterController(() => mainWindow, meta.settings.updateChannel);
  const isMac = process.platform === 'darwin';
  if (isMac) {
    const checkUpdateItem: Electron.MenuItemConstructorOptions = {
      label: 'Check for Updates…',
      click: () => { void updater?.checkForUpdates(false); },
    };
    const viewSubmenu: Electron.MenuItemConstructorOptions[] = [
      { role: 'reload' },
      ...(!app.isPackaged ? [{ role: 'toggleDevTools' } as Electron.MenuItemConstructorOptions] : []),
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: [{ role: 'about' }, checkUpdateItem, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] as Electron.MenuItemConstructorOptions[] },
      { label: 'File', submenu: [{ role: 'close' }] },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'View', submenu: viewSubmenu },
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }
  registerIpc();
  createWindow();

  if (meta.settings.autoCheckUpdates === true) {
    setTimeout(() => { void updater?.checkForUpdates(true); }, 3500);
  }

  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
