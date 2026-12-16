/**
 * Reports date range (owner, 16 Dec 2026): what a period counts — "Work in the period". One set of rules for every
 * report and export (projects, status, workload, completion, the task list, the trend), so their numbers agree.
 *
 * - A task counts when it was open at any time in the range: created by the range's end, and not finished before
 *   its start (so tasks carried over from before the range count).
 * - Completed: finished inside the range.
 * - Overdue: open at the end of the range's last day — or of today, when the range runs past today — and due
 *   before that day; never while it waits for approval or once archived (the trend's overdue line, its last day).
 *
 * Days are company-time-zone calendar days. Without a range: all time, exactly as before (done is done; overdue
 * is late now).
 */
import type { ReportTask } from './report-service';
import { dueDayKey, shiftDayKey, todayKey, zonedStartOfDay } from '../../lib/due-date';
import { isTaskDone, isTaskLate } from '../tasks/task-status';

/** A report period: inclusive company days, 'YYYY-MM-DD'. */
export interface ReportPeriod {
  from: string;
  to: string;
}

/**
 * When a task counts as done: its completion time, or — for a task that sits in a DONE column without one (created
 * straight into Done by older versions) — its creation time. Null: not done.
 */
export const doneAtMs = (t: Pick<ReportTask, 'completedAt' | 'columnCategory' | 'createdAt'>): number | null =>
  t.completedAt ? t.completedAt.getTime() : t.columnCategory === 'DONE' ? t.createdAt.getTime() : null;

export interface PeriodRules {
  /** The task is in the period's figures (open at some time in it). */
  counts(t: ReportTask): boolean;
  /** Finished inside the period (all time: done). */
  completed(t: ReportTask): boolean;
  /** Overdue at the period's end (all time: late now). */
  overdue(t: ReportTask): boolean;
}

/** The rules for a period (null/absent: all time). */
export function periodRules(period: ReportPeriod | null | undefined, timeZone: string, now: Date = new Date()): PeriodRules {
  if (!period) {
    return {
      counts: () => true,
      completed: (t) => isTaskDone(t),
      // Task archive: an archived task is in nobody's overdue count.
      overdue: (t) => !t.archivedAt && isTaskLate(t, timeZone, now),
    };
  }
  const startMs = zonedStartOfDay(period.from, timeZone).getTime();
  const endMs = zonedStartOfDay(shiftDayKey(period.to, 1), timeZone).getTime(); // exclusive
  // Overdue is judged on the range's last day, or today when the range runs past it (never before the range).
  const today = todayKey(timeZone, now);
  const lastDay = period.to < today ? period.to : today < period.from ? period.from : today;
  const lastEndMs = zonedStartOfDay(shiftDayKey(lastDay, 1), timeZone).getTime();
  const before = (d: Date | null | undefined, ms: number) => !!d && d.getTime() < ms;

  const counts = (t: ReportTask) => {
    const done = doneAtMs(t);
    return t.createdAt.getTime() < endMs && !(done !== null && done < startMs);
  };
  return {
    counts,
    completed: (t) => {
      const done = doneAtMs(t);
      return done !== null && done >= startMs && done < endMs;
    },
    overdue: (t) => {
      if (!counts(t) || t.createdAt.getTime() >= lastEndMs) return false;
      const done = doneAtMs(t);
      if (done !== null && done < lastEndMs) return false;
      if (before(t.approvalRequestedAt, lastEndMs) || before(t.archivedAt, lastEndMs)) return false;
      const due = dueDayKey(t.dueDate, timeZone);
      return !!due && due < lastDay;
    },
  };
}
