import type { DateFormatOption } from '../types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(date: Date, format: DateFormatOption = 'MM/DD/YYYY'): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const yyyy = String(date.getFullYear());
  if (format === 'YYYY-MM-DD') return `${yyyy}-${mm}-${dd}`;
  if (format === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`;
  if (format === 'MMM D, YYYY') return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${yyyy}`;
  return `${mm}/${dd}/${yyyy}`;
}

export const getTodayFormatted = (format: DateFormatOption = 'MM/DD/YYYY'): string =>
  formatDate(new Date(), format);
