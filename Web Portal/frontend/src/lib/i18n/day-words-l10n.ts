import * as base from '../day-words';
import { dueDayKey, type DateInput } from '../due-date';
import { relativeTime } from '../relative-time';
import { currentLang, t } from './index';
import { fmtDate } from './format';

/**
 * Arabic version (Dec 2026): lib/day-words in the language in force — the website's one wrapper (1.42.0 folded the
 * three lane copies into this file). lib/day-words itself stays fixed English: the server, the Android app and the
 * extension keep identical copies, checked by drift tests. English here is exactly what day-words writes ("Fri 30 Oct
 * 2026", "30 Oct 2026, 09:05"); Arabic spells the day and month in Arabic ("الجمعة 30 أكتوبر 2026") with Western digits
 * and the same 24-hour time. The same names and arguments as day-words, so a screen only changes its import.
 */
export { dayKeyIn, clockText, type DayTextOptions } from '../day-words';

/** A calendar day ('YYYY-MM-DD') in words — the day itself, never moved by a time zone. '' when it isn't one. */
export function dayText(key: string, opts: base.DayTextOptions = {}): string {
  const en = base.dayText(key, opts);
  if (!en || currentLang() === 'en') return en;
  const { weekday, month = 'short', year = true } = opts;
  return fmtDate(new Date(`${key.slice(0, 10)}T12:00:00.000Z`), { timeZone: 'UTC', day: 'numeric', month, ...(year ? { year: 'numeric' } : {}), ...(weekday ? { weekday } : {}) });
}

const toDate = (at: string | Date): Date | null => {
  if (at === '' || at === null || at === undefined) return null;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The day of an instant in words, in a time zone (the device's when none). */
export function instantDayText(at: string | Date, timeZone?: string, opts?: base.DayTextOptions): string {
  if (currentLang() === 'en') return base.instantDayText(at, timeZone, opts);
  const d = toDate(at);
  return d ? dayText(base.dayKeyIn(d, timeZone), opts) : '';
}

/** Just the weekday of an instant ("Fri" / "Friday"; Arabic "الجمعة"). */
export function weekdayText(at: string | Date, timeZone?: string, length: 'short' | 'long' = 'short'): string {
  const d = toDate(at);
  if (!d) return '';
  const key = base.dayKeyIn(d, timeZone);
  if (currentLang() === 'en') return base.dayText(key, { weekday: length, year: false }).split(' ')[0]!;
  return fmtDate(new Date(`${key}T12:00:00.000Z`), { timeZone: 'UTC', weekday: length });
}

/** An instant's day and 24-hour time ("30 Oct 2026, 09:05"), in a time zone (the device's when none). */
export function dateTimeText(at: string | Date, timeZone?: string, opts?: base.DayTextOptions): string {
  if (currentLang() === 'en') return base.dateTimeText(at, timeZone, opts);
  const d = toDate(at);
  return d ? t('{day}, {time}', { day: instantDayText(d, timeZone, opts), time: base.clockText(d, timeZone) }, 'date and time') : '';
}

/** A due date as its calendar day ("30 Sep 2026"), as lib/due-display's formatDueDay writes it, in the language in force. */
export function formatDueDay(due: DateInput, timeZone: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  const key = dueDayKey(due, timeZone);
  if (!key) return '';
  const weekday = opts.weekday === 'long' ? 'long' : opts.weekday ? 'short' : undefined;
  return dayText(key, { weekday, month: opts.month === 'long' ? 'long' : 'short', year: opts.year !== undefined });
}

// The names the lanes used (d: …L; b2: dueDayText) — the same functions.
export const dayTextL = dayText;
export const instantDayTextL = instantDayText;
export const dateTimeTextL = dateTimeText;
export const dueDayText = formatDueDay;
/** "5m ago", "3h ago", "2d ago", then the day — lib/relative-time already writes the language in force. */
export const relativeTimeL = (iso: string, now?: number): string => relativeTime(iso, now);

/**
 * A month grid's weekday headings, starting on `weekStart` (0 = Sunday): English "Sun".."Sat"; other languages the
 * shortest form (Arabic one letter: "ح", "ن"…), so seven fit across a small date picker.
 */
export function weekdayHeadings(weekStart = 0): string[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = (weekStart + i) % 7;
    // 4 January 2026 was a Sunday.
    const at = new Date(Date.UTC(2026, 0, 4 + day, 12));
    return currentLang() === 'en' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]! : fmtDate(at, { timeZone: 'UTC', weekday: 'narrow' });
  });
}
