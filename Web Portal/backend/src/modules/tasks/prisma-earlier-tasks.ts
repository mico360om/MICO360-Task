import type { PrismaClient } from '@prisma/client';
import { personName } from '../../lib/person-summary';
import type { EarlierTask } from './start-early';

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

  return { unfinished, waitingCounts };
}

export type PrismaEarlierTasks = ReturnType<typeof createPrismaEarlierTasks>;
