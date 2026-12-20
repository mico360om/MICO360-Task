import type { PrismaClient } from '@prisma/client';
import { shiftDayKey, zonedStartOfDay } from '../../lib/due-date';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { LIVE_PROJECT_WHERE } from '../companies/company-access';
import { windowOf, type Counters } from '../kpis/kpi-calc';
import type { KpiEngine } from '../kpis/kpi-engine';
import type { KpiSource } from '../kpis/kpi-source';
import type { SnapshotStore, TargetStore } from '../kpis/kpi-stores';
import { KPI_OPEN_TASK_WHERE, KPI_TASK_WHERE } from '../kpis/kpi-task-scope';
import type { ProjectHealthDetail } from '../project-health/health-service';
import { createFiguresSource, type FigureParts, type FiguresSource, type KpiSpan, type MonthActivity, type ProjectHealthNow } from './report-figures';
import { neutralHealth } from './neutral-health';

/**
 * Monthly reports: the figures' database side (read-only). The KPI counters come from the KPI engine (live) and the
 * stored KPI snapshots (kpi-snapshots.ts, read only); health and risks from the project health service as they are
 * now; the month's activity (tasks opened, milestones, meetings, action items, inspections) from plain counts.
 */
export interface PrismaFiguresDeps {
  prisma: PrismaClient;
  timeZone: string;
  kpi: { source: KpiSource; engine: KpiEngine; snapshots: SnapshotStore };
  targets: TargetStore;
  /** The project health service's detail (null: unknown project, or health not wired). */
  health(projectId: string): Promise<ProjectHealthDetail | null>;
}

const COUNTER_KEYS: (keyof Counters)[] = ['completed', 'dueDone', 'onTime', 'lateCount', 'lateDays', 'cycleCount', 'cycleDays', 'approvalCount', 'approvalHours', 'openDue', 'overdue'];
const pickCounters = (c: Counters): Counters => Object.fromEntries(COUNTER_KEYS.map((k) => [k, c[k]])) as unknown as Counters;
const OPEN_ACTION = ['OPEN', 'IN_PROGRESS', 'PENDING'] as const;
const HELD = ['IN_PROGRESS', 'COMPLETED'] as const;
/** How many projects' health is read at once (a department's projects). */
const HEALTH_BATCH = 5;

