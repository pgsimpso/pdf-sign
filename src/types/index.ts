export interface NormalizedRect {
  /** Normalized 0..1 from left edge of page */
  x: number;
  /** Normalized 0..1 from top edge of page */
  y: number;
  /** Normalized 0..1 width relative to page width */
  width: number;
  /** Normalized 0..1 height relative to page height */
  height: number;
}

export type InkColorPreset = 'original' | 'black' | 'blue' | 'navy';

export interface SignatureAsset {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: string;
  sourceType: 'image' | 'drawn';
  inkColor: InkColorPreset;
}

export type FieldKind = 'signature' | 'date';
export type FieldSource = 'acroform' | 'vision-ml' | 'vision-ocr' | 'vision-llm';
export type FieldStatus = 'pending' | 'signed' | 'dismissed';

export interface DetectedField {
  id: string;
  pageIndex: number;
  kind: FieldKind;
  rect: NormalizedRect;
  /** Normalized y-coordinate of the visual line/baseline (0..1 from top) */
  baselineY: number;
  confidence: number;
  source: FieldSource;
  labelText?: string;
  /** Links a signature blank to its paired date blank and vice versa */
  pairedFieldId?: string;
  dateFormatHint?: DateFormatOption;
  status: FieldStatus;
}

export interface PlacedStamp {
  id: string;
  pageIndex: number;
  kind: 'signature' | 'date' | 'text';
  rect: NormalizedRect;
  fieldId?: string;
  pairedStampId?: string;
  signatureId?: string;
  signatureDataUrl?: string;
  text?: string;
  /** Text font size as a fraction of page height (default ~0.0155 -> ~12pt on Letter) */
  fontSizeRatio?: number;
  fontColor?: string;
}

export type DateFormatOption =
  | 'MM/DD/YYYY'
  | 'YYYY-MM-DD'
  | 'MMM D, YYYY'
  | 'DD/MM/YYYY';

export type VisionProvider = 'local-ml' | 'gemini' | 'openai' | 'anthropic' | 'ollama';

export interface AppSettings {
  defaultDateFormat: DateFormatOption;
  visionProvider: VisionProvider;
  visionApiKey: string;
  visionModel: string;
  ollamaBaseUrl: string;
  autoDetectOnLoad: boolean;
  enableOcrFallback: boolean;
  /** Higher = stricter threshold, lower = more sensitive (0.3..0.85) */
  detectionThreshold: number;
  activeSignatureId: string | null;
}

export interface PersistedStore {
  signatures: SignatureAsset[];
  settings: AppSettings;
}

export interface PdfPageInfo {
  pageIndex: number;
  width: number;
  height: number;
  rotation: number;
}

export interface OpenPdfResult {
  filePath: string;
  fileName: string;
  bytes: Uint8Array;
}

export interface SavePdfResult {
  saved: boolean;
  filePath?: string;
  error?: string;
}

export interface VlmDetectRequest {
  provider: Exclude<VisionProvider, 'local-ml'>;
  apiKey: string;
  model: string;
  ollamaBaseUrl: string;
  pageImageDataUrl: string;
  pageIndex: number;
}

export interface VlmDetectedBox {
  kind: FieldKind;
  x: number;
  y: number;
  width: number;
  height: number;
  baselineY?: number;
  label?: string;
  pairGroup?: number;
  confidence?: number;
}

export interface VlmDetectResponse {
  ok: boolean;
  boxes?: VlmDetectedBox[];
  error?: string;
}

export interface DesktopApi {
  isElectron: boolean;
  openPdfDialog: () => Promise<OpenPdfResult | null>;
  readPdfPath: (filePath: string) => Promise<OpenPdfResult | null>;
  savePdfDialog: (defaultName: string, bytes: Uint8Array) => Promise<SavePdfResult>;
  revealInFolder: (filePath: string) => Promise<void>;
  openPath: (filePath: string) => Promise<void>;
  loadStore: () => Promise<PersistedStore>;
  saveSignatures: (signatures: SignatureAsset[], activeSignatureId: string | null) => Promise<void>;
  saveSettings: (settings: AppSettings) => Promise<void>;
  detectWithVlm: (req: VlmDetectRequest) => Promise<VlmDetectResponse>;
}

declare global {
  interface Window {
    electronAPI?: DesktopApi;
  }
}
