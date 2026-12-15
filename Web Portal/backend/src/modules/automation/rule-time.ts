import { daysBetween, minutesOf, weekdayOf, workingDaysLate, type WorkCalendar } from '../../lib/working-days';
import { dueDayKey } from '../../lib/due-date';
import { START_CATCH_UP_DAYS, type TimeTrigger } from './rule-definition';
import type { TaskFacts } from './rule-match';

/**
 * Automatic rules: the time triggers the timed check looks at — "overdue by N days" (calendar or working days), "due in
 * N days", "start date comes", "no update for N days", "waiting N days for approval" and the schedules (every day /
 * week / month at a time). A time rule acts once per task per `fireKey`: the due day, the start day, the day of the
 * last change, the approval request or the scheduled day — so it catches up after a server stop, and a new date lets
 * it act again. Pure.
 */
export interface TimeCheck {
  fires: boolean;
  /** Days overdue / until due / without an update / waiting; null otherwise. */
  days: number | null;
  /** What the "once" is counted by. */
  fireKey: string | null;
  /** Why it doesn't fire (for "Test on a task"); null when it does. */
  reason: string | null;
}

/** Now, company time: the day ('YYYY-MM-DD') and the minutes since midnight. */
export interface ZonedNow {
  today: string;
  minutes: number;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const off = (reason: string, days: number | null = null, fireKey: string | null = null): TimeCheck => ({ fires: false, days, fireKey, reason });
const on = (fireKey: string, days: number | null): TimeCheck => ({ fires: true, days, fireKey, reason: null });

const lastDayOfMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Is today one of the schedule's days, and has its time come? */
export function scheduleDue(t: Extract<TimeTrigger, { type: 'SCHEDULE' }>, now: ZonedNow): TimeCheck {
  const key = `sc:${now.today}`;
  if (t.every === 'WEEK' && weekdayOf(now.today) !== t.weekday) return off('Today isn’t one of its days.');
  if (t.every === 'MONTH') {
    const dom = Number(now.today.slice(8, 10));
    if (dom !== Math.min(t.monthDay, lastDayOfMonth(now.today))) return off('Today isn’t one of its days.');
  }
  if (now.minutes < minutesOf(t.time)) return off(`It runs at ${t.time}.`);
  return on(key, null);
}

export function checkTime(trigger: TimeTrigger, task: Partial<Pick<TaskFacts, 'dueDate' | 'startDate' | 'lastActivityAt' | 'approvalRequestedAt'>>, now: ZonedNow | string, timeZone: string, calendar: WorkCalendar | null): TimeCheck {
  const zoned: ZonedNow = typeof now === 'string' ? { today: now, minutes: 24 * 60 } : now;
  const today = zoned.today;
  switch (trigger.type) {
    case 'OVERDUE':
    case 'DUE_SOON': {
      const due = task.dueDate ? dueDayKey(task.dueDate, timeZone) : null;
      if (!due) return off('It has no due date.');
      const fireKey = `${trigger.type === 'OVERDUE' ? 'od' : 'ds'}:${due}`;
      if (trigger.type === 'OVERDUE') {
        const working = trigger.workingDays && calendar;
        const late = working ? workingDaysLate(due, today, calendar) : Math.max(0, daysBetween(due, today));
        const unit = working ? 'working day' : 'day';
        if (late >= trigger.days) return on(fireKey, late);
        return off(late === 0 ? 'It isn’t overdue.' : `It is overdue by ${plural(late, unit)}, not ${plural(trigger.days, unit)} yet.`, late, fireKey);
      }
      const left = daysBetween(today, due);
      if (left < 0) return off('It is already overdue.', left, fireKey);
      if (left <= trigger.days) return on(fireKey, left);
      return off(`It is due in ${plural(left, 'day')}.`, left, fireKey);
    }
    case 'START_REACHED': {
      const start = task.startDate ? dueDayKey(task.startDate, timeZone) : null;
      if (!start) return off('It has no start date.');
      const since = daysBetween(start, today);
      if (since < 0) return off(`It starts in ${plural(-since, 'day')}.`);
      // Started long ago: not news (a server stop of a day or two is caught up).
      if (since > START_CATCH_UP_DAYS) return off('It started more than two days ago.');
      return on(`sd:${start}`, null);
    }
    case 'STALE': {
      const last = task.lastActivityAt ? dueDayKey(task.lastActivityAt, timeZone) : null;
      if (!last) return off('It has no changes to count from.');
      const idle = Math.max(0, daysBetween(last, today));
      if (idle >= trigger.days) return on(`st:${last}`, idle);
      return off(idle === 0 ? 'It was updated today.' : `Its last update was ${plural(idle, 'day')} ago.`, idle);
    }
    case 'APPROVAL_WAITING': {
      if (!task.approvalRequestedAt) return off('It isn’t waiting for approval.');
      const asked = dueDayKey(task.approvalRequestedAt, timeZone)!;
      const waited = Math.max(0, daysBetween(asked, today));
      if (waited >= trigger.days) return on(`aw:${task.approvalRequestedAt.toISOString().slice(0, 19)}`, waited);
      return off(`It has waited ${plural(waited, 'day')} so far.`, waited);
    }
    case 'SCHEDULE':
      return scheduleDue(trigger, zoned);
  }
}
