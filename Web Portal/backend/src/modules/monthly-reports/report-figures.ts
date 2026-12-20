/**
 * Monthly reports (design §7, "Figures"): the figures a report shows next to what its people write — worked out by
 * the system, never typed. A project's month: its tasks, milestones, meetings, inspections, KPIs and own KPIs, with
 * its health and risks as they are now. A department's month: the same over its live projects (each counted once,
 * however many of the department's links point at it), with its health as counts per colour, plus training and
 * workload as department totals (never a list of tasks or people).
 *
 * Before day 2 of the next month the month is still running: the figures are live (the KPI engine over the month's
 * first day up to today). From then on they come from the stored KPI snapshots of that month, and a project whose
 * rows are missing (a failed night, a brand-new project) is counted live for the whole month instead.
 *
 * Everything the database knows comes through `FigureParts` (prisma-report-figures-source.ts); this file only adds
 * up, so it is tested with fakes.
 */
import { todayKey } from '../../lib/due-date';
import { projectFigures, type Counters } from '../kpis/kpi-calc';
import { lightOf, monthEnd, PROJECT_METRICS, resolveTargets, roundFor, type Light, type MetricKey, type TargetRow } from '../kpis/kpi-defs';
import { sumSlices } from '../kpis/kpi-snapshots';
import type { SnapshotRow } from '../kpis/kpi-stores';
import type { FiguresMode } from './cycle-rules';

export type HealthRag = 'GREEN' | 'AMBER' | 'RED';

export interface ReportFigures {
  tasks: { opened: number; finished: number; overdue: number; onTimePct: number | null };
  milestones: { due: number; finished: number };
  /** A project's mark and reasons; a department's mark is null and `counts` says how many projects have each colour. */
  health: { rag: HealthRag | null; reasons: { code: string; text: string }[]; counts?: Record<HealthRag, number> };
  /** `project`: which project (a department's list). */
  risks: { code: string; text: string; project?: string }[];
  meetings: { held: number; openActions: number };
  inspections: { done: number; failedItems: number };
  kpis: { metric: MetricKey; value: number | null; light: Light }[];
  projectKpis: { name: string; unit: string; value: number | null; target: number | null; direction: 'HIGHER' | 'LOWER'; project?: string }[];
  /** Departments only, and only for administrators and Training managers (see stripFigures). */
  training?: { completionPct: number | null } | null;
  workload?: { openTasks: number; people: number } | null;
  /** Departments: how many projects were counted. */
  projects?: number;
}

export interface FiguresSource {
  projectMonth(projectId: string, month: string, mode: FiguresMode, at: Date): Promise<ReportFigures | null>;
  departmentMonth(departmentId: string, month: string, mode: FiguresMode, at: Date): Promise<ReportFigures | null>;
}

/** A project's KPI counters over a span of the month, its progress at the span's end and how many days it covers. */
export interface KpiSpan {
  counters: Counters;
  progress: number | null;
}

/** What happened in a project during the month (and what is still open at its end). */
export interface MonthActivity {
  opened: number;
  milestonesDue: number;
  milestonesFinished: number;
  meetingsHeld: number;
  openActions: number;
  inspectionsDone: number;
  failedItems: number;
}

export interface FigureProject {
  id: string;
  name: string;
  /** Its main company (else its first): its KPI targets. */
  companyId: string | null;
}

export interface ProjectHealthNow {
  rag: HealthRag;
  reasons: { code: string; text: string }[];
  risks: { code: string; text: string }[];
}

export interface CustomKpiMonth {
  projectId: string;
  name: string;
  unit: string;
  value: number | null;
  target: number | null;
  direction: 'HIGHER' | 'LOWER';
}

/** The database's side of the figures (read-only). */
export interface FigureParts {
  /** These projects (missing ones are left out). */
  projects(ids: string[]): Promise<FigureProject[]>;
  /** KPI counters of each project from `fromDay` to `toDay` (both included), read now by the KPI engine. */
  live(projectIds: string[], fromDay: string, toDay: string, at: Date): Promise<Map<string, KpiSpan>>;
  /** The stored KPI snapshot project rows (user '') of these projects in this month. */
  stored(projectIds: string[], month: string): Promise<SnapshotRow[]>;
  activity(projectIds: string[], fromDay: string, toDay: string, at: Date): Promise<Map<string, MonthActivity>>;
  /** Health and risks as they are now (they exist only "now"). */
  health(projectIds: string[]): Promise<Map<string, ProjectHealthNow>>;
  targets(projects: FigureProject[]): Promise<TargetRow[]>;
  customKpis(projectIds: string[], month: string): Promise<CustomKpiMonth[]>;
  /** A department: its company (null: shared) and its live projects. Null: no such department. */
  department(id: string): Promise<{ companyId: string | null; projectIds: string[] } | null>;
  /** Completion of the department's people's training assignments. */
  training(departmentId: string): Promise<{ completionPct: number | null }>;
  /** Open tasks in the department's projects and how many people the department has. */
  workload(departmentId: string, projectIds: string[]): Promise<{ openTasks: number; people: number }>;
}

