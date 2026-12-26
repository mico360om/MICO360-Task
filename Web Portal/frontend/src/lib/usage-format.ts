import { t } from './i18n';
import { fmtNumber } from './i18n/format';

const KB = 1024;

/** A size in words a person reads: "0 MB", "512 KB", "3.4 MB", "1.25 GB" — in the language in force. */
export function formatBytes(bytes: number): string {
  const b = Math.max(0, bytes);
  if (b < KB) return t('{n} B', { n: fmtNumber(Math.round(b)) }, 'size');
  if (b < KB ** 2) return t('{n} KB', { n: fmtNumber(Math.round(b / KB)) }, 'size');
  if (b < KB ** 3) return t('{n} MB', { n: fmtNumber(b / KB ** 2, { maximumFractionDigits: b < 10 * KB ** 2 ? 1 : 0 }) }, 'size');
  if (b < KB ** 4) return t('{n} GB', { n: fmtNumber(b / KB ** 3, { maximumFractionDigits: b < 10 * KB ** 3 ? 2 : 1 }) }, 'size');
  return t('{n} TB', { n: fmtNumber(b / KB ** 4, { maximumFractionDigits: 2 }) }, 'size');
}

/** A hosting plan's size as it was typed, always in GB: "0.9 GB", "50 GB". */
export function formatPlanSize(bytes: number): string {
  return t('{n} GB', { n: fmtNumber(bytes / KB ** 3, { maximumFractionDigits: 2 }) }, 'size');
}

/** The same with a sign, for growth: "+1.2 GB", "−300 MB", "0 MB". */
export function formatBytesChange(bytes: number): string {
  if (Math.round(bytes) === 0) return formatBytes(0);
  return `${bytes > 0 ? '+' : '−'}${formatBytes(Math.abs(bytes))}`;
}

/** A share of a whole as "12%" ("<1%" for a sliver; "" when the whole is nothing). */
export function sharePercent(part: number, whole: number): string {
  if (!(whole > 0)) return '';
  const p = (part / whole) * 100;
  if (p > 0 && p < 1) return t('<1%');
  return `${fmtNumber(Math.round(p))}%`;
}
