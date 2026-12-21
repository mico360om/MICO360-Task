import type { ExportFieldValue } from './report-fields';
import { completionOf } from '../project-health/completion';
import { buildTimeSeries, type TimeSeriesResult } from './report-timeseries';
import type { WeekStart } from '../planning/timeline';
import { completedOnTime, dueDayKey, shiftDayKey, zonedStartOfDay } from '../../lib/due-date';
import { defaultCompanyTimeZone, isTaskDone } from '../tasks/task-status';
import { periodRules, type PeriodRules } from './report-period';

export interface ReportTask {
  id: string;
  projectId: string;
  projectName: string;
  columnCategory: string;
  createdAt: Date;
  dueDate: Date | null;
  completedAt: Date | null;
  assigneeIds: string[];
  /** Readable details for the task list (exports). */
  key?: string;
  title?: string;
  priority?: string;
  /** The task's column (its status as the team names it). */
  columnName?: string;
  /** Waiting for approval since then (task approvals): not overdue while it waits (owner, 30 Oct). */
  approvalRequestedAt?: Date | null;
  /** 1.23.1: the numbers of the tasks merged into it (merged tasks themselves are never rows). */
  mergedFrom?: string[];
  /** 1.24: its guests ("Ahmed (Acme)") and its categories' names, in order (the task list exports). */
  guests?: string[];
  categories?: string[];
  /** Custom task fields (15 Dec 2026): its filled live fields (the task list exports). */
  fields?: ExportFieldValue[];
  /** 1.23.5: the weight it counts with (its own, else its project's default for its priority)… */
  weight?: number;
  /** …and whether its project counts completion by weight. */
  byWeight?: boolean;
  /** Task archive: when it was archived (null/absent: it isn't) — in reports only with "Include archived". */
  archivedAt?: Date | null;
}

export interface ReportUser {
  id: string;
  username: string;
  /** Full name, when known. */
  name?: string;
}

/** One row of the task list: what a manager reads in an export. */
export interface TaskListRow {
  key: string;
  title: string;
  projectName: string;
  /** The column's name, e.g. "In review". */
  status: string;
  category: string;
  priority: string;
  assignees: string[];
  /** Due day, 'YYYY-MM-DD'. */
  dueDate: string | null;
  completedAt: Date | null;
  done: boolean;
  overdue: boolean;
  /** 1.23.1: "Merged from: MICO-14, MICO-15" — the tasks merged into it. */
  mergedFrom?: string[];
  /** 1.24: its guests and categories. */
  guests?: string[];
  categories?: string[];
  /** Custom task fields: its filled live fields. */
  fields?: ExportFieldValue[];
  /** Task archive: it is archived (its status says so too: "Done · Archived"). */
  archived?: boolean;
}

/** The on-screen report filters; every report and export applies the same ones. */
/** Department Management: one group's figures (Reports → Departments). */
export interface GroupFigures {
  total: number;
  open: number;
  overdue: number;
  done: number;
  onTimeRate: number;
  /** Activity count (21 Dec 2026): the changes recorded in the group's projects. */
  activity: number;
}

/** Department Management: a set to keep (only) or to leave out (except). */
export interface OnlyOrExcept {
  only?: string[];
  except?: string[];
}

/** Kept by a Department filter's set (no set: kept). */
export const keptBy = (set: OnlyOrExcept | undefined, id: string): boolean => !set || ((!set.only || set.only.includes(id)) && (!set.except || !set.except.includes(id)));

