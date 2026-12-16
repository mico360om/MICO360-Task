import type { RecurrenceRule } from './recurrence';
import { recurrenceSummary, upcomingDates } from './recurrence-summary';
import { zonedDayKey } from './due-date';
import { plural, t } from './i18n';
import { meetingDayText } from './meetingFormat';

/** '2026-11-03' → '3 Nov 2026'. */
const dayText = (key: string) => meetingDayText(key);

/**
 * "Repeats every week on Tue, until 3 Nov 2026" for a meeting series starting at `startAt`. A
 * weekly rule without chosen days repeats on the first meeting's weekday, where it is held.
 */
export function meetingRepeatText(rule: RecurrenceRule, startAt: string, timeZone: string): string {
  const day = zonedDayKey(new Date(startAt), timeZone);
  const weekdays = rule.freq === 'WEEKLY' && !rule.weekdays?.length ? [new Date(`${day}T12:00:00Z`).getUTCDay()] : rule.weekdays;
  let text = recurrenceSummary({ ...rule, weekdays, count: null, until: null, paused: false, createNext: undefined });
  if (rule.count != null) text = plural(rule.count, { one: '{text}, {count} times', other: '{text}, {count} times' }, { text });
  if (rule.until) text = t('{text}, until {day}', { text, day: dayText(rule.until.slice(0, 10)) });
  return text;
}

const daysInMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();

/** Is a 'YYYY-MM-DD' day one of the rule's days (its weekdays, day of the month or "2nd Tuesday")? */
function onRule(day: string, rule: RecurrenceRule): boolean {
  const d = new Date(`${day}T12:00:00Z`);
  if (rule.freq === 'WEEKLY' && rule.weekdays?.length) return rule.weekdays.includes(d.getUTCDay());
  if (rule.freq !== 'MONTHLY' && rule.freq !== 'QUARTERLY') return true;
  const date = d.getUTCDate();
  if (rule.nthWeekday) {
    const { week, day: weekday } = rule.nthWeekday;
    if (d.getUTCDay() !== weekday) return false;
    return week === -1 ? date + 7 > daysInMonth(d) : Math.ceil(date / 7) === week;
  }
  if (rule.dayOfMonth != null) return date === Math.min(rule.dayOfMonth, daysInMonth(d));
  return true;
}

/**
 * The day a new series' first meeting will be on: the day chosen, or — when it isn't one of the
 * repeat's days — the repeat's next day (the server moves it there, as calendars expect, whatever
 * the series' count or end date).
 */
export function firstMeetingDay(startDay: string, rule: RecurrenceRule): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDay) || onRule(startDay, rule)) return startDay;
  return upcomingDates(startDay, { ...rule, count: null, until: null }, 1)[0] ?? startDay;
}

/** What's wrong with a meeting's repeat for its first day ('YYYY-MM-DD'), or null. */
export function repeatProblem(rule: RecurrenceRule | null, firstDay: string): string | null {
  if (!rule) return null;
  if (rule.until && firstDay && rule.until.slice(0, 10) < firstDay) return t('The repeat can’t end before the first meeting.');
  return null;
}
