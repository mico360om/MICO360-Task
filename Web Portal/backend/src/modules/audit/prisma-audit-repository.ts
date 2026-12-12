import type { PrismaClient, Prisma } from '@prisma/client';
import type { AuditRepository, CreateAuditData } from './audit-repository';
import { currentActedBy } from '../../lib/acted-by';

/** 1.22.3: the tasks among some entity ids — their current number and title (also one in the trash). */
export function createPrismaAuditTaskRefs(prisma: PrismaClient) {
  return (ids: readonly string[]) => prisma.task.findMany({ where: { id: { in: [...ids] } }, select: { id: true, key: true, title: true } });
}

/** The people among some user ids — a deleted account (soft-deleted, its row kept) and a client account too. */
export function createPrismaAuditPeople(prisma: PrismaClient) {
  return (ids: readonly string[]) => prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, firstName: true, lastName: true, username: true } });
}

/** Go-live: the projects among some entity ids (one in the trash too), by name. */
export function createPrismaAuditProjects(prisma: PrismaClient) {
  return (ids: readonly string[]) => prisma.project.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } });
}

/** Go-live: the meetings among some entity ids, by title. */
export function createPrismaAuditMeetings(prisma: PrismaClient) {
  return (ids: readonly string[]) => prisma.meeting.findMany({ where: { id: { in: [...ids] } }, select: { id: true, title: true } });
}

export function createPrismaAuditRepository(prisma: PrismaClient): AuditRepository {
  return {
    async create(data: CreateAuditData) {
      const a = await prisma.auditLog.create({
        data: {
          userId: data.userId ?? undefined,
          action: data.action,
          module: data.module,
          entityId: data.entityId ?? undefined,
          oldValue: (data.oldValue as Prisma.InputJsonValue) ?? undefined,
          newValue: (data.newValue as Prisma.InputJsonValue) ?? undefined,
          ip: data.ip ?? undefined,
          // Sign in as: the server's client sets it too (lib/acted-by); said here for any other client.
          actedById: data.actedById ?? currentActedBy() ?? undefined,
        },
      });
      return { id: a.id, userId: a.userId, action: a.action, module: a.module, entityId: a.entityId, oldValue: a.oldValue, newValue: a.newValue, ip: a.ip, createdAt: a.createdAt, actedById: a.actedById };
    },
    async list(q = {}) {
      // The cursor and the day range both bound createdAt from above: use the tighter one.
      const upper = [q.before, q.to].filter((d): d is Date => d instanceof Date).sort((a, b) => a.getTime() - b.getTime())[0];
      const createdAt = upper || q.from ? { ...(upper ? { lt: upper } : {}), ...(q.from ? { gte: q.from } : {}) } : undefined;
      const rows = await prisma.auditLog.findMany({
        where: {
          ...(q.module ? { module: q.module } : {}),
          ...(q.userId ? { userId: q.userId } : {}),
          ...(q.entityId ? { entityId: q.entityId } : {}),
          ...(createdAt ? { createdAt } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit ?? 100,
      });
      return rows.map((a) => ({ id: a.id, userId: a.userId, action: a.action, module: a.module, entityId: a.entityId, oldValue: a.oldValue, newValue: a.newValue, ip: a.ip, createdAt: a.createdAt, actedById: a.actedById }));
    },
    async modules() {
      // GROUP BY on the indexed column: one row per module, however long the log is.
      const groups = await prisma.auditLog.groupBy({ by: ['module'], orderBy: { module: 'asc' } });
      return groups.map((g) => g.module);
    },
  };
}
