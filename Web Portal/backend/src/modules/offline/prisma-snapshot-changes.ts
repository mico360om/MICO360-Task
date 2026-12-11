import type { PrismaClient } from '@prisma/client';
import type { SnapshotChanges } from './snapshot-routes';

/**
 * The offline snapshot's "what changed since" reads. Both only narrow ids the person's own scoped reads already
 * gave (or their project scope): they never decide who sees what.
 */
export function createPrismaSnapshotChanges(prisma: PrismaClient): SnapshotChanges {
  return {
    async removedTaskIds(projectIds, since) {
      if (projectIds && projectIds.length === 0) return [];
      const rows = await prisma.task.findMany({
        where: {
          ...(projectIds ? { projectId: { in: projectIds } } : {}),
          OR: [{ deletedAt: { gt: since } }, { archivedAt: { gt: since } }],
        },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    },
    async changedMeetingIds(ids, since) {
      if (ids.length === 0) return [];
      const after = { gt: since };
      // Attendance marks and answers carry no time of their own: a full refresh (at least daily) brings them.
      const rows = await prisma.meeting.findMany({
        where: {
          id: { in: ids },
          OR: [
            { updatedAt: after },
            { notes: { some: { OR: [{ updatedAt: after }, { deletedAt: after }] } } },
            { actionItems: { some: { updatedAt: after } } },
            { agendaItems: { some: { createdAt: after } } },
            { attendees: { some: { OR: [{ createdAt: after }, { respondedAt: after }, { invitedAt: after }] } } },
          ],
        },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    },
  };
}
