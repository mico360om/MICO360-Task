import type { PrismaClient, ActionItem, Prisma } from '@prisma/client';
import { hasActiveCompany, sharedCompanyWhere } from '../companies/company-access';
import type {
  ActionItemRepository,
  ActionItemRecord,
  CreateActionItemData,
  UpdateActionItemData,
  AssigneeListFilter,
} from './action-item-repository';
import { ClientIdTakenError, isClientIdConflict } from '../offline/client-id';

/** The columns an update sets (shared by the plain and the version-checked write). */
function dataOf(patch: UpdateActionItemData) {
  return {
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.agendaItemId !== undefined ? { agendaItemId: patch.agendaItemId } : {}),
    ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
    ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
    ...(patch.completedAt !== undefined ? { completedAt: patch.completedAt } : {}),
    ...(patch.taskId !== undefined ? { taskId: patch.taskId } : {}),
    // Offline app: every update counts, online ones too.
    version: { increment: 1 },
  };
}

function toRecord(r: ActionItem): ActionItemRecord {
  return {
    id: r.id,
    meetingId: r.meetingId,
    agendaItemId: r.agendaItemId,
    sourceNoteId: r.sourceNoteId,
    projectId: r.projectId,
    description: r.description,
    assigneeId: r.assigneeId,
    priority: r.priority,
    status: r.status,
    dueDate: r.dueDate,
    progress: r.progress,
    completedAt: r.completedAt,
    taskId: r.taskId,
    createdById: r.createdById,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    copiedFromId: r.copiedFromId,
    version: r.version,
    clientId: r.clientId,
  };
}

/** A copy that still counts: in a meeting that isn't deleted (a copy is always in a meeting). */
export const LIVE_COPY: Prisma.ActionItemWhereInput = { meeting: { is: { deletedAt: null } } };

export function createPrismaActionItemRepository(prisma: PrismaClient): ActionItemRepository {
  return {
    async create(data: CreateActionItemData) {
      const row = await prisma.actionItem.create({
        data: {
          meetingId: data.meetingId ?? null,
          agendaItemId: data.agendaItemId ?? null,
          sourceNoteId: data.sourceNoteId ?? null,
          projectId: data.projectId ?? null,
          description: data.description,
          assigneeId: data.assigneeId ?? null,
          priority: data.priority ?? 'NORMAL',
          status: data.status ?? 'OPEN',
          dueDate: data.dueDate ?? null,
          taskId: data.taskId ?? null,
          createdById: data.createdById,
          copiedFromId: data.copiedFromId ?? null,
          ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          ...(data.clientId ? { clientId: data.clientId } : {}),
        },
      }).catch((err: unknown) => {
        if (isClientIdConflict(err)) throw new ClientIdTakenError();
        throw err;
      });
      return toRecord(row);
    },

    async findByClientId(createdById, clientId) {
      const row = await prisma.actionItem.findFirst({ where: { createdById, clientId } });
      return row ? toRecord(row) : null;
    },

    async updateIfVersion(id, version, patch) {
      const { count } = await prisma.actionItem.updateMany({ where: { id, version }, data: dataOf(patch) });
      if (count !== 1) return null;
      const row = await prisma.actionItem.findUnique({ where: { id } });
      return row ? toRecord(row) : null;
    },

    async findById(id) {
      const row = await prisma.actionItem.findUnique({ where: { id } });
      return row ? toRecord(row) : null;
    },

    async listByMeeting(meetingId) {
      const rows = await prisma.actionItem.findMany({
        where: { meetingId },
        orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { createdAt: 'asc' }],
        // QA 1.28: "Copied from: <earlier meeting>" under an imported item.
        include: { copiedFrom: { select: { meeting: { select: { id: true, title: true, startAt: true, deletedAt: true } } } } },
      });
      return rows.map(({ copiedFrom, ...r }) => {
        const m = copiedFrom?.meeting;
        return { ...toRecord(r), copiedFrom: m && !m.deletedAt ? { meetingId: m.id, title: m.title, startAt: m.startAt } : null };
      });
    },

    async listByTask(taskId) {
      return (await prisma.actionItem.findMany({ where: { taskId } })).map(toRecord);
    },

    async listForAssignee(userId, filter: AssigneeListFilter = {}) {
      // Items from deleted meetings drop out of "My Action Items" (standalone items stay).
      const where: Prisma.ActionItemWhereInput = {
        assigneeId: userId,
        OR: [{ meetingId: null }, { meeting: { is: { deletedAt: null } } }],
        // Import from previous MOM (owner, 3 Dec 2026): only the newest copy of a chain is listed.
        copies: { none: LIVE_COPY },
      };
      if (filter.status) where.status = filter.status;
      else if (filter.openOnly) where.status = { notIn: ['COMPLETED', 'CANCELLED'] };
      if (filter.pick) {
        // companies: the picked company's items only (see AssigneeListFilter.pick).
        const { companyId } = filter.pick;
        // The company's projects (they're the person's own items: whether or not they're on its team).
        const projectIds = (await prisma.projectCompany.findMany({ where: { companyId }, select: { projectId: true } })).map((r) => r.projectId);
        where.AND = [
          {
            OR: [
              { projectId: { in: projectIds } },
              { projectId: null, meeting: { is: { projectId: { in: projectIds } } } },
              { projectId: null, meeting: { is: { projectId: null, companyId } } },
              { projectId: null, meetingId: null },
            ],
          },
        ];
      }
      else if (!filter.admin) {
        // companies: no pick — the person's own items inside their companies (see AssigneeListFilter.admin).
        const mine = (await prisma.project.findMany({ where: sharedCompanyWhere(userId), select: { id: true } })).map((p) => p.id);
        // Archived means no access: with no active company of their own, only items of no meeting or project.
        const active = await hasActiveCompany(prisma, userId);
        where.AND = [
          {
            OR: [
              { projectId: null, meetingId: null },
              ...(active
                ? [
                    { meeting: { is: { OR: [{ organizerId: userId }, { createdById: userId }, { attendees: { some: { userId } } }] } } },
                    { projectId: { in: mine } },
                    { projectId: null, meeting: { is: { projectId: { in: mine } } } },
                    { projectId: null, meeting: { is: { projectId: null, OR: [{ companyId: null }, { company: { status: 'ACTIVE' as const, members: { some: { userId } } } }] } } },
                  ]
                : []),
            ],
          },
        ];
      }
      const rows = await prisma.actionItem.findMany({ where, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }] });
      return rows.map(toRecord);
    },

    async update(id, patch: UpdateActionItemData) {
      const row = await prisma.actionItem.update({
        where: { id },
        data: dataOf(patch),
      });
      return toRecord(row);
    },

    async remove(id) {
      await prisma.actionItem.delete({ where: { id } });
    },
  };
}
