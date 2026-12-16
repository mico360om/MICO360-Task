import { generateOccurrences, withAnchorDay, type RecurrenceRule } from './recurrence';

import { msg, plural, t } from './i18n';

const DAY_NAMES = [msg('Sun'), msg('Mon'), msg('Tue'), msg('Wed'), msg('Thu'), msg('Fri'), msg('Sat')];
export const WEEKDAY_NAMES = [msg('Sunday'), msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday')];
/** "the 2nd Tuesday": week 1–4, or -1 for the last. */
export const WEEK_OF_MONTH: { week: 1 | 2 | 3 | 4 | -1; label: string }[] = [
  { week: 1, label: '1st' },
  { week: 2, label: '2nd' },
  { week: 3, label: '3rd' },
  { week: 4, label: '4th' },
  { week: -1, label: 'last' },
];

/** A weekday's name (0 = Sunday) in the language in force: "Mon" / "Monday" (Arabic has no short names: the whole name). */
export function weekdayName(day: number, length: 'short' | 'long' = 'long'): string {
  const name = (length === 'short' ? DAY_NAMES : WEEKDAY_NAMES)[day];
  return name ? t(name) : '';
}

/** "1st" … "4th", "last": a week of the month, in the language in force. */
export function weekOfMonthLabel(week: 1 | 2 | 3 | 4 | -1): string {
  switch (week) {
    case 1:
      return t('1st', undefined, 'week of month');
    case 2:
      return t('2nd', undefined, 'week of month');
    case 3:
      return t('3rd', undefined, 'week of month');
    case 4:
      return t('4th', undefined, 'week of month');
    default:
      return t('last', undefined, 'week of month');
  }
}

/** "every day", "every 3 weeks". */
function everyWords(freq: RecurrenceRule['freq'], n: number): string {
  switch (freq) {
    case 'DAILY':
      return plural(n, { one: 'every day', other: 'every {count} days' });
    case 'WEEKLY':
      return plural(n, { one: 'every week', other: 'every {count} weeks' });
    case 'MONTHLY':
      return plural(n, { one: 'every month', other: 'every {count} months' });
    case 'QUARTERLY':
      return plural(n, { one: 'every quarter', other: 'every {count} quarters' });
    default:
      return plural(n, { one: 'every year', other: 'every {count} years' });
  }
}

/** A short human-readable description of a recurrence rule (for the task badge). */
export function recurrenceSummary(rule: RecurrenceRule): string {
  let s = t('Repeats {every}', { every: everyWords(rule.freq, rule.interval) });

  if (rule.freq === 'WEEKLY' && rule.weekdays && rule.weekdays.length > 0) {
    const days = [...rule.weekdays]
      .sort((a, b) => a - b)
      .map((d) => weekdayName(d, 'short'))
      .join(t(', ', undefined, 'list'));
    s = t('{repeat} on {days}', { repeat: s, days });
  } else if (rule.freq === 'MONTHLY' || rule.freq === 'QUARTERLY') {
    if (rule.nthWeekday) {
      s = t('{repeat} on the {week} {weekday}', { repeat: s, week: weekOfMonthLabel(rule.nthWeekday.week), weekday: weekdayName(rule.nthWeekday.day) });
    } else if (rule.dayOfMonth === 31) {
      // Day 31 is clamped to each month's length, so it is always the month's last day.
      s = t('{repeat} on the last day', { repeat: s });
    } else if (rule.dayOfMonth) {
      s = t('{repeat} on day {day}', { repeat: s, day: rule.dayOfMonth });
    }
  }

  if (rule.count != null) s = plural(rule.count, { one: '{repeat}, {count} times', other: '{repeat}, {count} times' }, { repeat: s }); // English as before ("1 times", as the extension's copy says)
  if (rule.until) s = t('{repeat}, until {date}', { repeat: s, date: rule.until.slice(0, 10) });
  if (rule.createNext === 'ON_SCHEDULE') s = t('{repeat} · new copy on each date', { repeat: s });
  if (rule.paused) s = t('{repeat} (paused)', { repeat: s });
  return s;
}


/**
 * The next `n` due dates ('YYYY-MM-DD') after `due` under the rule, for a preview while editing —
 * the same dates the server works out (lib/recurrence.ts is shared with it).
 */
export function upcomingDates(due: string, rule: RecurrenceRule, n = 3): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return [];
  const start = new Date(`${due}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime())) return [];
  return generateOccurrences(start, withAnchorDay(rule, start), n + 1)
    .slice(1)
    .map((d) => d.toISOString().slice(0, 10));
}
