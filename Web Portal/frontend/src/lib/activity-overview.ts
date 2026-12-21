/**
 * The Activity page's dashboard in words and bars (21 Dec 2026): the trend's bars (a day each, or a week each when the
 * period is long), a figure against the days before, and the server's insights in the reader's language.
 */
import type { ActivityInsight } from '../api/activity';
import { changesText } from './activity-calendar';
import { dayText } from './i18n/day-words-l10n';
import { fmtList } from './i18n/format';
import { plural, t } from './i18n';
import { shiftDayKey } from './due-date';
import { rangeDays, type DayRange } from './report-range';

/** A period longer than this is drawn a week to a bar. */
export const DAILY_BARS = 62;

export interface TrendBar extends DayRange {
  count: number;
}
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** One bar per day of the period (quiet days too), or per week from `weekStart` (0 = Sunday); together, every change. */
export function trendBars(range: DayRange, days: { day: string; count: number }[], weekStart: number): { unit: 'day' | 'week'; bars: TrendBar[] } {
  const counts = new Map(days.map((d) => [d.day, d.count]));
  const unit = rangeDays(range) > DAILY_BARS ? 'week' : 'day';
  const bars: TrendBar[] = [];
  for (let day = range.from; day <= range.to; day = shiftDayKey(day, 1)) {
    const count = counts.get(day) ?? 0;
    const last = bars[bars.length - 1];
    if (unit === 'week' && last && weekday(day) !== weekStart) {
      last.to = day;
      last.count += count;
    } else bars.push({ from: day, to: day, count });
  }
  return { unit, bars };
}

/** The same number of days just before a period. */
export const rangeBefore = (range: DayRange): DayRange => ({ from: shiftDayKey(range.from, -rangeDays(range)), to: shiftDayKey(range.from, -1) });

/** "3 more than before", in words so it never rests on a colour or an arrow. */
export function comparedText(now: number, before: number): string {
  if (now === before) return t('Same as before');
  return now > before ? t('{count} more than before', { count: now - before }) : t('{count} fewer than before', { count: before - now });
}

/** An insight as one short sentence. A kind this version doesn't know is left out (''). */
export function insightText(i: ActivityInsight): string {
  switch (i.code) {
    case 'OVERDUE':
      return plural(i.count, { one: '{count} of the {of} tasks worked on is overdue.', other: '{count} of the {of} tasks worked on are overdue.' }, { of: i.of });
    case 'MORE_FINISHED':
      return t('More was finished than created: {completed} finished, {created} created.', { completed: i.completed, created: i.created });
    case 'MORE_CREATED':
      return t('More was created than finished: {created} created, {completed} finished.', { completed: i.completed, created: i.created });
    case 'QUIET_PROJECTS':
      return i.names.length
        ? plural(i.count, { one: '{count} of {of} active projects had no activity: {names}.', other: '{count} of {of} active projects had no activity: {names}.' }, { of: i.of, names: fmtList(i.names) })
        : plural(i.count, { one: '{count} of {of} active projects had no activity.', other: '{count} of {of} active projects had no activity.' }, { of: i.of });
    case 'BUSIEST_DAY':
      return t('The busiest day was {day}, with {changes}.', { day: dayText(i.day, { weekday: 'long', year: false }), changes: changesText(i.count) });
    default:
      return '';
  }
}
