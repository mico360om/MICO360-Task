/**
 * Birthdays (owner, 20 Dec 2026; Plans/birthday-notifications/design.md). Pure rules — no database, no clock:
 * what a birthday is (day and month as numbers, the year optional), the ways a cell may write one, which company day
 * it is celebrated on (29 February on 28 February in a year without one), and the close circle's marks.
 */
import { zonedClock, zonedInstant, shiftDay } from '../../lib/working-days';
import type { Lang } from '../../lib/i18n-core';

export interface Birthday {
  month: number;
  day: number;
  year: number | null;
}

export type BirthdayResult = { ok: true; value: Birthday } | { ok: false; problem: string };

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
export const MONTH_NAMES_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'] as const;
/** The most days each month can have (February 29: a birthday on it is allowed). */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
export const EARLIEST_BIRTH_YEAR = 1900;

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** A birthday typed in a form (month 1–12, a day that month has, the year optional): checked, or why not. */
export function checkBirthday(input: { month?: unknown; day?: unknown; year?: unknown }, now: Date): BirthdayResult {
  const { month, day } = input;
  const year = input.year === undefined || input.year === null || input.year === '' ? null : input.year;
  if (!isWhole(month) || month < 1 || month > 12) return { ok: false, problem: 'Choose a month.' };
  if (!isWhole(day) || day < 1) return { ok: false, problem: 'Choose a day.' };
  const most = MONTH_DAYS[month - 1]!;
  if (day > most) return { ok: false, problem: `${MONTH_NAMES[month - 1]} has only ${most} days.` };
  if (year !== null) {
    const thisYear = now.getUTCFullYear();
    if (!isWhole(year) || year < EARLIEST_BIRTH_YEAR || year > thisYear) return { ok: false, problem: `Enter a year between ${EARLIEST_BIRTH_YEAR} and ${thisYear}, or leave it empty.` };
    if (month === 2 && day === 29 && !isLeap(year)) return { ok: false, problem: `29 February ${year} isn’t a real date.` };
  }
  return { ok: true, value: { month, day, year: year as number | null } };
}

const monthOf = (word: string): number => {
  const w = word.toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return 0;
  return MONTH_NAMES.findIndex((m) => m.toLowerCase().startsWith(w)) + 1;
};

/** Excel date numbers taken as birthdays: 1902 onwards. */
const SERIAL_MIN = 1000;
const SERIAL_MAX = 80000;

/** An import cell → a birthday (day first: 15/03, 15 March, March 15, 1990-03-15, an Excel date number).
 *  A year equal to this year is dropped: Excel turns a typed "15/03" into a full date in the current year, and nobody
 *  on the staff was born this year. */
export function parseBirthdayCell(cell: string, now: Date): BirthdayResult {
  const r = parseCell(cell, now);
  return r.ok && r.value.year === now.getUTCFullYear() ? { ok: true, value: { ...r.value, year: null } } : r;
}

function parseCell(cell: string, now: Date): BirthdayResult {
  const raw = cell.trim();
  const notOne: BirthdayResult = { ok: false, problem: `“${raw}” isn’t a birthday. Use a day and month such as 15 March or 15/03.` };
  const num = (s: string | undefined) => (s === undefined ? null : Number(s));
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw);
  if (m) return checkBirthday({ year: num(m[1]), month: num(m[2]), day: num(m[3]) }, now);
  m = /^--(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (m) return checkBirthday({ month: num(m[1]), day: num(m[2]) }, now);
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/.exec(raw);
  if (m) return checkBirthday({ day: num(m[1]), month: num(m[2]), year: num(m[3]) }, now);
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9}\.?)(?:[\s,-]+(\d{4}))?$/.exec(raw);
  if (m && monthOf(m[2]!)) return checkBirthday({ day: num(m[1]), month: monthOf(m[2]!), year: num(m[3]) }, now);
  m = /^([A-Za-z]{3,9}\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(raw);
  if (m && monthOf(m[1]!)) return checkBirthday({ month: monthOf(m[1]!), day: num(m[2]), year: num(m[3]) }, now);
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = Math.floor(Number(raw));
    if (serial < SERIAL_MIN || serial > SERIAL_MAX) return notOne;
    const at = new Date((serial - 25569) * 86_400_000);
    return checkBirthday({ year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() }, now);
  }
  return notOne;
}

/** The (month, day) pairs celebrated on a company day: 29 February joins 28 February in other years. */
export function birthdaysOn(ymd: string): { month: number; day: number }[] {
  const y = Number(ymd.slice(0, 4));
  const mo = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  return mo === 2 && d === 28 && !isLeap(y) ? [{ month: 2, day: 28 }, { month: 2, day: 29 }] : [{ month: mo, day: d }];
}

/** Is a birthday celebrated on this company day ('YYYY-MM-DD')? 29 February: on 28 February in a year without one. */
export function isBirthdayOn(b: { month: number; day: number }, ymd: string): boolean {
  const y = Number(ymd.slice(0, 4));
  const mo = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  if (b.month === mo && b.day === d) return true;
  return b.month === 2 && b.day === 29 && mo === 2 && d === 28 && !isLeap(y);
}

/** The company's day, year and hour now. */
export function companyDayAndHour(now: Date, zone: string): { day: string; year: number; hour: number } {
  const { day, minutes } = zonedClock(now, zone);
  return { day, year: Number(day.slice(0, 4)), hour: Math.floor(minutes / 60) };
}

/** When a company day ends (its midnight): a held push or email about it is pointless after. */
export function endOfDay(day: string, zone: string): Date {
  return zonedInstant(shiftDay(day, 1), '00:00', zone);
}

/** The day this birthday is next celebrated, from `fromDay` on (today included), if within `days` days; else null. */
export function upcomingWithin(b: { month: number; day: number }, fromDay: string, days: number): string | null {
  for (let i = 0; i < days; i++) {
    const d = shiftDay(fromDay, i);
    if (isBirthdayOn(b, d)) return d;
  }
  return null;
}

/** How a recipient knows the person: the first that applies (null: just a colleague). */
export type Mark = 'reportsToYou' | 'team' | 'department';
export function markOf(f: { reportsToRecipient: boolean; sameTeam: boolean; sameDepartment: boolean }): Mark | null {
  if (f.reportsToRecipient) return 'reportsToYou';
  if (f.sameTeam) return 'team';
  if (f.sameDepartment) return 'department';
  return null;
}

/** "15 March" (with the year: "15 March 1990"), in English or Arabic. */
export function birthdayText(b: Birthday, lang: Lang, withYear = false): string {
  const name = (lang === 'ar' ? MONTH_NAMES_AR : MONTH_NAMES)[b.month - 1] ?? '';
  return `${b.day} ${name}${withYear && b.year ? ` ${b.year}` : ''}`;
}
