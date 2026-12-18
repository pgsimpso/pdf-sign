import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  openPdfDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  savePdfDialog: (defaultName: string, bytes: Uint8Array) =>
    ipcRenderer.invoke('pdf:save-dialog', { defaultName, bytes: Array.from(bytes) }),
  revealInFolder: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath),
  openPath: (filePath: string) => ipcRenderer.invoke('shell:open', filePath),
  openExternalUrl: (url: string) => ipcRenderer.invoke('shell:open-external', url),
  loadStore: () => ipcRenderer.invoke('store:load'),
  saveSignatures: (signatures: unknown[], activeSignatureId: string | null, activeInitialsId?: string | null) =>
    ipcRenderer.invoke('store:save-signatures', { signatures, activeSignatureId, activeInitialsId }),
  saveSettings: (settings: unknown) => ipcRenderer.invoke('store:save-settings', settings),
  listSessions: () => ipcRenderer.invoke('session:list'),
  saveSession: (request: unknown) => ipcRenderer.invoke('session:save', request),
  flushSessionSync: (request: unknown) => ipcRenderer.sendSync('session:flush-sync', request),
  loadSession: (sessionId: string) => ipcRenderer.invoke('session:load', sessionId),
  deleteSession: (sessionId: string) => ipcRenderer.invoke('session:delete', sessionId),
  clearSessions: () => ipcRenderer.invoke('session:clear'),
  getUpdateState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: (silent?: boolean) => ipcRenderer.invoke('updater:check', Boolean(silent)),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  toggleDevTools: () => ipcRenderer.invoke('window:toggle-devtools'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  onUpdateStateChange: (listener: (state: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
    ipcRenderer.on('updater:state', handler);
    return () => {
      ipcRenderer.removeListener('updater:state', handler);
    };
  },
});
