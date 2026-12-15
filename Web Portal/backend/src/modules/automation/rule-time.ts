import { daysBetween, workingDaysLate, type WorkCalendar } from '../../lib/working-days';
import { dueDayKey } from '../../lib/due-date';
import type { RuleTrigger } from './rule-definition';

/**
 * Automatic rules: the time triggers the hourly sweep checks — "overdue by N days" (calendar or working days) and
 * "due in N days". A time rule acts once per task per due date: `fireKey` is the due day, so it catches up after a
 * server stop, and a new due date lets it act again. Pure.
 */
export interface TimeCheck {
  fires: boolean;
  /** Days overdue (OVERDUE) or until due (DUE_SOON); null without a due date. */
  days: number | null;
  /** What the "once" is counted by: `${trigger}:${due day}`. */
  fireKey: string | null;
  /** Why it doesn't fire (for "Test on a task"); null when it does. */
  reason: string | null;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function checkTime(
  trigger: Extract<RuleTrigger, { type: 'OVERDUE' | 'DUE_SOON' }>,
  dueDate: Date | null,
  today: string,
  timeZone: string,
  calendar: WorkCalendar | null,
): TimeCheck {
  const due = dueDate ? dueDayKey(dueDate, timeZone) : null;
  if (!due) return { fires: false, days: null, fireKey: null, reason: 'It has no due date.' };
  const fireKey = `${trigger.type === 'OVERDUE' ? 'od' : 'ds'}:${due}`;
  if (trigger.type === 'OVERDUE') {
    const working = trigger.workingDays && calendar;
    const late = working ? workingDaysLate(due, today, calendar) : Math.max(0, daysBetween(due, today));
    const unit = working ? 'working day' : 'day';
    if (late >= trigger.days) return { fires: true, days: late, fireKey, reason: null };
    return { fires: false, days: late, fireKey, reason: late === 0 ? 'It isn’t overdue.' : `It is overdue by ${plural(late, unit)}, not ${plural(trigger.days, unit)} yet.` };
  }
  const left = daysBetween(today, due);
  if (left < 0) return { fires: false, days: left, fireKey, reason: 'It is already overdue.' };
  if (left <= trigger.days) return { fires: true, days: left, fireKey, reason: null };
  return { fires: false, days: left, fireKey, reason: `It is due in ${plural(left, 'day')}.` };
}
