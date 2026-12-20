/**
 * Monthly reports (design §4): when a month's report opens, when it is due, which cycle is current and how its
 * figures are taken. Pure — nothing here reads a database or the clock. Days are 'YYYY-MM-DD', months 'YYYY-MM'.
 */
import { nextWorkingDay, type WorkCalendar } from '../../lib/working-days';
import { monthEnd, nextMonth, prevMonth } from '../kpis/kpi-defs';

/** `day` of `month`, clamped to the month's last day (day 31 in February is the 28th or 29th). */
export function clampedDay(month: string, day: number): string {
  const last = Number(monthEnd(month).slice(8, 10));
  return `${month}-${String(Math.min(Math.max(1, Math.trunc(day)), last)).padStart(2, '0')}`;
}

/** The day a month's report opens: `openDay` of that month, even if it is not a working day. */
export function openOn(month: string, openDay: number): string {
  return clampedDay(month, openDay);
}

/** The day a month's report is due: `dueDay` of the next month, moved to the next working day of the calendar. */
export function dueOn(month: string, dueDay: number, cal: WorkCalendar): string {
  return nextWorkingDay(clampedDay(nextMonth(month), dueDay), cal);
}

/** The latest month whose opening day is on or before `today`. */
export function currentCycle(today: string, openDay: number): string {
  const month = today.slice(0, 7);
  return openOn(month, openDay) <= today ? month : prevMonth(month);
}

/** The first day a month's report can be approved: day 2 of the next month. */
export function approvalOpensOn(month: string): string {
  return `${nextMonth(month)}-02`;
}

export type FiguresMode = 'live' | 'snapshot';

/** Before approval opens the figures are live (the month is still running); from then on they come from the stored snapshots. */
export function figuresMode(month: string, today: string): FiguresMode {
  return today < approvalOpensOn(month) ? 'live' : 'snapshot';
}

