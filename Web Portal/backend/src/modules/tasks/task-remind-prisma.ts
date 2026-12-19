import type { PrismaClient } from '@prisma/client';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { isProjectArchived } from '../companies/company-rules';
import { REMINDER_SENT } from './task-remind';
import type { RemindPerson, RemindTaskFacts } from './task-remind-service';

/**
 * Send reminder (20 Dec 2026): what the service reads from the database — the task with its people (assignees in the
 * order they were added, watchers) and whether it may be changed, the people with their email and mobile number, and a
 * sender's REMINDER_SENT lines of the last seconds (the double-click check across servers).
 */
export function createPrismaRemindFacts(prisma: PrismaClient) {
  return {
    async task(taskId: string): Promise<RemindTaskFacts | null> {
      const t = await prisma.task.findUnique({
        where: { id: taskId },
        select: {
          id: true,
          key: true,
          title: true,
          projectId: true,
          dueDate: true,
          createdById: true,
          deletedAt: true,
          mergedIntoId: true,
          archivedAt: true,
          project: { select: { name: true, status: true, deletedAt: true, companies: { select: { company: { select: { status: true } } } } } },
          assignees: { select: { userId: true }, orderBy: [{ assignedAt: 'asc' }, { userId: 'asc' }] },
          watchers: { select: { userId: true } },
        },
      });
      if (!t) return null;
      const companies = t.project?.companies.map((c) => c.company) ?? [];
      return {
        id: t.id,
        key: t.key,
        title: t.title,
        projectId: t.projectId,
        projectName: t.project?.name ?? null,
        dueDate: t.dueDate,
        createdById: t.createdById,
        assigneeIds: t.assignees.map((a) => a.userId),
        watcherIds: t.watchers.map((w) => w.userId),
        deleted: !!t.deletedAt,
        merged: !!t.mergedIntoId,
        archived: !!t.archivedAt,
        projectArchived: !t.project || !!t.project.deletedAt || isProjectArchived({ status: t.project.status, companies }),
      };
    },

    async people(ids: string[]): Promise<Map<string, RemindPerson>> {
      const out = new Map<string, RemindPerson>();
      if (ids.length === 0) return out;
      const [rows, staff] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true, smsPhone: true, status: true, deletedAt: true, avatarUrl: true } }),
        prisma.user.findMany({ where: { id: { in: ids }, ...STAFF_ONLY_WHERE }, select: { id: true } }),
      ]);
      const isStaff = new Set(staff.map((u) => u.id));
      for (const u of rows) {
        const email = u.email && !u.email.toLowerCase().endsWith('.invalid') ? u.email : null; // a removed person's stand-in address
        out.set(u.id, {
          id: u.id,
          name: `${u.firstName} ${u.lastName}`.trim() || 'Someone',
          email,
          phone: u.smsPhone ?? null,
          active: !u.deletedAt && u.status === 'ACTIVE' && isStaff.has(u.id),
          avatarUrl: u.avatarUrl,
        });
      }
      return out;
    },

    async recentlySent(taskId: string, senderId: string, since: Date): Promise<{ meta: unknown }[]> {
      return prisma.activity.findMany({ where: { taskId, userId: senderId, action: REMINDER_SENT, createdAt: { gte: since } }, select: { meta: true } });
    },
  };
}