const KPI_METRICS = PROJECT_METRICS.filter((m) => m !== 'blocked');
const MAX_RISKS = 20;
const emptyActivity = (): MonthActivity => ({ opened: 0, milestonesDue: 0, milestonesFinished: 0, meetingsHeld: 0, openActions: 0, inspectionsDone: 0, failedItems: 0 });
const ADDITIVE: (keyof Counters)[] = ['completed', 'dueDone', 'onTime', 'lateCount', 'lateDays', 'cycleCount', 'cycleDays', 'approvalCount', 'approvalHours', 'openDue', 'overdue'];

const dayCount = (from: string, to: string) => Math.max(1, Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1);

/** The days the live figures cover: the month's first day up to today (or the month's last day, once it is over). */
export function liveSpan(month: string, today: string): { fromDay: string; toDay: string } {
  const fromDay = `${month}-01`;
  const end = monthEnd(month);
  const toDay = today < fromDay ? fromDay : today > end ? end : today;
  return { fromDay, toDay };
}

interface ProjectRaw {
  project: FigureProject;
  span: KpiSpan;
  days: number;
  activity: MonthActivity;
  health: ProjectHealthNow | null;
  custom: CustomKpiMonth[];
}

function kpiTiles(c: Counters, days: number, progress: number | null, targets: TargetRow[], where: { companyId: string | null; projectId: string | null }) {
  const figures = projectFigures(c, { weeks: days / 7, blocked: null, progress });
  const resolved = resolveTargets(targets, where);
  return KPI_METRICS.map((metric) => {
    const value = roundFor(metric, (figures as unknown as Record<string, number | null>)[metric] ?? null);
    return { metric, value, light: lightOf(value, resolved[metric], metric) };
  });
}

function tasksOf(c: Counters, opened: number) {
  return { opened, finished: c.completed, overdue: c.overdue, onTimePct: c.dueDone > 0 ? Math.round((c.onTime / c.dueDone) * 100) : null };
}

