/** Reads what a project's PDF shows that no page already answers: its task list, its names, and the totals the limits are said against. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { isOverdue } from '../../lib/due-date';
import { isTaskDone } from '../tasks/task-status';
import { personName } from '../tasks/task-export';
import type { ProjectExportData, ProjectTaskRow } from './project-export';

export interface ProjectExportFacts {
  owner: string | null;
  manager: string | null;
  createdBy: string | null;
  taskFields: string[];
  statuses: ProjectExportData['statuses'];
}

export interface ProjectExportSource {
  /** Its people's names, its own task fields and its board's statuses; null when it isn't there (deleted). */
  facts(projectId: string): Promise<ProjectExportFacts | null>;
  /** Its tasks in the board's order (status by status), archived ones last: at most `most` of them, and how many there are. */
  taskRows(projectId: string, most: number): Promise<{ rows: ProjectTaskRow[]; total: number }>;
  /** How many meetings it has, and decisions and action items in all. */
  meetingTotals(projectId: string): Promise<{ meetings: number; decisions: number; actionItems: number }>;
  /** Lines in its activity. */
  activityTotal(projectId: string): Promise<number>;
}

export function createPrismaProjectExportSource(prisma: PrismaClient, timeZone: string, now: () => Date = () => new Date()): ProjectExportSource {
  const person = { select: { firstName: true, lastName: true, username: true } } as const;
  return {
    async facts(projectId) {
      const p = await prisma.project.findFirst({
        where: { id: projectId, deletedAt: null },
        select: { ownerId: true, managerId: true, createdById: true, columns: { orderBy: { position: 'asc' }, select: { id: true, name: true, category: true } } },
      });
      if (!p) return null;
      const ids = [p.ownerId, p.managerId, p.createdById].filter((id): id is string => !!id);
      const [people, fields] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, ...person.select } }),
        prisma.projectTaskField.findMany({ where: { projectId, archivedAt: null }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { name: true } }),
      ]);
      const name = (id: string | null) => {
        const u = id ? people.find((x) => x.id === id) : undefined;
        return u ? personName(u) : null;
      };
      return { owner: name(p.ownerId), manager: name(p.managerId), createdBy: name(p.createdById), taskFields: fields.map((f) => f.name), statuses: p.columns };
    },

    async taskRows(projectId, most) {
      const live = { projectId, deletedAt: null } as const;
      const read = (where: Prisma.TaskWhereInput, take: number) =>
        prisma.task.findMany({
          where: { ...live, ...where },
          orderBy: [{ column: { position: 'asc' } }, { position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          take,
          select: {
            id: true, key: true, title: true, priority: true, dueDate: true, completedAt: true, approvalRequestedAt: true, progress: true, isMilestone: true, archivedAt: true,
            column: { select: { id: true, name: true, category: true } },
            assignees: { select: { user: person } },
          },
        });
      const total = await prisma.task.count({ where: live });
      const current = await read({ archivedAt: null }, most);
      const archived = current.length < most && current.length < total ? await read({ archivedAt: { not: null } }, most - current.length) : [];
      const rows = [...current, ...archived].map((t): ProjectTaskRow => ({
        id: t.id,
        key: t.key,
        title: t.title,
        status: t.column.name,
        statusId: t.column.id,
        category: t.column.category,
        priority: t.priority,
        dueDate: t.dueDate,
        // As the task's own PDF says it: never once finished, nor while it waits for approval.
        overdue: !isTaskDone({ columnCategory: t.column.category, completedAt: t.completedAt }) && !t.approvalRequestedAt && isOverdue(t.dueDate, timeZone, now()),
        progress: t.progress,
        isMilestone: t.isMilestone,
        assignees: t.assignees.map((a) => personName(a.user)),
        archivedAt: t.archivedAt,
      }));
      return { rows, total };
    },

    async meetingTotals(projectId) {
      const meeting = { projectId, deletedAt: null } as const;
      const [meetings, decisions, actionItems] = await Promise.all([
        prisma.meeting.count({ where: meeting }),
        prisma.meetingNote.count({ where: { deletedAt: null, type: 'DECISION', meeting: { is: meeting } } }),
        prisma.actionItem.count({ where: { OR: [{ projectId, meetingId: null }, { projectId, meeting: { is: { deletedAt: null } } }, { meeting: { is: meeting } }] } }),
      ]);
      return { meetings, decisions, actionItems };
    },

    activityTotal: (projectId) => prisma.activity.count({ where: { projectId } }),
  };
}
