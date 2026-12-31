import type { PrismaClient } from '@prisma/client';
import { daysUntilDue, dueDayKey } from '../../lib/due-date';
import type { UrgentTaskDetails } from '../email/email-templates';
import { leafCounts } from '../tasks/checklist-tree';

/**
 * The task as the "SMS didn't reach you" email shows it (owner, 31 Dec 2026). Null when the task is gone, or the person
 * may no longer open it (taken off the project since the SMS was made).
 */
export function createUrgentTaskDetails(deps: { prisma: PrismaClient; timeZone: string; canView(userId: string, roles: string[], taskId: string): Promise<boolean>; now?: () => Date }) {
  return async (taskId: string, userId: string): Promise<UrgentTaskDetails | null> => {
    const roles = (await deps.prisma.userRole.findMany({ where: { userId }, select: { role: { select: { name: true } } } })).map((r) => r.role.name);
    if (!(await deps.canView(userId, roles, taskId))) return null;
    const person = { select: { firstName: true, lastName: true, username: true } } as const;
    const t = await deps.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: {
        key: true, title: true, description: true, priority: true, startDate: true, dueDate: true, progress: true, completedAt: true, createdById: true,
        column: { select: { name: true } },
        project: { select: { name: true, managerId: true } },
        assignees: { select: { user: person }, orderBy: [{ assignedAt: 'asc' }, { userId: 'asc' }] },
        checklist: { where: { deletedAt: null }, select: { id: true, parentId: true, done: true } },
        _count: { select: { attachments: true } },
      },
    });
    if (!t) return null;
    const ids = [t.project.managerId, t.createdById].filter((x): x is string => !!x);
    const people = new Map((await deps.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, ...person.select } })).map((u) => [u.id, nameOf(u)]));
    return {
      key: t.key,
      title: t.title,
      projectName: t.project.name,
      status: t.column.name,
      priority: t.priority,
      startDay: dueDayKey(t.startDate, deps.timeZone),
      dueDay: dueDayKey(t.dueDate, deps.timeZone),
      daysLeft: t.completedAt ? null : daysUntilDue(t.dueDate, deps.timeZone, deps.now?.() ?? new Date()),
      progress: t.progress,
      assignees: t.assignees.map((a) => nameOf(a.user)),
      projectManager: (t.project.managerId && people.get(t.project.managerId)) || null,
      createdBy: people.get(t.createdById) ?? null,
      checklist: leafCounts(t.checklist),
      attachments: t._count.attachments,
      description: t.description,
    };
  };
}

const nameOf = (u: { firstName: string | null; lastName: string | null; username: string }) => `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username;
