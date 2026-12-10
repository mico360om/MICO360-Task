import type { PrismaClient } from '@prisma/client';
import { CLIENT_ROLE } from '../clients/client-kind';
import { hasActiveCompany, visibleProjectWhere } from '../companies/company-access';
import { NOT_ARCHIVED } from '../tasks/task-archive-where';
import type { CalendarFeedStore } from './calendar-feed-store';

/** 1.28 Calendar feed on Prisma. */
export function createPrismaCalendarFeedStore(prisma: PrismaClient): CalendarFeedStore {
  const isAdmin = async (userId: string) => (await prisma.userRole.count({ where: { userId, role: { name: 'ADMIN' } } })) > 0;
  return {
    async get(userId) {
      return prisma.calendarFeed.findUnique({ where: { userId }, select: { tokenHash: true, tokenEnc: true } });
    },

    async put(userId, tokenHash, tokenEnc) {
      await prisma.calendarFeed.upsert({
        where: { userId },
        create: { userId, tokenHash, tokenEnc },
        update: { tokenHash, tokenEnc, createdAt: new Date(), lastUsedAt: null },
      });
    },

    async remove(userId) {
      await prisma.calendarFeed.deleteMany({ where: { userId } });
    },

    async findByHash(tokenHash) {
      return prisma.calendarFeed.findUnique({ where: { tokenHash }, select: { userId: true, tokenHash: true } });
    },

    async touch(userId, at) {
      await prisma.calendarFeed.updateMany({ where: { userId }, data: { lastUsedAt: at } });
    },

    async owner(userId) {
      const u = await prisma.user.findUnique({
        where: { id: userId },
        select: { firstName: true, lastName: true, username: true, status: true, deletedAt: true, roles: { select: { role: { select: { name: true } } } } },
      });
      if (!u) return null;
      return {
        firstName: u.firstName,
        lastName: u.lastName,
        username: u.username,
        active: u.status === 'ACTIVE' && u.deletedAt === null,
        client: u.roles.some((r) => r.role.name === CLIENT_ROLE),
      };
    },

    async tasks(userId, from, to) {
      // 1.34.1 (review 7 Dec 2026, row 37): My Tasks' scope (projectAccess.ownProjectIds, no company picked):
      // an administrator's every project; anyone else's only those they can still open (owner, manager or
      // team, inside one of their active companies) — being assigned is not a way in.
      const admin = await isAdmin(userId);
      const rows = await prisma.task.findMany({
        where: {
          assignees: { some: { userId } },
          dueDate: { gte: from, lt: to },
          completedAt: null,
          deletedAt: null,
          ...NOT_ARCHIVED,
          project: { is: admin ? { deletedAt: null } : visibleProjectWhere(userId) },
        },
        select: { id: true, key: true, title: true, dueDate: true, project: { select: { name: true } } },
        orderBy: [{ dueDate: 'asc' }, { key: 'asc' }],
        take: 2000,
      });
      return rows.map((t) => ({ id: t.id, key: t.key, title: t.title, dueDate: t.dueDate!, projectName: t.project.name }));
    },

    async meetings(userId, from, to) {
      // 1.34.1 (review 7 Dec 2026, row 37): archived means no access (company-access meetingView) — with no
      // active company of their own, an administrator aside, a person opens no meeting, so the feed lists none.
      if (!(await isAdmin(userId)) && !(await hasActiveCompany(prisma, userId))) return [];
      const rows = await prisma.meeting.findMany({
        where: {
          deletedAt: null,
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          startAt: { gte: from, lt: to },
          OR: [
            { attendees: { some: { userId, response: { not: 'DECLINED' } } } },
            { organizerId: userId, attendees: { none: { userId, response: 'DECLINED' } } },
          ],
        },
        select: { id: true, title: true, startAt: true, endAt: true, location: true, onlineLink: true, onlineMeetingProvider: true, projectId: true },
        orderBy: { startAt: 'asc' },
        take: 2000,
      });
      const projectIds = [...new Set(rows.map((m) => m.projectId).filter((id): id is string => !!id))];
      const projects = projectIds.length ? await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [];
      const nameOf = new Map(projects.map((p) => [p.id, p.name]));
      return rows.map(({ projectId, ...m }) => ({ ...m, projectName: projectId ? nameOf.get(projectId) ?? null : null }));
    },
  };
}
