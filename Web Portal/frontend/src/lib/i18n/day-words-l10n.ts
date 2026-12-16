import { clockText, dateTimeText, dayKeyIn, dayText, instantDayText, type DayTextOptions } from '../day-words';
import { relativeTime } from '../relative-time';
import { currentLang, plural, t } from './index';
import { fmtDate } from './format';

/**
 * Arabic version (stage D): lib/day-words and lib/relative-time in the language in force. Those two stay fixed
 * English (the server keeps an identical copy of day-words for its PDFs), so a screen that shows a date calls these
 * instead: English is exactly what day-words writes ("Fri 30 Oct 2026", "30 Oct 2026, 09:05", "5m ago"); Arabic
 * spells the day and month in Arabic ("الجمعة 30 أكتوبر 2026") with Western digits and the same 24-hour time.
 */

const UTC_NOON = (key: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)) : null;
};

/** A calendar day ('YYYY-MM-DD') in words — dayText in the language in force. */
export function dayTextL(key: string, opts: DayTextOptions = {}): string {
  if (currentLang() === 'en') return dayText(key, opts);
  const d = UTC_NOON(key);
  if (!d || dayText(key, opts) === '') return '';
  return fmtDate(d, {
    timeZone: 'UTC',
    ...(opts.weekday ? { weekday: 'long' } : {}),
    day: 'numeric',
    month: 'long',
    ...(opts.year === false ? {} : { year: 'numeric' }),
  });
}

const toDate = (at: string | Date): Date | null => {
  if (at === '' || at === null || at === undefined) return null;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The day of an instant, in a time zone — instantDayText in the language in force. */
export function instantDayTextL(at: string | Date, timeZone?: string, opts?: DayTextOptions): string {
  if (currentLang() === 'en') return instantDayText(at, timeZone, opts);
  const d = toDate(at);
  return d ? dayTextL(dayKeyIn(d, timeZone), opts) : '';
}

/** "30 Oct 2026, 09:05" — dateTimeText in the language in force. */
export function dateTimeTextL(at: string | Date, timeZone?: string, opts?: DayTextOptions): string {
  if (currentLang() === 'en') return dateTimeText(at, timeZone, opts);
  const d = toDate(at);
  return d ? t('{day}, {time}', { day: instantDayTextL(d, timeZone, opts), time: clockText(d, timeZone) }, 'date and time') : '';
}

/** "5m ago", "3h ago", "2d ago", then the day — relativeTime in the language in force. */
export function relativeTimeL(iso: string, now: number = Date.now()): string {
  if (currentLang() === 'en') return relativeTime(iso, now);
  const then = new Date(iso).getTime();
  if (!iso || Number.isNaN(then)) return '';
  const s = Math.round((now - then) / 1000);
  if (s < 60) return t('just now');
  const m = Math.round(s / 60);
  if (m < 60) return t('{count}m ago', { count: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{count}h ago', { count: h });
  const d = Math.round(h / 24);
  if (d < 7) return plural(d, { one: '{count}d ago', other: '{count}d ago' });
  return instantDayTextL(iso);
}
