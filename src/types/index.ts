export interface NormalizedRect { x: number; y: number; width: number; height: number; }
export type InkColorPreset = 'original' | 'black' | 'blue' | 'navy';
export type AssetKind = 'signature' | 'initials';
export type DateFormatOption = 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY' | 'DD/MM/YYYY';
export type UpdateChannel = 'stable' | 'beta';
export type TextFontFamily = 'sans' | 'serif' | 'mono';
export type TextSizeMode = 'auto' | 'fixed';

export interface SignatureAsset {
  id: string; name: string; dataUrl: string; width: number; height: number;
  createdAt: string; sourceType: 'image' | 'drawn' | 'typed'; inkColor: InkColorPreset;
  assetKind?: AssetKind;
}

export interface PlacedStamp {
  id: string; pageIndex: number; kind: 'signature' | 'initials' | 'date' | 'text'; rect: NormalizedRect;
  rotation?: number; signatureId?: string; signatureDataUrl?: string;
  text?: string; fontSizeRatio?: number; fontColor?: string;
  fontFamily?: TextFontFamily; fontBold?: boolean; fontItalic?: boolean;
}

export interface AppSettings {
  defaultDateFormat: DateFormatOption;
  defaultTextSizeMode: TextSizeMode;
  defaultTextSizePt: number;
  defaultTextFont: TextFontFamily;
  defaultTextColor: string;
  defaultTextBold: boolean;
  defaultTextItalic: boolean;
  activeSignatureId: string | null;
  activeInitialsId?: string | null;
  autoCheckUpdates: boolean;
  updateChannel: UpdateChannel;
  saveSessions: boolean;
  clearSessionOnExport: boolean;
  flattenOnExport: boolean;
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'unsupported';

export interface UpdateState {
  phase: UpdatePhase;
  channel: UpdateChannel;
  currentVersion: string;
  currentIsPrerelease: boolean;
  latestVersion?: string;
  latestIsPrerelease?: boolean;
  isDowngrade?: boolean;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  percent?: number;
  transferredBytes?: number;
  totalBytes?: number;
  canAutoDownload: boolean;
  error?: string;
  lastCheckedAt?: string;
}

export interface PersistedStore { signatures: SignatureAsset[]; settings: AppSettings; }
export interface PdfPageInfo { pageIndex: number; width: number; height: number; rotation: number; }
export interface OpenPdfResult { filePath?: string; fileName: string; bytes: Uint8Array; }
export interface SavePdfResult { saved: boolean; filePath?: string; error?: string; }

export interface SessionSummary {
  id: string;
  fileName: string;
  sourceFilePath?: string;
  pageCount: number;
  stampCount: number;
  createdAt: string;
  updatedAt: string;
  lastExportedAt?: string | null;
  hasUnsavedChanges: boolean;
}

export interface SessionSaveRequest {
  id: string;
  fileName: string;
  sourceFilePath?: string;
  pageCount: number;
  stamps: PlacedStamp[];
  zoom?: number;
  scrollTop?: number;
  lastExportedAt?: string | null;
  hasUnsavedChanges: boolean;
  pdfBytes?: Uint8Array;
}

export interface LoadedSession {
  summary: SessionSummary;
  pdfBytes: Uint8Array;
  stamps: PlacedStamp[];
  zoom?: number;
  scrollTop?: number;
}

export type SessionSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface DesktopApi {
  isElectron: boolean;
  openPdfDialog: () => Promise<OpenPdfResult | null>;
  savePdfDialog: (defaultName: string, bytes: Uint8Array) => Promise<SavePdfResult>;
  revealInFolder: (filePath: string) => Promise<void>;
  openPath: (filePath: string) => Promise<void>;
  loadStore: () => Promise<PersistedStore>;
  saveSignatures: (signatures: SignatureAsset[], activeSignatureId: string | null, activeInitialsId?: string | null) => Promise<void>;
  saveSettings: (settings: AppSettings) => Promise<void>;
  listSessions: () => Promise<SessionSummary[]>;
  saveSession: (request: SessionSaveRequest) => Promise<SessionSummary>;
  flushSessionSync?: (request: SessionSaveRequest) => boolean;
  loadSession: (sessionId: string) => Promise<LoadedSession | null>;
  deleteSession: (sessionId: string) => Promise<void>;
  clearSessions: () => Promise<void>;
  getUpdateState?: () => Promise<UpdateState | null>;
  checkForUpdates?: (silent?: boolean) => Promise<UpdateState | null>;
  downloadUpdate?: () => Promise<{ ok: boolean; error?: string }>;
  installUpdate?: () => Promise<void>;
  toggleFullscreen?: () => Promise<void>;
  quitApp?: () => Promise<void>;
  onUpdateStateChange?: (listener: (state: UpdateState) => void) => () => void;
}

declare global { interface Window { electronAPI?: DesktopApi; } }
