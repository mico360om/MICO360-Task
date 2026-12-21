import { TASK_PAGE, type ActivityRecord, type ActivityRepository, type ActivityScope, type ActivitySummary, type ActivityTaskRow, type CreateActivityData } from './activity-repository';
import { currentVia } from '../../lib/acting-via';
import { countPerDay, DAY_PAGE, dayBounds, FEED_PAGE, MAX_PERIOD_DAYS, TASKS_PAGE, taskCursorText, type TaskCursor } from './activity-days';

export interface ActivityServiceDeps {
  activities: ActivityRepository;
}

export function createActivityService({ activities }: ActivityServiceDeps) {
  /** A line written while MICO AI carries out a confirmed change says so (meta.via: "mico-ai"). */
  async function record(input: CreateActivityData): Promise<ActivityRecord> {
    const via = currentVia();
    if (!via) return activities.create(input);
    const meta = input.meta && typeof input.meta === 'object' && !Array.isArray(input.meta) ? (input.meta as Record<string, unknown>) : {};
    return activities.create({ ...input, meta: { ...meta, via } });
  }
  async function listForTask(taskId: string): Promise<ActivityRecord[]> {
    return activities.listForTask(taskId);
  }
  /**
   * 1.34.1 (review 7 Dec 2026, row 50): one page of a task's history, newest first; `before` = the `next` of the page
   * before. `next` = where the next (older) page starts, null when there is none.
   */
  async function pageForTask(taskId: string, before?: string | null): Promise<{ rows: ActivityRecord[]; next: string | null }> {
    const rows = await activities.listForTask(taskId, { limit: TASK_PAGE + 1, before: before ?? null });
    const page = rows.slice(0, TASK_PAGE);
    return { rows: page, next: rows.length > TASK_PAGE ? page[page.length - 1]!.id : null };
  }
  /** Newest activity; `projectIds` (when given) scopes it to those projects in the query. */
  async function listRecent(limit?: number, projectIds?: string[] | null): Promise<ActivityRecord[]> {
    return activities.listRecent(limit, projectIds);
  }
  /** How many changes in the scope fell on each day from `fromDay` to `toDay` (days of `timeZone`); quiet days left out. */
  async function countByDay(fromDay: string, toDay: string, timeZone: string, scope: ActivityScope): Promise<{ day: string; count: number }[]> {
    const { from, to } = dayBounds(fromDay, toDay, timeZone);
    return countPerDay(await activities.timesBetween(from, to, scope), timeZone);
  }
  /** One day's changes in the scope, newest first, a page at a time; `next` = where the next page starts (null: none). */
  async function listDay(day: string, timeZone: string, scope: ActivityScope, before?: string | null): Promise<{ rows: ActivityRecord[]; next: string | null }> {
    const { from, to } = dayBounds(day, day, timeZone);
    const rows = await activities.listBetween(from, to, scope, { limit: DAY_PAGE + 1, before: before ?? null });
    const page = rows.slice(0, DAY_PAGE);
    return { rows: page, next: rows.length > DAY_PAGE ? page[page.length - 1]!.id : null };
  }
  /**
   * The list (21 Dec 2026), newest first, 50 at a time: everything in the scope, or with `days` that period's only;
   * `before` = the `next` of the page before, `next` = where the next (older) page starts (null: none).
   */
  async function listPage(scope: ActivityScope, opts: { days?: { from: string; to: string; timeZone: string } | null; before?: string | null } = {}): Promise<{ rows: ActivityRecord[]; next: string | null }> {
    const period = opts.days ? dayBounds(opts.days.from, opts.days.to, opts.days.timeZone) : { from: null, to: null };
    const rows = await activities.listBetween(period.from, period.to, scope, { limit: FEED_PAGE + 1, before: opts.before ?? null });
    const page = rows.slice(0, FEED_PAGE);
    return { rows: page, next: rows.length > FEED_PAGE ? page[page.length - 1]!.id : null };
  }
  /** The figures from `fromDay` to `toDay` (days of `timeZone`, both included). */
  async function summary(fromDay: string, toDay: string, timeZone: string, scope: ActivityScope): Promise<ActivitySummary> {
    const { from, to } = dayBounds(fromDay, toDay, timeZone);
    return activities.summarize(from, to, scope);
  }
  /** The tasks that changed from `fromDay` to `toDay`, the latest change first, 25 at a time. */
  async function listTasks(fromDay: string, toDay: string, timeZone: string, scope: ActivityScope, after?: TaskCursor | null): Promise<{ rows: ActivityTaskRow[]; next: string | null; total: number }> {
    const { from, to } = dayBounds(fromDay, toDay, timeZone);
    const { rows, total } = await activities.tasksBetween(from, to, scope, { limit: TASKS_PAGE + 1, after: after ?? null });
    const page = rows.slice(0, TASKS_PAGE);
    const last = page[page.length - 1];
    return { rows: page, total, next: rows.length > TASKS_PAGE && last ? taskCursorText({ at: last.latest.createdAt, taskId: last.task.id }) : null };
  }
  /** Who made changes in the scope in the last year. */
  async function people(scope: ActivityScope, now: Date = new Date()): Promise<{ id: string; name: string }[]> {
    return activities.peopleSince(new Date(now.getTime() - MAX_PERIOD_DAYS * 86_400_000), scope);
  }
  return { listPage, summary, listTasks, people, record, listForTask, pageForTask, listRecent, countByDay, listDay };
}

export type ActivityService = ReturnType<typeof createActivityService>;
