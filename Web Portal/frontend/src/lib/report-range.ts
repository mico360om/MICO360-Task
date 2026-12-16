/**
 * Reports date range (owner, 16 Dec 2026): the one period the whole Reports page shows — its quick choices, the
 * range in words, and the range in the address (?range=lastMonth, or ?from=&to= for a custom one; This month, the
 * default, is left out), as the Management page keeps its filters there. Days are 'YYYY-MM-DD' company days.
 */
import { shiftDayKey } from './due-date';
import { isWholeDate } from './date-box';
import { dayText } from './i18n/day-words-l10n';
import { msg } from './i18n';

export type RangePreset = 'month' | 'lastMonth' | 'quarter' | 'year' | 'last30';
export type RangeChoice = RangePreset | 'custom';
export interface DayRange {
  from: string;
  to: string;
}

/** The quick choices, in the order shown; This month first (the default). */
export const RANGE_CHOICES: { key: RangeChoice; label: string }[] = [
  { key: 'month', label: msg('This month') },
  { key: 'lastMonth', label: msg('Last month') },
  { key: 'quarter', label: msg('This quarter') },
  { key: 'year', label: msg('This year') },
  { key: 'last30', label: msg('Last 30 days') },
  { key: 'custom', label: msg('Custom') },
];
const PRESETS: RangePreset[] = ['month', 'lastMonth', 'quarter', 'year', 'last30'];

/** A custom range may cover up to a year (the trend's limit). */
export const MAX_RANGE_DAYS = 366;

const pad = (n: number) => String(n).padStart(2, '0');

/** The days a quick choice covers, seen from `today`. "Last month" is a whole past month; the others end today. */
export function presetRange(preset: RangePreset, today: string): DayRange {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  switch (preset) {
    case 'month':
      return { from: firstOfMonth, to: today };
    case 'lastMonth': {
      const to = shiftDayKey(firstOfMonth, -1);
      return { from: `${to.slice(0, 7)}-01`, to };
    }
    case 'quarter':
      return { from: `${year}-${pad(Math.floor((month - 1) / 3) * 3 + 1)}-01`, to: today };
    case 'year':
      return { from: `${year}-01-01`, to: today };
    case 'last30':
      return { from: shiftDayKey(today, -29), to: today };
  }
}

/** The quick choice a range is (the first that matches: This month on the 1st), else null (a custom range). */
export function presetOf(range: DayRange, today: string): RangePreset | null {
  return PRESETS.find((p) => {
    const r = presetRange(p, today);
    return r.from === range.from && r.to === range.to;
  }) ?? null;
}

/** How many days a range covers, both ends included. */
export function rangeDays({ from, to }: DayRange): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** A range the page can show: two whole days in order, ending today at the latest, a year at most. */
export function isUsableRange(range: DayRange, today: string): boolean {
  return isWholeDate(range.from) && isWholeDate(range.to) && range.from <= range.to && range.to <= today && rangeDays(range) <= MAX_RANGE_DAYS;
}

/** The range in the address, else This month (anything unusable too). */
export function rangeFromParams(params: URLSearchParams, today: string): { choice: RangeChoice } & DayRange {
  const named = params.get('range');
  if (named && (PRESETS as string[]).includes(named)) return { choice: named as RangePreset, ...presetRange(named as RangePreset, today) };
  const custom = { from: params.get('from') ?? '', to: params.get('to') ?? '' };
  if (!named && isUsableRange(custom, today)) return { choice: 'custom', ...custom };
  return { choice: 'month', ...presetRange('month', today) };
}

/** The address with this range (This month left out); everything else in it is kept. */
export function withRange(params: URLSearchParams, choice: RangeChoice, range: DayRange): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const k of ['range', 'from', 'to']) next.delete(k);
  if (choice === 'custom') {
    next.set('from', range.from);
    next.set('to', range.to);
  } else if (choice !== 'month') next.set('range', choice);
  return next;
}

/** "1 Dec – 16 Dec 2026" (the year once when both ends share it; "16 Dec 2026" for one day), in the page's language. */
export function rangeWords({ from, to }: DayRange): string {
  if (from === to) return dayText(from);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${dayText(from, { year: !sameYear })} – ${dayText(to)}`;
}
