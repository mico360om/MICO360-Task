import type { Prisma, PrismaClient } from '@prisma/client';
import { createPrismaTaskRepository, firstFreeKey, highestKeyNumber, isTaskKeyConflict, liveTaskWhere } from './prisma-task-repository';
import { TaskKeyConflictError } from './task-repository';
import { TaskChangedConflictError, TaskMovedConflictError, type TaskMoveRepository } from './task-move-repository';
import { moveHistory } from './task-move-history';
import { managedVisibleWhere } from '../projects/project-managers';
import { ARCHIVE_SELECT, archivedOf, liveProjectWhere } from '../companies/project-archive';
import { sharesProjectCompanyWhere } from '../companies/company-access';
import { alignTaskGuests, guestsToCopy } from '../guests/guest-store';
import { categoryPlanFor, setTaskCategories, taskCategoryNames } from '../categories/category-store';
import { fieldMovePlan, moveFieldValues } from '../task-fields/task-field-service';

// companies: with its companies' statuses, so it says whether it counts as archived.
const projectSelect = { id: true, code: true, name: true, status: true, defaultDueToday: true, color: true, icon: true, imageUrl: true, companies: ARCHIVE_SELECT.companies } as const;
type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }>;
const toMoveProject = ({ companies, ...p }: ProjectRow) => ({ ...p, archived: archivedOf({ status: p.status, companies }) });
const displayName = (u: { username: string; firstName: string | null; lastName: string | null }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

/**
 * Prisma-backed moves between projects. The move itself is one transaction: the task takes the new
 * project's next number (after the highest used, old keys included), its old key is kept in task_key_aliases, the
 * people chosen join the new team or leave the task, and its history is filed under the new project
 * with a PROJECT_CHANGED line. A key taken at the same moment (unique index on tasks and on old keys)
 * rolls it all back for the service to try the next number.
 */
export function createPrismaTaskMoveRepository(prisma: PrismaClient): TaskMoveRepository {
  const tasks = createPrismaTaskRepository(prisma);
  return {
    async findTasks(ids) {
      if (ids.length === 0) return [];
      const rows = await prisma.task.findMany({
        where: { id: { in: ids }, ...liveTaskWhere },
        select: {
          id: true, key: true, title: true, projectId: true, columnId: true, isMilestone: true, clientVisible: true, dueDate: true, startDate: true, boardDate: true,
          completedAt: true, recurrenceRule: true, recurrenceParentId: true, version: true, archivedAt: true,
          needsApproval: true, approvalRequestedAt: true, approvalRequestedById: true, approvedAt: true,
          column: { select: { category: true } },
          assignees: { select: { user: { select: { id: true, username: true, firstName: true, lastName: true } } }, orderBy: { assignedAt: 'asc' } },
          _count: { select: { externalContacts: true } },
        },
      });
      return rows.map((t) => ({
        id: t.id,
        key: t.key,
        title: t.title,
        projectId: t.projectId,
        columnId: t.columnId,
        columnCategory: t.column?.category ?? null,
        isMilestone: t.isMilestone,
        clientVisible: t.clientVisible,
        dueDate: t.dueDate,
        startDate: t.startDate,
        boardDate: t.boardDate,
        completedAt: t.completedAt,
        version: t.version,
        needsApproval: t.needsApproval,
        approvalRequestedAt: t.approvalRequestedAt,
        approvalRequestedById: t.approvalRequestedById,
        approvedAt: t.approvedAt,
        repeats: t.recurrenceRule !== null,
        inSeries: t.recurrenceRule !== null || t.recurrenceParentId !== null,
        assignees: t.assignees.map((a) => ({ id: a.user.id, name: displayName(a.user) })),
        guestCount: t._count.externalContacts,
        archivedAt: t.archivedAt,
      }));
    },

    async categoryAndGuestChanges(taskId, projectId) {
      const plan = await categoryPlanFor(prisma, await taskCategoryNames(prisma, taskId), projectId);
      // Custom task fields: the values the new project has no field of the same name and type for.
      const now = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
      const fieldsDropped = now && now.projectId !== projectId ? (await fieldMovePlan(prisma, taskId, now.projectId, projectId)).drop : [];
      return { categoriesDropped: plan.drop.map((c) => c.name), guestsCopied: await guestsToCopy(prisma, taskId, projectId), fieldsDropped };
    },

    async findProject(id) {
      const p = await prisma.project.findFirst({ where: { id, deletedAt: null }, select: projectSelect });
      return p ? toMoveProject(p) : null;
    },

    async listOpenProjects() {
      // companies: not completed, and live (not archived by its own status or by all its companies).
      const rows = await prisma.project.findMany({ where: liveProjectWhere({ deletedAt: null, status: { not: 'COMPLETED' } }), select: projectSelect, orderBy: { name: 'asc' } });
      return rows.map(toMoveProject);
    },

    async managedProjectIds(userId) {
      // Its owner, its named manager or a MANAGER member (project-managers), inside one of their
      // active companies (companies: managedVisibleWhere — a company they lost takes its projects along).
      const rows = await prisma.project.findMany({ where: { deletedAt: null, ...managedVisibleWhere(userId) }, select: { id: true } });
      return rows.map((r) => r.id);
    },

    async listColumns(projectId) {
      return prisma.kanbanColumn.findMany({ where: { projectId }, select: { id: true, name: true, category: true, position: true, enabled: true }, orderBy: { position: 'asc' } });
    },

    async joinableIds(projectId, userIds) {
      // companies: admins, and people in one of the project's active companies, may join its team.
      if (userIds.length === 0) return [];
      const rows = await prisma.user.findMany({
        where: { id: { in: userIds }, OR: [{ roles: { some: { role: { name: 'ADMIN' } } } }, sharesProjectCompanyWhere(projectId)] },
        select: { id: true },
      });
      const may = new Set(rows.map((r) => r.id));
      return userIds.filter((id) => may.has(id));
    },
    async teamIds(projectId, userIds) {
      if (userIds.length === 0) return [];
      const [project, admins] = await Promise.all([
        prisma.project.findFirst({
          where: { id: projectId },
          select: { ownerId: true, managerId: true, members: { where: { userId: { in: userIds } }, select: { userId: true } } },
        }),
        prisma.userRole.findMany({ where: { userId: { in: userIds }, role: { name: 'ADMIN' } }, select: { userId: true } }),
      ]);
      if (!project) return [];
      const team = new Set([project.ownerId, project.managerId, ...project.members.map((m) => m.userId), ...admins.map((a) => a.userId)]);
      return userIds.filter((id) => team.has(id));
    },

    async nextKeyNumber(projectId) {
      return (await highestKeyNumber(prisma, projectId)) + 1;
    },

    async move(w) {
      let key = '';
      try {
        await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
          // The next number, read in this transaction: a task that beat an earlier try is counted now.
          // Bulk lane (Undo of a bulk move): its own old number there, when it still is one.
          const own = w.reclaimKey ? await tx.taskKeyAlias.findUnique({ where: { key: w.reclaimKey }, select: { taskId: true, projectId: true } }) : null;
          if (w.reclaimKey && own && own.taskId === w.taskId && own.projectId === w.to.projectId) {
            await tx.taskKeyAlias.delete({ where: { key: w.reclaimKey } });
            key = w.reclaimKey;
          } else key = await firstFreeKey(tx, w.to.code, (await highestKeyNumber(tx, w.to.projectId)) + 1);
          // The old key keeps finding the task (it is already kept when the task moved away before and back).
          const kept = await tx.taskKeyAlias.findUnique({ where: { key: w.from.key }, select: { taskId: true } });
          if (!kept) await tx.taskKeyAlias.create({ data: { key: w.from.key, taskId: w.taskId, projectId: w.from.projectId } });
          else if (kept.taskId !== w.taskId) throw new TaskMovedConflictError(w.taskId);
          // At the bottom of its new column.
          const last = await tx.task.aggregate({ where: { columnId: w.columnId, deletedAt: null }, _max: { position: true } });
          // Saved only if the task is still where, and as, it was read: two moves of one task can't both
          // win, and a task completed (or edited) meanwhile isn't moved on what was read before.
          const { count } = await tx.task.updateMany({
            where: { id: w.taskId, projectId: w.from.projectId, key: w.from.key, version: w.version, deletedAt: null },
            // "Show to client" belongs to the old project's client page: the task leaves it.
            data: { ...w.patch, key, projectId: w.to.projectId, columnId: w.columnId, position: (last._max.position ?? -1) + 1, clientVisible: false, clientShowDescription: false, clientAcceptedAt: null, clientAcceptedById: null, version: { increment: 1 } },
          });
          if (count === 0) {
            const now = await tx.task.findFirst({ where: { id: w.taskId, deletedAt: null }, select: { projectId: true, key: true } });
            if (!now || now.projectId !== w.from.projectId || now.key !== w.from.key) throw new TaskMovedConflictError(w.taskId);
            throw new TaskChangedConflictError(w.taskId);
          }
          // 1.23.7: so does "Show to client" on its files (the new project's clients don't inherit them).
          await tx.attachment.updateMany({ where: { taskId: w.taskId, clientVisible: true }, data: { clientVisible: false } });
          if (w.addToTeam.length > 0) {
            await tx.projectMember.createMany({ data: w.addToTeam.map((userId) => ({ projectId: w.to.projectId, userId })), skipDuplicates: true });
          }
          if (w.unassign.length > 0) await tx.taskAssignee.deleteMany({ where: { taskId: w.taskId, userId: { in: w.unassign.map((p) => p.id) } } });
          // 1.24: its categories become the new project's of the same name (the rest are dropped), and its
          // guests another company's are copied onto the new project's company list and linked there.
          const plan = await categoryPlanFor(tx, await taskCategoryNames(tx, w.taskId), w.to.projectId);
          await setTaskCategories(tx, w.taskId, plan.keep, w.actorId);
          await alignTaskGuests(tx, [w.taskId], w.actorId);
          // Custom task fields: values kept where the new project has a field of the same name and type.
          const fieldsDropped = await moveFieldValues(tx, w.taskId, w.from.projectId, w.to.projectId, w.actorId);

          // Its history goes with it: every line is filed under the new project. Then the move's own
          // lines (task-move-history), a millisecond apart so they read in the order they are written.
          await tx.activity.updateMany({ where: { taskId: w.taskId }, data: { projectId: w.to.projectId } });
          const at = Date.now();
          let i = 0;
          for (const line of moveHistory(w, key)) {
            await tx.activity.create({
              data: { taskId: line.taskId, projectId: line.projectId, userId: w.actorId, action: line.action, meta: line.meta as Prisma.InputJsonValue, createdAt: new Date(at + i++) },
            });
          }
          for (const name of fieldsDropped) {
            await tx.activity.create({
              data: { taskId: w.taskId, projectId: w.to.projectId, userId: w.actorId, action: 'FIELD_CHANGED', meta: { name, moved: true, text: `removed ${name} (the new project has no such field)` }, createdAt: new Date(at + i++) },
            });
          }
          for (const c of plan.drop) {
            await tx.activity.create({
              data: { taskId: w.taskId, projectId: w.to.projectId, userId: w.actorId, action: 'CATEGORY_REMOVED', meta: { name: c.name, categoryId: c.id, moved: true }, createdAt: new Date(at + i++) },
            });
          }
        });
      } catch (err) {
        if (isTaskKeyConflict(err)) throw new TaskKeyConflictError(key);
        throw err;
      }
      const moved = await tasks.findById(w.taskId);
      if (!moved) throw new TaskMovedConflictError(w.taskId);
      return moved;
    },
  };
}
