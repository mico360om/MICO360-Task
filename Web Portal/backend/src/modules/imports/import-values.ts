/**
 * Excel/CSV import (3 Dec 2026): reading one cell's value — dates (day first, as written in Oman, and Excel's
 * own date numbers), priorities, lists, checklists and names. Problems come back in words for the preview.
 */
import { exportT } from '../../lib/export-i18n';

export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';

export type DayResult = { ok: true; day: string | null } | { ok: false; problem: string };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Excel date numbers taken as dates: 1 Jan 1950 … 31 Dec 2149. */
const SERIAL_MIN = 18264;
const SERIAL_MAX = 91311;

const notADate = (raw: string) => ({ ok: false as const, problem: `“${raw}” isn’t a date. Use a date such as 2026-12-31 or 31/12/2026.` });

function build(raw: string, y: number, m: number, d: number): DayResult {
  if (y < 1950 || y > 2149) return { ok: false, problem: `“${raw}” is too far in the past or future.` };
  const at = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || m > 12 || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return { ok: false, problem: `“${raw}” isn’t a real date.` };
  return { ok: true, day: at.toISOString().slice(0, 10) };
}

const monthOf = (word: string): number => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/** A cell → a calendar day 'YYYY-MM-DD' (null when empty), or the problem in words. */
export function parseDay(input: string): DayResult {
  const raw = input.trim();
  if (!raw) return { ok: true, day: null };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw);
  if (m) return build(raw, Number(m[1]), Number(m[2]), Number(m[3]));
  // 1.34.1 (review 7 Dec 2026, row 65): no needless escapes in these patterns (a - last in [...] is itself); same matches.
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (m) return build(raw, Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?[\s,-]+(\d{4})$/.exec(raw);
  if (m && monthOf(m[2]!)) return build(raw, Number(m[3]), monthOf(m[2]!), Number(m[1]));
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(raw);
  if (m && monthOf(m[1]!)) return build(raw, Number(m[3]), monthOf(m[1]!), Number(m[2]));
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const serial = Math.floor(Number(raw));
    if (serial < SERIAL_MIN || serial > SERIAL_MAX) return notADate(raw);
    const at = new Date((serial - 25569) * 86_400_000);
    return { ok: true, day: at.toISOString().slice(0, 10) };
  }
  return notADate(raw);
}

const PRIORITY_WORDS: Record<string, Priority> = {
  low: 'LOW',
  normal: 'NORMAL',
  medium: 'NORMAL',
  med: 'NORMAL',
  high: 'HIGH',
  'super urgent': 'SUPER_URGENT',
  'super-urgent': 'SUPER_URGENT',
  super_urgent: 'SUPER_URGENT',
  urgent: 'URGENT',
  critical: 'URGENT',
};
/** The Arabic words of a list exported by an Arabic account. */
for (const [word, p] of [['Low', 'LOW'], ['Normal', 'NORMAL'], ['High', 'HIGH'], ['Urgent', 'URGENT'], ['Super Urgent', 'SUPER_URGENT']] as const) PRIORITY_WORDS[exportT('ar').t(word)] = p;

export type HoursResult = { ok: true; hours: number | null } | { ok: false; problem: string };

/** Estimated hours: a number from 0 to 100,000 (“4”, “7.5”, “4 h”); null when empty. */
export function parseHours(input: string): HoursResult {
  const raw = input.trim();
  if (!raw) return { ok: true, hours: null };
  const m = /^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)?$/i.exec(raw.replace(/,(?=\d{3}(\D|$))/g, ''));
  const hours = m ? Number(m[1]) : NaN;
  return Number.isFinite(hours) && hours <= 100_000 ? { ok: true, hours } : { ok: false, problem: `“${raw}” isn’t a number of hours. Use a number such as 4 or 7.5.` };
}

/** A priority cell → the priority (empty: Normal), or null when it isn't one. */
export function parsePriority(input: string): Priority | null {
  const key = input.trim().toLowerCase();
  if (!key) return 'NORMAL';
  return PRIORITY_WORDS[key] ?? null;
}

/** Items separated by commas or semicolons (blanks dropped). */
export const splitList = (input: string): string[] =>
  input
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Names separated by commas or semicolons, where a known name may hold one itself ("Concrete, steel"): the longest known name first. */
export function splitKnown(input: string, known: (name: string) => boolean): string[] {
  const parts = input.split(/([,;])/); // name, separator, name…
  const out: string[] = [];
  for (let i = 0; i < parts.length; ) {
    let end = i + 1;
    for (let j = parts.length; j > i + 1; j -= 2) {
      if (known(parts.slice(i, j).join('').trim())) {
        end = j;
        break;
      }
    }
    const name = parts.slice(i, end).join('').trim();
    if (name) out.push(name);
    i = end + 1;
  }
  return out;
}

/** Checklist items: one per line, or separated by semicolons (a comma stays inside an item). */
export const splitChecklist = (input: string): string[] =>
  input
    .split(/\r?\n|;/)
    .map((s) => s.trim())
    .filter(Boolean);

/** "Amal bint Haddad" → first name "Amal", last name "bint Haddad". */
export function splitName(input: string): { firstName: string; lastName: string } {
  const words = input.trim().split(/\s+/).filter(Boolean);
  return { firstName: words[0] ?? '', lastName: words.slice(1).join(' ') };
}

/** Text as compared: trimmed, single spaces, lower case. */
export const textKey = (s: string | null | undefined): string => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export const sameText = (a: string, b: string): boolean => textKey(a) === textKey(b);
