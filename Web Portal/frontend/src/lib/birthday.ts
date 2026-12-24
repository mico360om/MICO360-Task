import type { BirthdayMark } from '../api/birthdays';
import { msg, t } from './i18n';

/** Birthdays (20 Dec 2026): month names, days in a month and how a birthday is written ("15 March"). */
export const BIRTHDAY_MONTHS = [msg('January'), msg('February'), msg('March'), msg('April'), msg('May'), msg('June'), msg('July'), msg('August'), msg('September'), msg('October'), msg('November'), msg('December')] as const;

/** The most days a month can have in a birthday (February: 29, for those born on the 29th). */
export function daysInBirthdayMonth(month: number | null): number {
  if (!month) return 31;
  return [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
}

/** "15 March" (with the year: "15 March 1990"), in the reader's language. '' when there is none. */
export function birthdayText(b: { month: number | null; day: number | null; year?: number | null } | null | undefined, withYear = false): string {
  if (!b || !b.month || !b.day) return '';
  const month = t(BIRTHDAY_MONTHS[b.month - 1] ?? '');
  return withYear && b.year ? t('{day} {month} {year}', { day: b.day, month, year: b.year }, 'birthday') : t('{day} {month}', { day: b.day, month }, 'birthday');
}

export const MARK_WORDS: Record<BirthdayMark, string> = {
  reportsToYou: msg('Reports to you'),
  team: msg('Your team'),
  department: msg('Your department'),
};

/**
 * What a form that saves by itself may save now: the day and month as soon as both are chosen. A year still being
 * typed (or out of range) keeps the saved one, so it never holds the date back. Null: nothing to save yet.
 */
export function savableBirthday(
  draft: { month: number | null; day: number | null; year: string },
  saved: { year: number | null },
  thisYear: number,
): { month: number; day: number; year: number | null } | null {
  const { month, day } = draft;
  if (!month || !day || birthdayProblem(month, day, null, thisYear)) return null;
  const typed = draft.year.trim() ? Number(draft.year.trim()) : null;
  const unfinished = typed !== null && (typed < 1900 || typed > thisYear);
  const year = unfinished ? saved.year : typed;
  if (birthdayProblem(month, day, year, thisYear)) return null; // 29 February in a year without one: they must choose
  return { month, day, year };
}

/** What a birthday form checks before saving (the server checks again). Null: fine. */
export function birthdayProblem(month: number | null, day: number | null, year: number | null, thisYear: number): string | null {
  if (!month && !day && !year) return null;
  if (!month) return t('Choose a month.');
  if (!day) return t('Choose a day.');
  if (day > daysInBirthdayMonth(month)) return t('{month} has only {n} days.', { month: t(BIRTHDAY_MONTHS[month - 1]!), n: daysInBirthdayMonth(month) });
  if (year !== null && (year < 1900 || year > thisYear)) return t('Enter a year between 1900 and {year}, or leave it empty.', { year: thisYear });
  if (year !== null && month === 2 && day === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) return t('29 February {year} isn’t a real date.', { year });
  return null;
}