export interface ReportFilter {
  projectId?: string;
  /** A team member: only tasks assigned to them (and, for workload, only their row). */
  userId?: string;
  /** companies: a picked company's projects — only their tasks (null/absent = every project). */
  projectIds?: string[] | null;
  /**
   * companies: a picked company's people — the workload rows are these and whoever has a task in
   * scope (null/absent = everyone).
   */
  peopleIds?: string[] | null;
  /**
   * Department Management: a Department filter — its projects (only these, or every one but these when "No department"
   * is among the choices) and its people (the workload rows). Never widens the pick above: both apply on top of it.
   */
  departmentProjects?: OnlyOrExcept;
  departmentPeople?: OnlyOrExcept;
  /**
   * Task archive (lead's ruling, 11 Nov): off (the default), the figures keep an archived Done task (archiving
   * finished work never lowers a %) and leave an archived open one, and no archived task is listed; on, the
   * archived open ones count too and every archived task is listed, marked "Archived".
   */
  includeArchived?: boolean;
  /**
   * Reports date range (owner, 16 Dec 2026): the period, company days 'YYYY-MM-DD' (both or neither). With one, every
   * figure counts the work in the period (report-period.ts); without, all time (older callers).
   */
  from?: string;
  to?: string;
}

/** The filter's period, if it has one. */
const periodOf = (filter?: ReportFilter) => (filter?.from && filter?.to ? { from: filter.from, to: filter.to } : null);

/** Task archive: counted in a report's figures — not archived, archived and done, or any with Include archived. */
const counted = (t: ReportTask, filter: ReportFilter) => filter.includeArchived === true || !t.archivedAt || isTaskDone(t);

export function applyReportFilter(tasks: ReportTask[], filter: ReportFilter = {}): ReportTask[] {
  const inPick = filter.projectIds ? new Set(filter.projectIds) : null;
  return tasks.filter(
    (t) =>
      counted(t, filter) &&
      (!filter.projectId || t.projectId === filter.projectId) &&
      (!filter.userId || t.assigneeIds.includes(filter.userId)) &&
      (!inPick || inPick.has(t.projectId)) &&
      keptBy(filter.departmentProjects, t.projectId),
  );
}

// "Done" is the shared rule (DONE column or a completion time), so the dashboard, the task lists
// and every report agree. "Overdue" means the due day is before today in the company time zone,
// and never while the task waits for approval (the shared isTaskLate). With a date range, "completed"
// and "overdue" follow the period's rules (report-period.ts). Task archive: an archived task is in
// nobody's overdue count, even when archived tasks are included.
const isDone = (t: ReportTask): boolean => isTaskDone(t);
const allTime = (timeZone: string, now: Date): PeriodRules => periodRules(null, timeZone, now);

/** Number of tasks in each column category. */
export function statusBreakdown(tasks: ReportTask[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of tasks) out[t.columnCategory] = (out[t.columnCategory] ?? 0) + 1;
  return out;
}

/**
 * Activity count (owner, 21 Dec 2026): how many lines of the Activity page fall in the report — grouped by project and
 * person. `userId` is null for what an automatic rule did (the Activity page names the rule, not the administrator).
 */
export interface ActivityCount {
  projectId: string | null;
  userId: string | null;
  count: number;
}

const sumActivity = (rows: ActivityCount[]) => rows.reduce((n, r) => n + r.count, 0);

export interface ProjectPerformance {
  projectId: string;
  projectName: string;
  total: number;
  completed: number;
  overdue: number;
  /** The project's completion, in its own mode (1.23.5: by weight when it counts by weight). */
  completionPct: number;
  /** 1.23.5: how it is counted (absent: by number). */
  completionBy?: 'COUNT' | 'WEIGHT';
  /** Activity count: the changes recorded in the project. */
  activity?: number;
}

export function projectPerformance(tasks: ReportTask[], timeZone: string = defaultCompanyTimeZone(), now: Date = new Date(), rules: PeriodRules = allTime(timeZone, now)): ProjectPerformance[] {
  const byProject = new Map<string, ReportTask[]>();
  for (const t of tasks) {
    const arr = byProject.get(t.projectId) ?? [];
    arr.push(t);
    byProject.set(t.projectId, arr);
  }
  return [...byProject.entries()].map(([projectId, ts]) => {
    const total = ts.length;
    const finished = ts.filter(rules.completed);
    const completed = finished.length;
    const overdue = ts.filter(rules.overdue).length;
    const byWeight = ts[0]!.byWeight === true;
    const weightOf = (list: ReportTask[]) => list.reduce((n, t) => n + (t.weight ?? 1), 0);
    const figures = { total, done: completed, weightTotal: weightOf(ts), weightDone: weightOf(finished) };
    return {
      projectId,
      projectName: ts[0]!.projectName,
      total,
      completed,
      overdue,
      completionPct: completionOf(figures, byWeight ? 'WEIGHT' : 'COUNT').pct,
      completionBy: byWeight ? 'WEIGHT' : 'COUNT',
    };
  });
}

