import type { AppSettings, DateFormatOption, TextFontFamily, TextSizeMode, UpdateChannel } from './types';

export const MIN_TEXT_SIZE_PT = 6;
export const MAX_TEXT_SIZE_PT = 96;
export const FALLBACK_TEXT_SIZE_PT = 14;
export const DEFAULT_TEXT_COLOR = '#172542';

export const DATE_FORMAT_OPTIONS: ReadonlyArray<DateFormatOption> = [
  'MM/DD/YYYY',
  'YYYY-MM-DD',
  'MMM D, YYYY',
  'DD/MM/YYYY',
];

const DATE_FORMAT_SET = new Set<string>(DATE_FORMAT_OPTIONS);

export const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY',
  defaultTextSizeMode: 'auto',
  defaultTextSizePt: FALLBACK_TEXT_SIZE_PT,
  defaultTextFont: 'sans',
  defaultTextColor: DEFAULT_TEXT_COLOR,
  defaultTextBold: false,
  defaultTextItalic: false,
  activeSignatureId: null,
  activeInitialsId: null,
  autoCheckUpdates: false,
  updateChannel: 'stable',
  saveSessions: true,
  clearSessionOnExport: true,
  flattenOnExport: false,
};

export function sanitizeDateFormat(value: unknown): DateFormatOption {
  return typeof value === 'string' && DATE_FORMAT_SET.has(value)
    ? (value as DateFormatOption)
    : DEFAULT_SETTINGS.defaultDateFormat;
}

export function sanitizeTextSizePt(value: unknown, fallback = FALLBACK_TEXT_SIZE_PT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(MAX_TEXT_SIZE_PT, Math.max(MIN_TEXT_SIZE_PT, value)));
}

export function sanitizeTextSizeMode(value: unknown): TextSizeMode {
  return value === 'fixed' ? 'fixed' : 'auto';
}

export function sanitizeTextFont(value: unknown): TextFontFamily {
  return value === 'serif' || value === 'mono' ? value : 'sans';
}

export function sanitizeTextColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : DEFAULT_TEXT_COLOR;
}

export function sanitizeAppSettings(
  raw?: Partial<AppSettings>,
  resolveChannel?: (rawChannel: unknown) => UpdateChannel
): AppSettings {
  return {
    defaultDateFormat: sanitizeDateFormat(raw?.defaultDateFormat),
    defaultTextSizeMode: sanitizeTextSizeMode(raw?.defaultTextSizeMode),
    defaultTextSizePt: sanitizeTextSizePt(raw?.defaultTextSizePt, DEFAULT_SETTINGS.defaultTextSizePt),
    defaultTextFont: sanitizeTextFont(raw?.defaultTextFont),
    defaultTextColor: sanitizeTextColor(raw?.defaultTextColor),
    defaultTextBold: typeof raw?.defaultTextBold === 'boolean' ? raw.defaultTextBold : false,
    defaultTextItalic: typeof raw?.defaultTextItalic === 'boolean' ? raw.defaultTextItalic : false,
    activeSignatureId: typeof raw?.activeSignatureId === 'string' ? raw.activeSignatureId : null,
    activeInitialsId: typeof raw?.activeInitialsId === 'string' ? raw.activeInitialsId : null,
    autoCheckUpdates: typeof raw?.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : false,
    updateChannel: resolveChannel
      ? resolveChannel(raw?.updateChannel)
      : raw?.updateChannel === 'beta'
        ? 'beta'
        : 'stable',
    saveSessions: typeof raw?.saveSessions === 'boolean' ? raw.saveSessions : true,
    clearSessionOnExport: typeof raw?.clearSessionOnExport === 'boolean' ? raw.clearSessionOnExport : true,
    flattenOnExport: typeof raw?.flattenOnExport === 'boolean' ? raw.flattenOnExport : false,
  };
}
