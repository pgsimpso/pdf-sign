import { contextBridge, ipcRenderer } from 'electron';

const electronAPI = {
  isElectron: true,
  openPdfDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  readPdfPath: (filePath: string) => ipcRenderer.invoke('pdf:read-path', filePath),
  savePdfDialog: (defaultName: string, bytes: Uint8Array) =>
    ipcRenderer.invoke('pdf:save-dialog', { defaultName, bytes: Array.from(bytes) }),
  revealInFolder: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath),
  openPath: (filePath: string) => ipcRenderer.invoke('shell:open', filePath),
  loadStore: () => ipcRenderer.invoke('store:load'),
  saveSignatures: (signatures: unknown[], activeSignatureId: string | null) =>
    ipcRenderer.invoke('store:save-signatures', { signatures, activeSignatureId }),
  saveSettings: (settings: unknown) => ipcRenderer.invoke('store:save-settings', settings),
  detectWithVlm: (req: unknown) => ipcRenderer.invoke('vision:vlm-detect', req),
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
