import { dueDayKey, shiftDayKey, zonedDayKey } from '../../lib/due-date';
import type { AiTaskRec } from './mico-ai-data';

/**
 * "What got worse since last month, and why?" (24 Dec 2026): the same figures for two periods, counted by the server
 * from the tasks the person may see — never by the AI. Days are company days. A task's due date is today's (the system
 * keeps no due date of the past), which the answer says.
 */
export interface Period {
  from: string;
  to: string;
}
export interface PeriodFigures {
  completed: number;
  completedLate: number;
  /** Of the completed tasks that had a due date, how many were on time (percent); null: none had one. */
  onTimeRate: number | null;
  created: number;
  overdueAtEnd: number;
}

const first = (month: string) => `${month}-01`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** This week, month or quarter so far, and the same number of days of the one before it. */
export function periodPair(unit: 'week' | 'month' | 'quarter', today: string, weekStart: number): { now: Period; before: Period } {
  let from: string;
  let previous: string;
  if (unit === 'week') {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    from = shiftDayKey(today, -((weekday - weekStart + 7) % 7));
    previous = shiftDayKey(from, -7);
  } else {
    const months = unit === 'month' ? 1 : 3;
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7)) - 1;
    const startMonth = unit === 'month' ? m : m - (m % 3);
    const key = (year: number, month: number) => new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    from = first(key(y, startMonth));
    previous = first(key(y, startMonth - months));
  }
  const end = shiftDayKey(previous, daysBetween(from, today));
  const last = shiftDayKey(from, -1);
  return { now: { from, to: today }, before: { from: previous, to: end < last ? end : last } };
}

const doneDay = (t: AiTaskRec, tz: string) => (t.completedAt ? zonedDayKey(t.completedAt, tz) : t.category === 'DONE' ? zonedDayKey(t.updatedAt, tz) : null);
const within = (day: string | null, p: Period) => !!day && day >= p.from && day <= p.to;

/** Was it past its due date, and not finished, at the end of `day`? */
export function overdueAt(t: AiTaskRec, day: string, tz: string): boolean {
  const due = dueDayKey(t.dueDate, tz);
  if (!due || due >= day || zonedDayKey(t.createdAt, tz) > day) return false;
  if (t.archivedAt && zonedDayKey(t.archivedAt, tz) <= day) return false;
  if (t.approvalRequestedAt && zonedDayKey(t.approvalRequestedAt, tz) <= day) return false;
  const done = doneDay(t, tz);
  return !done || done > day;
}

export function periodFigures(tasks: AiTaskRec[], p: Period, tz: string): PeriodFigures {
  const completed = tasks.filter((t) => within(doneDay(t, tz), p));
  const withDue = completed.filter((t) => t.dueDate);
  const late = withDue.filter((t) => doneDay(t, tz)! > dueDayKey(t.dueDate, tz)!);
  return {
    completed: completed.length,
    completedLate: late.length,
    onTimeRate: withDue.length ? Math.round(((withDue.length - late.length) / withDue.length) * 100) : null,
    created: tasks.filter((t) => within(zonedDayKey(t.createdAt, tz), p)).length,
    overdueAtEnd: tasks.filter((t) => overdueAt(t, p.to, tz)).length,
  };
}

/** Better, worse or the same; a figure that is neither good nor bad (new tasks) has none. */
export function verdict(key: keyof PeriodFigures, before: number | null, now: number | null): string {
  if (key === 'created') return '';
  if (before === null || now === null) return '';
  if (before === now) return 'Same';
  const upIsGood = key === 'completed' || key === 'onTimeRate';
  return now > before === upIsGood ? 'Better' : 'Worse';
}
