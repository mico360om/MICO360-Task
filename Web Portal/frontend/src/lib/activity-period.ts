/**
 * The Activity page's period (21 Dec 2026): the days its figures, its List and its Tasks view cover, and the choice in
 * the address (?period=today, or ?from=&to= for days of one's own; the last 7 days, the default, is left out). Days are
 * 'YYYY-MM-DD' company days, today included.
 */
import { shiftDayKey } from './due-date';
import { isUsableRange, type DayRange } from './report-range';
import { msg } from './i18n';

export type ActivityPreset = 'today' | 'last7' | 'last30' | 'month';
export type ActivityPeriod = ActivityPreset | 'custom';
export const DEFAULT_PERIOD: ActivityPreset = 'last7';

export const ACTIVITY_PERIODS: { value: ActivityPeriod; label: string }[] = [
  { value: 'today', label: msg('Today') },
  { value: 'last7', label: msg('Last 7 days') },
  { value: 'last30', label: msg('Last 30 days') },
  { value: 'month', label: msg('This month') },
  { value: 'custom', label: msg('Custom') },
];

/** The days a quick choice covers, seen from `today`; every one ends today. */
export function periodRange(period: ActivityPreset, today: string): DayRange {
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case 'last7':
      return { from: shiftDayKey(today, -6), to: today };
    case 'last30':
      return { from: shiftDayKey(today, -29), to: today };
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
  }
}

/** The period in the address, else the last 7 days (anything unusable too). */
export function periodFromParams(params: URLSearchParams, today: string): { period: ActivityPeriod; range: DayRange } {
  const asked = params.get('period');
  const preset = ACTIVITY_PERIODS.find((p) => p.value === asked && p.value !== 'custom')?.value as ActivityPreset | undefined;
  if (preset) return { period: preset, range: periodRange(preset, today) };
  const own = { from: params.get('from') ?? '', to: params.get('to') ?? '' };
  if (isUsableRange(own, today)) return { period: 'custom', range: own };
  return { period: DEFAULT_PERIOD, range: periodRange(DEFAULT_PERIOD, today) };
}

/** What the address says for a choice (empty: left out). Custom starts from the days shown now. */
export function periodParams(period: ActivityPeriod, shown: DayRange): { period: string; from: string; to: string } {
  if (period === 'custom') return { period: '', from: shown.from, to: shown.to };
  return { period: period === DEFAULT_PERIOD ? '' : period, from: '', to: '' };
}
