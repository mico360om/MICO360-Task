import { dayText, type DayTextOptions } from './day-words';
import { currentLang, t } from './i18n';
import { fmtDate } from './i18n/format';

/**
 * A calendar day ('YYYY-MM-DD') in words in the language in force: English exactly as lib/day-words writes it
 * ("Wed 9 Sep 2026"), another language through Intl ("الأربعاء 9 سبتمبر 2026").
 */
export function boardDayText(key: string, opts: DayTextOptions = {}): string {
  if (currentLang() === 'en') return dayText(key, opts);
  if (!/^\d{4}-\d{2}-\d{2}/.test(key ?? '')) return '';
  const { weekday, month = 'short', year = true } = opts;
  return fmtDate(new Date(`${key.slice(0, 10)}T12:00:00.000Z`), { timeZone: 'UTC', day: 'numeric', month, ...(year ? { year: 'numeric' } : {}), ...(weekday ? { weekday } : {}) });
}

/**
 * Per-date board helpers (web). A "date key" is 'YYYY-MM-DD'. Board days are anchored to the
 * company time zone so the web, mobile, extension and backend all agree on which day it is.
 */

/** 'YYYY-MM-DD' for an instant, in the given IANA time zone. */
export function dateKey(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Shift a date key by N days (noon-UTC math sidesteps DST edges). */
export function shiftKey(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Human label for a date key, day before month as the top bar writes it: "Wed 9 Sep 2026". */
export function formatKeyLabel(key: string): string {
  return boardDayText(key, { weekday: 'short' });
}

/** A short relative hint for a date key vs today: "Today", "Yesterday", "Tomorrow", or ''. */
export function relativeKeyHint(key: string, todayKey: string): string {
  if (key === todayKey) return t('Today');
  if (key === shiftKey(todayKey, -1)) return t('Yesterday');
  if (key === shiftKey(todayKey, 1)) return t('Tomorrow');
  return '';
}
