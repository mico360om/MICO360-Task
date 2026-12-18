import type { PrismaClient } from '@prisma/client';
import { personName } from '../../lib/person-summary';
import { Prisma } from '@prisma/client';
import { NOT_STARTED_STAGES, type EarlierTask } from './start-early';

/**
 * Task dependencies (18 Dec 2026): an earlier task ("Blocked by") that still holds a task back — not Done (no
 * completion and not in a Done column), not archived, not in the Recycle Bin (a merged task is deleted too), in a
 * live project. The same filter for one task's list and for the list rows' "Waiting on N" count.
 */
export const unfinishedEarlierWhere = {
  dependsOn: {
    is: {
      deletedAt: null,
      archivedAt: null,
      completedAt: null,
      column: { is: { category: { not: 'DONE' as const } } },
      project: { is: { deletedAt: null } },
    },
  },
};

export function createPrismaEarlierTasks(prisma: PrismaClient) {
  /** A task's unfinished earlier tasks, by key. */
  async function unfinished(taskId: string): Promise<EarlierTask[]> {
    const rows = await prisma.taskDependency.findMany({
      where: { taskId, ...unfinishedEarlierWhere },
      select: {
        dependsOn: {
          select: {
            id: true,
            key: true,
            title: true,
            projectId: true,
            dueDate: true,
            column: { select: { name: true, category: true } },
            assignees: { select: { user: { select: { username: true, firstName: true, lastName: true } } } },
          },
        },
      },
    });
    return rows
      .map(({ dependsOn: t }) => ({
        id: t.id,
        key: t.key,
        title: t.title,
        projectId: t.projectId,
        status: t.column.name,
        category: t.column.category,
        dueDate: t.dueDate,
        assignees: t.assignees.map((a) => personName(a.user)),
      }))
      .sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  }

  /** How many unfinished earlier tasks each open task has (one query for a whole list; absent = none). */
  async function waitingCounts(taskIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!taskIds.length) return out;
    const rows = await prisma.taskDependency.groupBy({ by: ['taskId'], where: { taskId: { in: taskIds }, ...unfinishedEarlierWhere }, _count: { _all: true } });
    for (const r of rows) out.set(r.taskId, r._count._all);
    return out;
  }

  /** Of these tasks, the unfinished earlier tasks of each (id, key and project, by key) — one query (a bulk confirmation). */
  async function unfinishedOfMany(taskIds: string[]): Promise<Map<string, { id: string; key: string; projectId: string }[]>> {
    const out = new Map<string, { id: string; key: string; projectId: string }[]>();
    if (!taskIds.length) return out;
    const rows = await prisma.taskDependency.findMany({ where: { taskId: { in: taskIds }, ...unfinishedEarlierWhere }, select: { taskId: true, dependsOn: { select: { id: true, key: true, projectId: true } } } });
    for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), r.dependsOn]);
    for (const list of out.values()) list.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
    return out;
  }

  return { unfinished, waitingCounts, unfinishedOfMany };
}

export type PrismaEarlierTasks = ReturnType<typeof createPrismaEarlierTasks>;

/** Ready to start (ready-to-start.ts): the waiting tasks of a finished one, their state, and the once-only mark. */
export function createPrismaReadyPorts(prisma: PrismaClient) {
  return {
    async waitingOn(blockerId: string): Promise<string[]> {
      const rows = await prisma.taskDependency.findMany({ where: { dependsOnTaskId: blockerId, task: { is: { deletedAt: null, archivedAt: null } } }, select: { taskId: true } });
      return rows.map((r) => r.taskId);
    },
    async state(taskId: string) {
      const t = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null, archivedAt: null }, select: { key: true, title: true, completedAt: true, column: { select: { category: true } } } });
      if (!t) return null;
      const unfinished = await prisma.taskDependency.count({ where: { taskId, ...unfinishedEarlierWhere } });
      return { notStarted: !t.completedAt && NOT_STARTED_STAGES.includes(t.column.category), unfinished, key: t.key, title: t.title };
    },
    /** One statement: only the first caller sets it (two blockers finished at once tell them once). Its updatedAt stays. */
    async claim(taskId: string): Promise<boolean> {
      return (await prisma.$executeRaw`UPDATE tasks SET readyNoticeAt = ${new Date()} WHERE id = ${taskId} AND readyNoticeAt IS NULL`) === 1;
    },
    /** This task holds others back now: not Done, not archived, not in the Recycle Bin, in a live project. */
    async isUnfinished(taskId: string): Promise<boolean> {
      const held = unfinishedEarlierWhere.dependsOn.is;
      return (await prisma.task.count({ where: { id: taskId, ...held } })) > 0;
    },
    /** Clear the told mark (one statement; the tasks' updatedAt stays): they can be told again once ready. */
    async rearm(taskIds: string[]): Promise<void> {
      if (!taskIds.length) return;
      await prisma.$executeRaw`UPDATE tasks SET readyNoticeAt = NULL WHERE id IN (${Prisma.join(taskIds)}) AND readyNoticeAt IS NOT NULL`;
    },
    async assigneeIds(taskId: string): Promise<string[]> {
      return (await prisma.taskAssignee.findMany({ where: { taskId }, select: { userId: true } })).map((a) => a.userId);
    },
  };
}
