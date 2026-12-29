import type { PrismaClient } from '@prisma/client';
import { isOverdue } from '../../lib/due-date';
import { projectAudienceIds } from '../tasks/prisma-assignee-repository';
import { arrange } from '../tasks/checklist-tree';
import { isTaskDone } from '../tasks/task-status';
import { personName } from '../tasks/task-export';
import { fieldsOfProject } from '../task-fields/task-field-service';
import type { TaskFieldDef } from '../tasks/task-fields';
import type { ProjectForExcel, TaskListRow, TemplateData } from './project-tasks-files';

/** Board Excel (30 Dec 2026): what a project's import template and its exported task list show. */
export interface ProjectTasksSource {
  /** The project with its board columns and live extra fields; null when it isn't there (deleted). */
  project(projectId: string): Promise<ProjectForExcel | null>;
  /** Its categories and the people who can be given its tasks. */
  templateLists(projectId: string): Promise<Pick<TemplateData, 'categories' | 'team'>>;
  /** Its current tasks (not archived or deleted) in the board's order; `only`: these of them. At most `most`, and how many there are. */
  tasks(projectId: string, most: number, only?: string[]): Promise<{ rows: TaskListRow[]; total: number }>;
}

const AT_ONCE = 500;
const person = { select: { firstName: true, lastName: true, username: true } } as const;

/** A person as the files name them: a name two people on the site share (the import couldn't tell them apart), or one with a comma, is their username. */
async function nameInFile(prisma: PrismaClient): Promise<(u: { firstName: string; lastName: string; username: string }) => string> {
  const key = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim().toLowerCase().replace(/\s+/g, ' ');
  const everyone = await prisma.user.findMany({ where: { deletedAt: null, NOT: { roles: { some: { role: { name: 'CLIENT' } } } } }, select: { firstName: true, lastName: true } });
  const count = new Map<string, number>();
  for (const u of everyone) count.set(key(u), (count.get(key(u)) ?? 0) + 1);
  return (u) => ((count.get(key(u)) ?? 0) > 1 || /[,;]/.test(personName(u)) ? u.username : personName(u));
}

export function createPrismaProjectTasksSource(prisma: PrismaClient, timeZone: string, now: () => Date = () => new Date()): ProjectTasksSource {
  return {
    async project(projectId) {
      const p = await prisma.project.findFirst({
        where: { id: projectId, deletedAt: null },
        select: { id: true, code: true, name: true, columns: { where: { enabled: true }, orderBy: { position: 'asc' }, select: { id: true, name: true } } },
      });
      if (!p) return null;
      const fields: TaskFieldDef[] = (await fieldsOfProject(prisma, projectId)).filter((f) => !f.archived);
      return { id: p.id, code: p.code, name: p.name, columns: p.columns, fields };
    },

    async templateLists(projectId) {
      const [categories, ids] = await Promise.all([
        prisma.projectCategory.findMany({ where: { projectId, retiredAt: null }, orderBy: { position: 'asc' }, select: { name: true } }),
        projectAudienceIds(prisma, projectId),
      ]);
      const team = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, ...person.select }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
      const nameOf = await nameInFile(prisma);
      return { categories: categories.map((c) => c.name), team: team.map(nameOf) };
    },

    async tasks(projectId, most, only) {
      const where = { projectId, deletedAt: null, archivedAt: null, ...(only ? { id: { in: only } } : {}) } as const;
      const total = await prisma.task.count({ where });
      const order = await prisma.task.findMany({ where, orderBy: [{ column: { position: 'asc' } }, { position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: most, select: { id: true } });
      const nameOf = await nameInFile(prisma);
      const rows: TaskListRow[] = [];
      for (let i = 0; i < order.length; i += AT_ONCE) {
        const ids = order.slice(i, i + AT_ONCE).map((t) => t.id);
        const found = await prisma.task.findMany({
          where: { id: { in: ids } },
          select: {
            id: true, key: true, title: true, description: true, priority: true, startDate: true, dueDate: true, completedAt: true, createdAt: true, updatedAt: true,
            approvalRequestedAt: true, progress: true, estimatedHours: true, isMilestone: true,
            column: { select: { id: true, name: true, category: true } },
            createdBy: person,
            assignees: { select: { user: person } },
            tags: { select: { tag: { select: { name: true } } } },
            categories: { select: { category: { select: { name: true, position: true } } } },
            fieldValues: { select: { fieldId: true, value: true } },
            checklistLists: true,
            checklist: true,
          },
        });
        const by = new Map(found.map((t) => [t.id, t]));
        for (const id of ids) {
          const t = by.get(id);
          if (!t) continue;
          rows.push({
            key: t.key,
            title: t.title,
            description: t.description ?? '',
            columnId: t.column.id,
            status: t.column.name,
            priority: t.priority,
            assignees: t.assignees.map((a) => nameOf(a.user)),
            startDate: t.startDate,
            dueDate: t.dueDate,
            estimatedHours: t.estimatedHours,
            categories: t.categories.map((c) => c.category).sort((a, b) => a.position - b.position).map((c) => c.name),
            tags: t.tags.map((x) => x.tag.name),
            checklist: arrange(t.checklistLists, t.checklist).items.map((x) => x.text),
            fields: Object.fromEntries(t.fieldValues.map((v) => [v.fieldId, v.value])),
            progress: t.progress,
            isMilestone: t.isMilestone,
            // As the project's PDF says it: never once finished, nor while it waits for approval.
            overdue: !isTaskDone({ columnCategory: t.column.category, completedAt: t.completedAt }) && !t.approvalRequestedAt && isOverdue(t.dueDate, timeZone, now()),
            createdBy: personName(t.createdBy),
            createdAt: t.createdAt,
            completedAt: t.completedAt,
            updatedAt: t.updatedAt,
          });
        }
      }
      return { rows, total };
    },
  };
}