export function createFiguresSource(parts: FigureParts, opts: { timeZone: string }): FiguresSource {
  /** Each project's month, live or from the snapshots (live for a project whose rows are missing). */
  async function raw(projectIds: string[], month: string, mode: FiguresMode, at: Date): Promise<ProjectRaw[]> {
    const ids = [...new Set(projectIds)];
    if (ids.length === 0) return [];
    const projects = await parts.projects(ids);
    const found = projects.map((p) => p.id);
    if (found.length === 0) return [];
    const today = todayKey(opts.timeZone, at);
    const live = liveSpan(month, today);
    const spans = new Map<string, { span: KpiSpan; days: number }>();
    let liveIds = found;
    if (mode === 'snapshot') {
      const rows = await parts.stored(found, month);
      liveIds = [];
      for (const id of found) {
        const mine = rows.filter((r) => r.projectId === id && r.userId === '' && r.month === month);
        if (mine.length === 0) {
          liveIds.push(id);
          continue;
        }
        const summed = sumSlices(mine);
        const progress = summed.last && typeof summed.last.progress === 'number' ? summed.last.progress : null;
        spans.set(id, { span: { counters: summed.counters, progress }, days: summed.days || dayCount(`${month}-01`, monthEnd(month)) });
      }
    }
    // Snapshot mode means the month is over: a project counted live then covers the whole month.
    const window = mode === 'snapshot' ? { fromDay: `${month}-01`, toDay: monthEnd(month) } : live;
    const activityWindow = mode === 'snapshot' ? window : live;
    const [liveSpans, activity, health, custom] = await Promise.all([
      liveIds.length ? parts.live(liveIds, window.fromDay, window.toDay, at) : Promise.resolve(new Map<string, KpiSpan>()),
      parts.activity(found, activityWindow.fromDay, activityWindow.toDay, at),
      parts.health(found),
      parts.customKpis(found, month),
    ]);
    for (const id of liveIds) {
      const s = liveSpans.get(id);
      if (s) spans.set(id, { span: s, days: dayCount(window.fromDay, window.toDay) });
    }
    return projects.map((project) => {
      const s = spans.get(project.id) ?? { span: { counters: Object.fromEntries(ADDITIVE.map((k) => [k, 0])) as unknown as Counters, progress: null }, days: dayCount(window.fromDay, window.toDay) };
      return {
        project,
        span: s.span,
        days: s.days,
        activity: activity.get(project.id) ?? emptyActivity(),
        health: health.get(project.id) ?? null,
        custom: custom.filter((k) => k.projectId === project.id),
      };
    });
  }

  async function projectMonth(projectId: string, month: string, mode: FiguresMode, at: Date): Promise<ReportFigures | null> {
    const [r] = await raw([projectId], month, mode, at);
    if (!r) return null;
    const targets = await parts.targets([r.project]);
    const c = r.span.counters;
    return {
      tasks: tasksOf(c, r.activity.opened),
      milestones: { due: r.activity.milestonesDue, finished: r.activity.milestonesFinished },
      health: r.health ? { rag: r.health.rag, reasons: r.health.reasons } : { rag: null, reasons: [] },
      risks: (r.health?.risks ?? []).slice(0, MAX_RISKS),
      meetings: { held: r.activity.meetingsHeld, openActions: r.activity.openActions },
      inspections: { done: r.activity.inspectionsDone, failedItems: r.activity.failedItems },
      kpis: kpiTiles(c, r.days, r.span.progress, targets, { companyId: r.project.companyId, projectId: r.project.id }),
      projectKpis: r.custom.map(({ projectId: _p, ...k }) => k),
    };
  }

  async function departmentMonth(departmentId: string, month: string, mode: FiguresMode, at: Date): Promise<ReportFigures | null> {
    const dept = await parts.department(departmentId);
    if (!dept) return null;
    // Each project once, however many links point at it.
    const projectIds = [...new Set(dept.projectIds)];
    const [rows, training, workload] = await Promise.all([raw(projectIds, month, mode, at), parts.training(departmentId), parts.workload(departmentId, projectIds)]);
    const sum = Object.fromEntries(ADDITIVE.map((k) => [k, 0])) as unknown as Counters;
    const act = emptyActivity();
    const counts: Record<HealthRag, number> = { GREEN: 0, AMBER: 0, RED: 0 };
    let days = 0;
    for (const r of rows) {
      for (const k of ADDITIVE) sum[k] += r.span.counters[k];
      for (const k of Object.keys(act) as (keyof MonthActivity)[]) act[k] += r.activity[k];
      if (r.health) counts[r.health.rag] += 1;
      days = Math.max(days, r.days);
    }
    const targets = await parts.targets([{ id: '', name: '', companyId: dept.companyId }]);
    return {
      tasks: tasksOf(sum, act.opened),
      milestones: { due: act.milestonesDue, finished: act.milestonesFinished },
      health: { rag: null, reasons: [], counts },
      risks: rows.flatMap((r) => (r.health?.risks ?? []).map((k) => ({ ...k, project: r.project.name }))).slice(0, MAX_RISKS),
      meetings: { held: act.meetingsHeld, openActions: act.openActions },
      inspections: { done: act.inspectionsDone, failedItems: act.failedItems },
      kpis: kpiTiles(sum, days || dayCount(`${month}-01`, monthEnd(month)), null, targets, { companyId: dept.companyId, projectId: null }),
      projectKpis: rows.flatMap((r) => r.custom.map(({ projectId: _p, ...k }) => ({ ...k, project: r.project.name }))),
      training,
      workload,
      projects: rows.length,
    };
  }

  return { projectMonth, departmentMonth };
}

/** Training and workload are shown only to administrators and Training managers (and never leave the report). */
export function stripFigures(figures: ReportFigures | null, who: { admin: boolean; trainingManager: boolean }): ReportFigures | null {
  if (!figures) return null;
  if (who.admin || who.trainingManager) return figures;
  const rest = { ...figures };
  delete rest.training;
  delete rest.workload;
  return rest;
}

export type FiguresNote = { kind: 'running'; upTo: string } | { kind: 'asAt'; at: string } | { kind: 'final'; at: string };

/** How the figures were taken: still running (up to a day), as at a moment (the snapshots), or final (approved). */
export function figuresNote(r: { month: string; figuresFinal: boolean; figuresAt: Date | null }, mode: FiguresMode, today: string, at: Date): FiguresNote {
  if (r.figuresFinal) return { kind: 'final', at: (r.figuresAt ?? at).toISOString() };
  if (mode === 'live') return { kind: 'running', upTo: liveSpan(r.month, today).toDay };
  return { kind: 'asAt', at: at.toISOString() };
}