export interface UserWorkload {
  userId: string;
  username: string;
  /** Full name, else the username. */
  name: string;
  assigned: number;
  completed: number;
  overdue: number;
  /** Activity count: the changes this person made. */
  activity?: number;
}

export function userWorkload(tasks: ReportTask[], users: ReportUser[], timeZone: string = defaultCompanyTimeZone(), now: Date = new Date(), rules: PeriodRules = allTime(timeZone, now)): UserWorkload[] {
  return users.map((u) => {
    const theirs = tasks.filter((t) => t.assigneeIds.includes(u.id));
    return {
      userId: u.id,
      username: u.username,
      name: u.name?.trim() || u.username,
      assigned: theirs.length,
      completed: theirs.filter(rules.completed).length,
      overdue: theirs.filter(rules.overdue).length,
    };
  });
}

export interface CompletionStats {
  total: number;
  completed: number;
  /** Completed on or before the due day. */
  onTime: number;
  /** Completed after the due day. */
  late: number;
  /** Completed but timeliness can't be judged (no due date and/or no completion timestamp). */
  unclassified: number;
  /** % of timeliness-classifiable completions that were on time. */
  onTimeRate: number;
}

/** On-time vs late completion: finished on or before the due day (company time) is on time. */
export function completionStats(tasks: ReportTask[], timeZone: string = defaultCompanyTimeZone(), rules: PeriodRules = allTime(timeZone, new Date())): CompletionStats {
  const completedTasks = tasks.filter(rules.completed);
  let onTime = 0;
  let late = 0;
  for (const t of completedTasks) {
    const verdict = completedOnTime(t.dueDate, t.completedAt, timeZone);
    if (verdict === true) onTime += 1;
    else if (verdict === false) late += 1;
  }
  const classifiable = onTime + late;
  return {
    total: tasks.length,
    completed: completedTasks.length,
    onTime,
    late,
    unclassified: completedTasks.length - classifiable,
    onTimeRate: classifiable ? Math.round((onTime / classifiable) * 100) : 0,
  };
}

/**
 * Speed (Dec 2026, audit fix 5): what a report's read may be narrowed by — always a superset of the tasks that count
 * (the filters and the period's rules still decide in memory, so the figures never change). Absent: every task.
 */
export interface ReportScope {
  /** Only these projects (a company pick, a team member's or Manager's projects). */
  projectIds?: string[] | null;
  projectId?: string;
  /** Only tasks assigned to this person. */
  userId?: string;
  /** Period: only tasks made before this instant (a day after the period's end). */
  createdBefore?: Date;
  /** Period: only tasks not finished before this instant (a day before the period's start; unfinished ones always). */
  doneSince?: Date;
}

/** Activity count: which lines of the Activity page to count (exact, not a superset). */
export interface ActivityCountScope {
  /** Only these projects (then nothing outside a project either). */
  projectIds?: string[] | null;
  /** Only what this person did. */
  userId?: string;
  from?: Date;
  /** Exclusive. */
  before?: Date;
}

export interface ReportDataSource {
  /** Activity count; absent (some tests): none. */
  getActivity?(scope: ActivityCountScope): Promise<ActivityCount[]>;
  getTasks(scope?: ReportScope): Promise<ReportTask[]>;
  getUsers(): Promise<ReportUser[]>;
}

export interface ReportServiceDeps {
  data: ReportDataSource;
  /** Company time zone: defines "today", on-time days and the time-series day buckets. */
  timeZone?: string;
  now?: () => Date;
  /** The company week start (system setting company.weekStart): the time series' velocity weeks. Sunday when absent. */
  weekStart?: () => Promise<WeekStart>;
}

