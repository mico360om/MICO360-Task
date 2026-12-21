/**
 * The Activity calendar's rules (1.22): which changes a filter takes in, the days a question may
 * cover, and how many changes fell on each calendar day of the site's time zone.
 */
import { z } from 'zod';
import { shiftDayKey, zonedDayKey, zonedStartOfDay } from '../../lib/due-date';
import { ACTIVITY_STATUSES } from './activity-repository';

/** The Activity page's filters, as the list applies them: Completed also takes in reopenings and approvals. */
export const ACTIVITY_KINDS = {
  CREATED: ['CREATED'],
  MOVED: ['MOVED'],
  COMPLETED: ['COMPLETED', 'REOPENED', 'APPROVED'],
  ASSIGNED: ['ASSIGNED'],
} as const satisfies Record<string, readonly string[]>;
export type ActivityKind = keyof typeof ACTIVITY_KINDS;

/** The actions a filter takes in; null = every change. */
export function actionsOfKind(kind: ActivityKind | undefined): string[] | null {
  return kind ? [...ACTIVITY_KINDS[kind]] : null;
}

/** The longest run of days one question may cover: a quarter (a month grid is six weeks). */
export const MAX_CALENDAR_DAYS = 92;

const dayKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((k) => {
    const d = new Date(`${k}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === k;
  }, 'Not a real date');
const kind = z.enum(Object.keys(ACTIVITY_KINDS) as [ActivityKind, ...ActivityKind[]]);
const spanDays = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

const id = z.string().trim().min(1).max(64);
/**
 * The page's filters: one project's changes, the changes one person made (a rule's line is nobody's), a department's
 * projects ('a,b' and/or 'none'), changes to tasks in one status now (or overdue), and search words.
 */
const only = {
  projectId: id.optional(),
  userId: id.optional(),
  departmentIds: z.string().max(4000).optional(),
  status: z.enum(ACTIVITY_STATUSES).optional(),
  q: z.string().trim().max(200).optional(),
};

/** `?from=&to=`: changes per day over these days (both included). */
export const daysQuery = z
  .object({ from: dayKey, to: dayKey, kind: kind.optional(), ...only })
  .refine((q) => q.from <= q.to, { message: '`from` must be on or before `to`', path: ['from'] })
  .refine((q) => spanDays(q.from, q.to) <= MAX_CALENDAR_DAYS, { message: `At most ${MAX_CALENDAR_DAYS} days at a time`, path: ['to'] });

/** `?day=`: that day's changes, newest first; `before` = the last one already shown. */
export const dayQuery = z.object({ day: dayKey, before: id.optional(), kind: kind.optional(), ...only });

/** One day's page of changes. */
export const DAY_PAGE = 100;

/** Activity page figures and Tasks view (21 Dec 2026): the longest period one question may cover, a year. */
export const MAX_PERIOD_DAYS = 366;
/** The list, and a task's changes in the Tasks view: this many at a time. */
export const FEED_PAGE = 50;
/** The Tasks view: this many tasks at a time. */
export const TASKS_PAGE = 25;

type Period = { from?: string; to?: string };
const inOrder = (q: Period) => !q.from || !q.to || q.from <= q.to;
const IN_ORDER = { message: '`from` must be on or before `to`', path: ['from'] };
const aYear = (q: Period) => !q.from || !q.to || spanDays(q.from, q.to) <= MAX_PERIOD_DAYS;
const A_YEAR = { message: `At most ${MAX_PERIOD_DAYS} days at a time`, path: ['to'] };

/** `GET /activity/summary`: a period's figures and what they are made of. */
export const summaryQuery = z.object({ from: dayKey, to: dayKey, kind: kind.optional(), ...only }).refine(inOrder, IN_ORDER).refine(aYear, A_YEAR);

/** Where a page of tasks carries on: the last one shown, by its latest change ("<ms>_<task id>"). */
const TASK_CURSOR = /^(\d{1,15})_(.{1,64})$/;
export interface TaskCursor {
  at: Date;
  taskId: string;
}
export const taskCursorText = (c: TaskCursor): string => `${c.at.getTime()}_${c.taskId}`;

/** `GET /activity/tasks`: the tasks that changed in a period, 25 at a time. */
export const tasksQuery = z
  .object({
    from: dayKey,
    to: dayKey,
    kind: kind.optional(),
    ...only,
    cursor: z
      .string()
      .regex(TASK_CURSOR, 'Not a place in this list')
      .transform((c): TaskCursor => {
        const m = TASK_CURSOR.exec(c)!;
        return { at: new Date(Number(m[1])), taskId: m[2]! };
      })
      .optional(),
  })
  .refine(inOrder, IN_ORDER)
  .refine(aYear, A_YEAR);

/** `GET /activity/feed`: the list, 50 at a time — all of it, or one task's changes in a period (the Tasks view). */
export const feedQuery = z
  .object({ kind: kind.optional(), ...only, taskId: id.optional(), before: id.optional(), from: dayKey.optional(), to: dayKey.optional() })
  .refine((q) => (q.from === undefined) === (q.to === undefined), { message: 'Give both `from` and `to`, or neither', path: ['to'] })
  .refine(inOrder, IN_ORDER)
  .refine(aYear, A_YEAR);

/** The run of days of the same length just before this one. */
export const daysBefore = (from: string, to: string): { from: string; to: string } => ({ from: shiftDayKey(from, -spanDays(from, to)), to: shiftDayKey(from, -1) });

/** The instants from the start of `fromDay` to the start of the day after `toDay`, in the zone. */
export function dayBounds(fromDay: string, toDay: string, timeZone: string): { from: Date; to: Date } {
  return { from: zonedStartOfDay(fromDay, timeZone), to: zonedStartOfDay(shiftDayKey(toDay, 1), timeZone) };
}

/** How many changes fell on each day (in the zone), oldest day first; days with none are left out. */
export const countPerDay = (times: Date[], timeZone: string) => sumPerDay(times.map((at) => ({ at, count: 1 })), timeZone);
/** The same, from counts at moments. */
export function sumPerDay(moments: { at: Date; count: number }[], timeZone: string): { day: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const { at, count } of moments) {
    const day = zonedDayKey(at, timeZone);
    counts.set(day, (counts.get(day) ?? 0) + count);
  }
  return [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([day, count]) => ({ day, count }));
}