export function createPrismaFigureParts(d: PrismaFiguresDeps): FigureParts {
  const { prisma, timeZone: tz } = d;
  const span = (fromDay: string, toDay: string, at: Date) => {
    const from = zonedStartOfDay(fromDay, tz);
    const end = zonedStartOfDay(shiftDayKey(toDay, 1), tz);
    return { from, to: end.getTime() > at.getTime() ? at : end };
  };
  const count = <T extends { projectId: string | null }>(rows: T[], id: string) => rows.filter((r) => r.projectId === id).length;

  return {
    async projects(ids) {
      if (ids.length === 0) return [];
      const rows = await prisma.project.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, mainCompanyId: true, companies: { select: { companyId: true }, orderBy: [{ addedAt: 'asc' }, { companyId: 'asc' }], take: 1 } },
      });
      return rows.map((p) => ({ id: p.id, name: p.name, companyId: p.mainCompanyId ?? p.companies[0]?.companyId ?? null }));
    },

    async live(projectIds, fromDay, toDay, at) {
      const out = new Map<string, KpiSpan>();
      const projects = await d.kpi.source.projects(projectIds);
      if (projects.length === 0) return out;
      const facts = await d.kpi.engine.load(projects, zonedStartOfDay(fromDay, tz), at);
      const counted = d.kpi.engine.counts(facts, windowOf(fromDay, toDay, tz, at));
      for (const [id, c] of counted.projects) out.set(id, { counters: pickCounters(c), progress: c.progress });
      return out;
    },

    async stored(projectIds, month) {
      return d.kpi.snapshots.read({ projectIds, userId: '', months: [month] });
    },

    async activity(projectIds, fromDay, toDay, at) {
      const { from, to } = span(fromDay, toDay, at);
      const ids = { in: projectIds };
      const [opened, due, finished, meetings, actions, inspections] = await Promise.all([
        prisma.task.findMany({ where: { ...KPI_TASK_WHERE, projectId: ids, createdAt: { gte: from, lt: to } }, select: { projectId: true } }),
        prisma.task.findMany({ where: { ...KPI_TASK_WHERE, projectId: ids, isMilestone: true, dueDate: { gte: from, lt: to } }, select: { projectId: true } }),
        prisma.task.findMany({ where: { ...KPI_TASK_WHERE, projectId: ids, isMilestone: true, completedAt: { gte: from, lt: to } }, select: { projectId: true } }),
        prisma.meeting.findMany({ where: { projectId: ids, deletedAt: null, status: { in: [...HELD] }, startAt: { gte: from, lt: to } }, select: { projectId: true } }),
        // Still open at the window's end: made before it and not completed by then (and not cancelled).
        prisma.actionItem.findMany({
          where: { projectId: ids, createdAt: { lt: to }, status: { not: 'CANCELLED' }, OR: [{ completedAt: null, status: { in: [...OPEN_ACTION] } }, { completedAt: { gte: to } }] },
          select: { projectId: true },
        }),
        prisma.inspection.findMany({ where: { projectId: ids, deletedAt: null, finishedAt: { gte: from, lt: to } }, select: { projectId: true, failedCount: true } }),
      ]);
      const out = new Map<string, MonthActivity>();
      for (const id of projectIds) {
        const mine = inspections.filter((i) => i.projectId === id);
        out.set(id, {
          opened: count(opened, id),
          milestonesDue: count(due, id),
          milestonesFinished: count(finished, id),
          meetingsHeld: count(meetings, id),
          openActions: count(actions, id),
          inspectionsDone: mine.length,
          failedItems: mine.reduce((n, i) => n + i.failedCount, 0),
        });
      }
      return out;
    },

    async health(projectIds) {
      // Neutral, count-only words (no task or milestone titles, no names); a few projects at a time.
      const out = new Map<string, ProjectHealthNow>();
      for (let i = 0; i < projectIds.length; i += HEALTH_BATCH) {
        const batch = projectIds.slice(i, i + HEALTH_BATCH);
        const got = await Promise.all(batch.map((id) => d.health(id).catch(() => null)));
        batch.forEach((id, j) => {
          const h = neutralHealth(got[j] ?? null);
          if (h) out.set(id, h);
        });
      }
      return out;
    },

    async targets(projects) {
      const companies = [...new Set(projects.map((p) => p.companyId).filter((c): c is string => !!c))];
      return d.targets.rows(['site', ...companies.map((c) => `company:${c}`), ...projects.filter((p) => p.id).map((p) => `project:${p.id}`)]);
    },

    async customKpis(projectIds, month) {
      if (projectIds.length === 0) return [];
      const rows = await prisma.projectKpi.findMany({
        where: { projectId: { in: projectIds } },
        select: { projectId: true, name: true, unit: true, direction: true, target: true, values: { where: { month }, select: { value: true }, take: 1 } },
        orderBy: [{ projectId: 'asc' }, { position: 'asc' }, { id: 'asc' }],
      });
      return rows.map((k) => ({ projectId: k.projectId, name: k.name, unit: k.unit, value: k.values[0]?.value ?? null, target: k.target, direction: k.direction === 'LOWER' ? 'LOWER' : 'HIGHER' }));
    },

    async department(id) {
      const dept = await prisma.department.findUnique({ where: { id }, select: { companyId: true } });
      if (!dept) return null;
      // Live projects only (not deleted, not archived); a project linked twice is still one project.
      const links = await prisma.projectDepartment.findMany({ where: { departmentId: id, project: { deletedAt: null, AND: [LIVE_PROJECT_WHERE] } }, select: { projectId: true } });
      return { companyId: dept.companyId, projectIds: [...new Set(links.map((l) => l.projectId))] };
    },

    async training(departmentId) {
      // The department's active staff, and their training (not withdrawn): how much of it is completed.
      const ids = (await prisma.user.findMany({ where: { departmentId, deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE }, select: { id: true } })).map((u) => u.id);
      if (ids.length === 0) return { completionPct: null };
      const [all, done] = await Promise.all([
        prisma.trainingEnrolment.count({ where: { withdrawnAt: null, userId: { in: ids } } }),
        prisma.trainingEnrolment.count({ where: { withdrawnAt: null, completedAt: { not: null }, userId: { in: ids } } }),
      ]);
      return { completionPct: all > 0 ? Math.round((done / all) * 100) : null };
    },

    async workload(departmentId, projectIds) {
      const [openTasks, people] = await Promise.all([
        projectIds.length ? prisma.task.count({ where: { ...KPI_OPEN_TASK_WHERE, projectId: { in: projectIds }, completedAt: null, column: { category: { not: 'DONE' } } } }) : Promise.resolve(0),
        prisma.user.count({ where: { departmentId, deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE } }),
      ]);
      return { openTasks, people };
    },
  };
}

/** The figures source on the database. */
export function createPrismaFiguresSource(d: PrismaFiguresDeps): FiguresSource {
  return createFiguresSource(createPrismaFigureParts(d), { timeZone: d.timeZone });
}
