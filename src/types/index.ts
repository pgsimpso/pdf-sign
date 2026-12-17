export interface NormalizedRect { x: number; y: number; width: number; height: number; }
export type InkColorPreset = 'original' | 'black' | 'blue' | 'navy';
export type FieldKind = 'signature' | 'initials' | 'date';
export type AssetKind = 'signature' | 'initials';
export type FieldSource = 'acroform' | 'vision-ml' | 'vision-ocr';
export type FieldStatus = 'pending' | 'signed' | 'dismissed';
export type DateFormatOption = 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY' | 'DD/MM/YYYY';

export interface SignatureAsset {
  id: string; name: string; dataUrl: string; width: number; height: number;
  createdAt: string; sourceType: 'image' | 'drawn' | 'typed'; inkColor: InkColorPreset;
  assetKind?: AssetKind;
}

export interface DetectedField {
  id: string; pageIndex: number; kind: FieldKind; rect: NormalizedRect;
  baselineY: number; rotation?: number; confidence: number; source: FieldSource;
  labelText?: string; pairedFieldId?: string; dateFormatHint?: DateFormatOption; status: FieldStatus;
}

export interface PlacedStamp {
  id: string; pageIndex: number; kind: 'signature' | 'initials' | 'date' | 'text'; rect: NormalizedRect;
  rotation?: number; fieldId?: string; pairedStampId?: string; signatureId?: string; signatureDataUrl?: string;
  text?: string; fontSizeRatio?: number; fontColor?: string;
}

export interface AppSettings {
  defaultDateFormat: DateFormatOption; autoDetectOnLoad: boolean; enableOcrFallback: boolean;
  detectionThreshold: number; activeSignatureId: string | null; activeInitialsId?: string | null;
  autoCheckUpdates: boolean;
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
  currentVersion: string;
  latestVersion?: string;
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
export interface OpenPdfResult { filePath: string; fileName: string; bytes: Uint8Array; }
export interface SavePdfResult { saved: boolean; filePath?: string; error?: string; }
export interface LocalOcrWord { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number }; }
export interface LocalOcrResponse { ok: boolean; words?: LocalOcrWord[]; error?: string; }

export interface DesktopApi {
  isElectron: boolean;
  openPdfDialog: () => Promise<OpenPdfResult | null>;
  savePdfDialog: (defaultName: string, bytes: Uint8Array) => Promise<SavePdfResult>;
  revealInFolder: (filePath: string) => Promise<void>;
  openPath: (filePath: string) => Promise<void>;
  openExternalUrl?: (url: string) => Promise<void>;
  loadStore: () => Promise<PersistedStore>;
  saveSignatures: (signatures: SignatureAsset[], activeSignatureId: string | null, activeInitialsId?: string | null) => Promise<void>;
  saveSettings: (settings: AppSettings) => Promise<void>;
  runLocalOcr?: (pngDataUrl: string) => Promise<LocalOcrResponse>;
  getUpdateState?: () => Promise<UpdateState | null>;
  checkForUpdates?: () => Promise<UpdateState | null>;
  downloadUpdate?: () => Promise<{ ok: boolean; error?: string }>;
  installUpdate?: () => Promise<void>;
  onUpdateStateChange?: (listener: (state: UpdateState) => void) => () => void;
}

declare global { interface Window { electronAPI?: DesktopApi; } }
