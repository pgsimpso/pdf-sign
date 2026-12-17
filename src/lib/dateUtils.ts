import type { DateFormatOption } from '../types';

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function formatDate(date: Date, format: DateFormatOption = 'MM/DD/YYYY'): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const yyyy = String(date.getFullYear());

  switch (format) {
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MMM D, YYYY':
      return `${SHORT_MONTHS[date.getMonth()]} ${date.getDate()}, ${yyyy}`;
    case 'MM/DD/YYYY':
    default:
      return `${mm}/${dd}/${yyyy}`;
  }
}

export function getTodayFormatted(format: DateFormatOption = 'MM/DD/YYYY'): string {
  return formatDate(new Date(), format);
}

/**
 * Inspects nearby form text to infer if the document explicitly asks for a specific date format.
 */
export function inferDateFormatHint(text?: string): DateFormatOption | undefined {
  if (!text) return undefined;
  const upper = text.toUpperCase();
  if (/YYYY[-/]MM[-/]DD/.test(upper)) return 'YYYY-MM-DD';
  if (/DD[-/]MM[-/]YYYY/.test(upper)) return 'DD/MM/YYYY';
  if (/MM[-/]DD[-/]YYYY/.test(upper)) return 'MM/DD/YYYY';
  return undefined;
}
