import type { PrismaClient } from '@prisma/client';
import { dueDayKey, zonedDayKey } from '../../lib/due-date';
import { daysBetween } from '../../lib/working-days';
import { liveProjectWhere } from '../companies/project-archive';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { SLIP_WINDOW_DAYS, type WarningTask } from './early-warnings';
import type { AiProjectsSource, ProjectFacts } from './ai-projects-source';

const ACTIVE = { deletedAt: null, status: 'ACTIVE' as const, ...STAFF_ONLY_WHERE };
const LIVE_PROJECT = liveProjectWhere({ deletedAt: null, status: { not: 'COMPLETED' } });
/** The shared "open" rule (the Workload page's): not in a Done column, no completion time, not archived. */
const OPEN = { deletedAt: null, archivedAt: null, mergedAt: null, completedAt: null, column: { category: { not: 'DONE' as const } } };
const DAY_MS = 86_400_000;

const nameOf = (u: { firstName: string | null; lastName: string | null; username: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username;

/** Was this UPDATED line a due date moved later (both days set, the new one after the old one)? */
export function isSlip(meta: unknown): boolean {
  const changes = (meta as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(changes)) return false;
  return changes.some((c) => {
    const x = c as { field?: unknown; from?: unknown; to?: unknown };
    return x.field === 'dueDate' && typeof x.from === 'string' && typeof x.to === 'string' && x.to > x.from;
  });
}

/**
 * AI for projects: the plain reads behind early warnings, workload suggestions and the Team update. Who may ask is
 * decided by the routes (canViewProject / canManageProject) before anything here is read.
 */
export function createPrismaAiProjectsSource(prisma: PrismaClient): AiProjectsSource {
  return {
    async project(projectId, now, timeZone): Promise<ProjectFacts | null> {
      const p = await prisma.project.findFirst({
        where: { id: projectId, deletedAt: null },
        select: { id: true, name: true, code: true, status: true, ownerId: true, managerId: true, updatedAt: true, members: { where: { role: 'MANAGER', user: ACTIVE }, select: { userId: true }, orderBy: { addedAt: 'asc' } } },
      });
      if (!p) return null;
      const today = zonedDayKey(now, timeZone);
      const since = new Date(now.getTime() - SLIP_WINDOW_DAYS * DAY_MS);
      const [tasks, lastTask, team] = await Promise.all([
        prisma.task.findMany({
          where: { ...OPEN, projectId, approvalRequestedAt: null },
          select: { id: true, key: true, title: true, version: true, dueDate: true, updatedAt: true, column: { select: { category: true } }, assignees: { where: { user: ACTIVE }, select: { userId: true } } },
          orderBy: { createdAt: 'asc' },
          take: 2000,
        }),
        prisma.task.findFirst({ where: { projectId, deletedAt: null }, select: { updatedAt: true }, orderBy: { updatedAt: 'desc' } }),
        prisma.projectMember.findMany({ where: { projectId, user: ACTIVE }, select: { userId: true } }),
      ]);
      const ids = tasks.map((t) => t.id);
      const [moves, lastLines] = await Promise.all([
        ids.length ? prisma.activity.findMany({ where: { taskId: { in: ids }, action: 'UPDATED', createdAt: { gte: since } }, select: { taskId: true, meta: true } }) : [],
        ids.length ? prisma.activity.groupBy({ by: ['taskId'], where: { taskId: { in: ids } }, _max: { createdAt: true } }) : [],
      ]);
      const slips = new Map<string, number>();
      for (const m of moves) if (m.taskId && isSlip(m.meta)) slips.set(m.taskId, (slips.get(m.taskId) ?? 0) + 1);
      const lastLine = new Map(lastLines.map((l) => [l.taskId, l._max.createdAt]));
      const quiet = (at: Date) => Math.max(0, daysBetween(zonedDayKey(at, timeZone), today));
      const lastActivity = [p.updatedAt, lastTask?.updatedAt].filter((d): d is Date => !!d).reduce((a, b) => (b > a ? b : a));
      const managerIds = [...new Set([p.managerId, ...p.members.map((m) => m.userId)].filter((x): x is string => !!x))];
      return {
        id: p.id,
        name: p.name,
        code: p.code,
        status: p.status,
        idleDays: quiet(lastActivity),
        managerIds: managerIds.length ? managerIds : p.ownerId ? [p.ownerId] : [],
        teamIds: [...new Set([p.ownerId, p.managerId, ...team.map((m) => m.userId)].filter((x): x is string => !!x))],
        tasks: tasks.map((t) => {
          const line = lastLine.get(t.id);
          const changed = line && line > t.updatedAt ? line : t.updatedAt;
          const due = dueDayKey(t.dueDate, timeZone);
          const task: WarningTask & { version: number; due: string | null; daysLate: number } = {
            id: t.id,
            key: t.key,
            title: t.title,
            assigneeIds: t.assignees.map((a) => a.userId),
            category: t.column.category,
            slips: slips.get(t.id) ?? 0,
            quietDays: quiet(changed),
            version: t.version,
            due,
            daysLate: due && due < today ? daysBetween(due, today) : 0,
          };
          return task;
        }),
      };
    },

    async people(ids) {
      if (!ids.length) return [];
      const users = await prisma.user.findMany({ where: { id: { in: ids }, ...ACTIVE }, select: { id: true, firstName: true, lastName: true, username: true, locale: true } });
      return users.map((u) => ({ id: u.id, name: nameOf(u), lang: u.locale === 'ar' ? ('ar' as const) : ('en' as const) }));
    },

    async openDueCounts(userIds, from, to) {
      if (!userIds.length) return new Map();
      const rows = await prisma.taskAssignee.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds }, task: { is: { ...OPEN, project: { is: LIVE_PROJECT }, dueDate: { gte: from, lt: to } } } },
        _count: { _all: true },
      });
      return new Map(rows.map((r) => [r.userId, r._count._all]));
    },

    async doneLately(projectId, since) {
      const rows = await prisma.task.findMany({
        where: { projectId, deletedAt: null, mergedAt: null, completedAt: { gte: since } },
        select: { key: true, title: true },
        orderBy: { completedAt: 'desc' },
        take: 20,
      });
      return rows;
    },

    async liveProjectIds() {
      const rows = await prisma.project.findMany({ where: { AND: [LIVE_PROJECT, { status: 'ACTIVE' }] }, select: { id: true } });
      return rows.map((r) => r.id);
    },
  };
}
