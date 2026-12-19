import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  DesktopApi,
  SessionSaveRequest,
  SignatureAsset,
  UpdateState,
} from '../shared/types';

const electronApi: DesktopApi = {
  isElectron: true,
  openPdfDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  savePdfDialog: (defaultName: string, bytes: Uint8Array) =>
    ipcRenderer.invoke('pdf:save-dialog', { defaultName, bytes }),
  revealInFolder: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath),
  openPath: (filePath: string) => ipcRenderer.invoke('shell:open', filePath),
  loadStore: () => ipcRenderer.invoke('store:load'),
  saveSignatures: (
    signatures: SignatureAsset[],
    activeSignatureId: string | null,
    activeInitialsId?: string | null
  ) => ipcRenderer.invoke('store:save-signatures', { signatures, activeSignatureId, activeInitialsId }),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('store:save-settings', settings),
  listSessions: () => ipcRenderer.invoke('session:list'),
  saveSession: (request: SessionSaveRequest) => ipcRenderer.invoke('session:save', request),
  flushSessionSync: (request: SessionSaveRequest) => ipcRenderer.sendSync('session:flush-sync', request),
  loadSession: (sessionId: string) => ipcRenderer.invoke('session:load', sessionId),
  deleteSession: (sessionId: string) => ipcRenderer.invoke('session:delete', sessionId),
  clearSessions: () => ipcRenderer.invoke('session:clear'),
  getUpdateState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: (silent?: boolean) => ipcRenderer.invoke('updater:check', Boolean(silent)),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  onUpdateStateChange: (listener: (state: UpdateState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on('updater:state', handler);
    return () => {
      ipcRenderer.removeListener('updater:state', handler);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronApi);
