import { clockText, dayKeyIn, dayText as englishDayText, type DayTextOptions } from './day-words';
import { dueDayKey, type DateInput } from './due-date';
import { currentLang } from './i18n';
import { fmtDate } from './i18n/format';

/**
 * Arabic version (Dec 2026): lib/day-words in the language in force, for the website only. English is day-words'
 * own text, unchanged ("Fri 30 Oct 2026" — the Android app and the extension keep copies of that file, checked by
 * drift tests, so it stays as it is); another language writes the same day through Intl ("الجمعة 30 أكتوبر 2026").
 */

/** A calendar day ('YYYY-MM-DD') in words — the day itself, never moved by a time zone. '' when it isn't one. */
export function dayText(key: string, opts: DayTextOptions = {}): string {
  if (currentLang() === 'en') return englishDayText(key, opts);
  if (!/^\d{4}-\d{2}-\d{2}/.test(key ?? '')) return '';
  const { weekday, month = 'short', year = true } = opts;
  return fmtDate(new Date(`${key.slice(0, 10)}T12:00:00.000Z`), { timeZone: 'UTC', day: 'numeric', month, ...(year ? { year: 'numeric' } : {}), ...(weekday ? { weekday } : {}) });
}

const toDate = (at: string | Date): Date | null => {
  if (at === '' || at === null || at === undefined) return null;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The day of an instant in words, in a time zone (the device's when none). */
export function instantDayText(at: string | Date, timeZone?: string, opts?: DayTextOptions): string {
  const d = toDate(at);
  return d ? dayText(dayKeyIn(d, timeZone), opts) : '';
}

/** An instant's day and 24-hour time ("30 Oct 2026, 09:05"), in a time zone (the device's when none). */
export function dateTimeText(at: string | Date, timeZone?: string, opts?: DayTextOptions): string {
  const d = toDate(at);
  if (!d) return '';
  // Arabic: the Arabic comma between the day and the time.
  return `${instantDayText(d, timeZone, opts)}${currentLang() === 'en' ? ', ' : '، '}${clockText(d, timeZone)}`;
}

/** A due date as its calendar day ("30 Sep 2026"), as lib/due-display's formatDueDay writes it, in the language in force. */
export function dueDayText(due: DateInput, timeZone: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  const key = dueDayKey(due, timeZone);
  if (!key) return '';
  const weekday = opts.weekday === 'long' ? 'long' : opts.weekday ? 'short' : undefined;
  return dayText(key, { weekday, month: opts.month === 'long' ? 'long' : 'short', year: opts.year !== undefined });
}

export { clockText };