export function createReportService({ data, timeZone = defaultCompanyTimeZone(), now = () => new Date(), weekStart }: ReportServiceDeps) {
  /** The period's rules (all time without one): every report below counts with the same ones. */
  const rulesFor = (filter?: ReportFilter) => periodRules(periodOf(filter), timeZone, now());
  /**
   * Speed (Dec 2026, audit fix 5): what the read may be narrowed by — the filter's projects and person exactly, the
   * period with a day to spare either side (company days are never wider than that). The rules below still decide.
   */
  const scopeOf = (filter?: ReportFilter): ReportScope | undefined => {
    if (!filter) return undefined;
    const scope: ReportScope = {};
    if (filter.projectIds) scope.projectIds = [...filter.projectIds];
    // Department Management: "only these projects" narrows the read too (intersected with a pick).
    const only = filter.departmentProjects?.only;
    if (only) scope.projectIds = scope.projectIds ? scope.projectIds.filter((id) => only.includes(id)) : [...only];
    if (filter.projectId) scope.projectId = filter.projectId;
    if (filter.userId) scope.userId = filter.userId;
    const period = periodOf(filter);
    if (period) {
      scope.createdBefore = zonedStartOfDay(shiftDayKey(period.to, 2), timeZone);
      scope.doneSince = zonedStartOfDay(shiftDayKey(period.from, -1), timeZone);
    }
    return Object.keys(scope).length ? scope : undefined;
  };
  /** The filtered tasks that count in the period (all of them without one). */
  const tasksFor = async (filter?: ReportFilter, rules: PeriodRules = rulesFor(filter)) =>
    applyReportFilter(await data.getTasks(scopeOf(filter)), filter).filter(rules.counts);

  /**
   * Activity count (owner, 21 Dec 2026): the lines of the Activity page in the report's period, projects and departments;
   * with a team member, only what they did. An archived task's lines count too: they happened.
   */
  async function activityFor(filter: ReportFilter = {}): Promise<ActivityCount[]> {
    if (!data.getActivity) return [];
    const { projectIds, userId } = scopeOf(filter) ?? {};
    const one = filter.projectId;
    const only = one ? (projectIds && !projectIds.includes(one) ? [] : [one]) : projectIds;
    const period = periodOf(filter);
    const rows = await data.getActivity({
      ...(only ? { projectIds: only } : {}),
      ...(userId ? { userId } : {}),
      ...(period ? { from: zonedStartOfDay(period.from, timeZone), before: zonedStartOfDay(shiftDayKey(period.to, 1), timeZone) } : {}),
    });
    const dept = filter.departmentProjects;
    return dept ? rows.filter((r) => r.projectId !== null && keptBy(dept, r.projectId)) : rows;
  }
  async function activityReport(filter?: ReportFilter): Promise<{ total: number }> {
    return { total: sumActivity(await activityFor(filter)) };
  }

  async function taskStatusReport(filter?: ReportFilter): Promise<Record<string, number>> {
    return statusBreakdown(await tasksFor(filter));
  }
  async function projectPerformanceReport(filter?: ReportFilter): Promise<ProjectPerformance[]> {
    const rules = rulesFor(filter);
    const [tasks, activity] = await Promise.all([tasksFor(filter, rules), activityFor(filter)]);
    return projectPerformance(tasks, timeZone, now(), rules).map((p) => ({ ...p, activity: sumActivity(activity.filter((a) => a.projectId === p.projectId)) }));
  }
  async function workloadReport(filter?: ReportFilter): Promise<UserWorkload[]> {
    const rules = rulesFor(filter);
    const [tasks, users, activity] = await Promise.all([tasksFor(filter, rules), data.getUsers(), activityFor(filter)]);
    // companies: with a picked company, its people and whoever has a task in its projects.
    const shown = filter?.peopleIds ? new Set([...filter.peopleIds, ...tasks.flatMap((t) => t.assigneeIds)]) : null;
    const rows = (shown ? users.filter((u) => shown.has(u.id)) : users).filter((u) => keptBy(filter?.departmentPeople, u.id));
    return userWorkload(tasks, filter?.userId ? rows.filter((u) => u.id === filter.userId) : rows, timeZone, now(), rules).map((w) => ({
      ...w,
      activity: sumActivity(activity.filter((a) => a.userId === w.userId)),
    }));
  }
  async function completionReport(filter?: ReportFilter): Promise<CompletionStats> {
    const rules = rulesFor(filter);
    return completionStats(await tasksFor(filter, rules), timeZone, rules);
  }
  /** The filtered tasks with readable details: open tasks first, soonest due first. */
  async function taskListReport(filter?: ReportFilter): Promise<TaskListRow[]> {
    const rules = rulesFor(filter);
    const [counted, users] = await Promise.all([tasksFor(filter, rules), data.getUsers()]);
    // Task archive: the list shows archived tasks only with Include archived (the figures count an archived Done one anyway).
    const tasks = filter?.includeArchived ? counted : counted.filter((t) => !t.archivedAt);
    const nameOf = new Map(users.map((u) => [u.id, u.name?.trim() || u.username]));
    const rows = tasks.map((t): TaskListRow => {
      const done = isDone(t);
      const status = t.columnName ?? t.columnCategory;
      return {
        key: t.key ?? '',
        title: t.title ?? '',
        projectName: t.projectName,
        // Task archive: an archived task's row says so (only listed with "Include archived").
        status: t.archivedAt ? `${status} · Archived` : status,
        category: t.columnCategory,
        priority: t.priority ?? 'NORMAL',
        assignees: t.assigneeIds.map((id) => nameOf.get(id)).filter((n): n is string => Boolean(n)),
        dueDate: dueDayKey(t.dueDate, timeZone),
        completedAt: done ? t.completedAt : null,
        done,
        overdue: rules.overdue(t),
        mergedFrom: t.mergedFrom ?? [],
        guests: t.guests ?? [],
        categories: t.categories ?? [],
        fields: t.fields ?? [],
        ...(t.archivedAt ? { archived: true } : {}),
      };
    });
    return rows.sort(
      (a, b) =>
        Number(a.done) - Number(b.done) ||
        (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
        a.key.localeCompare(b.key, undefined, { numeric: true }),
    );
  }

  /** Daily time series (completion, overdue trend, burndown + velocity) over a date range. */
  async function timeSeriesReport(opts: { from: string; to: string } & ReportFilter): Promise<TimeSeriesResult> {
    // The same period rules as every other report (a task that doesn't count adds nothing to the series anyway).
    const [tasks, week] = await Promise.all([tasksFor(opts), weekStart ? weekStart() : Promise.resolve<WeekStart>(0)]);
    return buildTimeSeries(tasks, opts.from, opts.to, timeZone, week);
  }
  /**
   * Department Management (20 Dec 2026): figures for groups of projects (each department's), from ONE read of the
   * filter's tasks — a project outside the filter's scope never counts. Same period rules as every other report.
   */
  async function groupFigures(filter: ReportFilter, groups: ReadonlyMap<string, ReadonlySet<string>>): Promise<Map<string, GroupFigures>> {
    const rules = rulesFor(filter);
    const [all, activity] = await Promise.all([tasksFor(filter, rules), activityFor(filter)]);
    const out = new Map<string, GroupFigures>();
    for (const [key, projects] of groups) {
      const ts = all.filter((t) => projects.has(t.projectId));
      const c = completionStats(ts, timeZone, rules);
      out.set(key, { total: ts.length, open: ts.length - c.completed, overdue: ts.filter(rules.overdue).length, done: c.completed, onTimeRate: c.onTimeRate, activity: sumActivity(activity.filter((a) => a.projectId !== null && projects.has(a.projectId))) });
    }
    return out;
  }
  return { taskStatusReport, projectPerformanceReport, workloadReport, completionReport, timeSeriesReport, taskListReport, activityReport, groupFigures, timeZone };
}

export type ReportService = ReturnType<typeof createReportService>;
