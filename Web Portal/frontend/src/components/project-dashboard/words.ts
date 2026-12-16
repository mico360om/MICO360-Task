import { currentLang, msg, plural, t } from '../../lib/i18n';
import { fmtDate } from '../../lib/i18n/format';
import { dayText, relativeDays } from './parts';

/**
 * Arabic version (Dec 2026): the project dashboard's days and words in the language in force. English is parts.tsx's
 * own wording, unchanged (the Android app's drift test reads that file on its own); another language words them
 * with Intl and the catalog.
 */

/** '2026-11-03' → '3 Nov 2026' (a calendar day, never shifted by a time zone). */
export function dayWords(key: string | null | undefined): string {
  if (currentLang() === 'en' || !key || !/^\d{4}-\d{2}-\d{2}/.test(key)) return dayText(key);
  return fmtDate(new Date(`${key.slice(0, 10)}T12:00:00.000Z`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "today", "tomorrow", "in 3 days", "yesterday", "4 days ago". */
export function relativeDayWords(n: number): string {
  if (currentLang() === 'en') return relativeDays(n);
  if (n === 0) return t('today');
  if (n === 1) return t('tomorrow');
  if (n === -1) return t('yesterday');
  return n > 0 ? plural(n, { one: 'in {count} day', other: 'in {count} days' }) : plural(-n, { one: '{count} day ago', other: '{count} days ago' });
}

/** A project's status in words ("On hold"). */
const STATUS_WORDS: Record<string, string> = {
  PLANNING: msg('Planning'),
  ACTIVE: msg('Active'),
  ON_HOLD: msg('On hold'),
  COMPLETED: msg('Completed'),
  ARCHIVED: msg('Archived'),
};
/** A priority in words ("Super urgent"). */
const PRIORITY_WORDS: Record<string, string> = {
  SUPER_URGENT: msg('Super urgent'),
  URGENT: msg('Urgent'),
  HIGH: msg('High'),
  NORMAL: msg('Normal'),
  LOW: msg('Low'),
};
const asWords = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace('_', ' ');

export const projectStatusWords = (s: string): string => (STATUS_WORDS[s] ? t(STATUS_WORDS[s]!) : asWords(s));
export const priorityWords = (s: string): string => (PRIORITY_WORDS[s] ? t(PRIORITY_WORDS[s]!) : asWords(s));
