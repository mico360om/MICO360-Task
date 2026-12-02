import type { PrismaClient, MeetingAttendee } from '@prisma/client';
import type {
  AttendeeRepository,
  AttendeeRecord,
  CreateAttendeeData,
  UpdateAttendeeData,
} from './attendee-repository';

type Row = MeetingAttendee;

/** A stored attendee row as the meetings module reads it (also used by the reminders' source). */
export function attendeeRecordOf(r: Row): AttendeeRecord {
  return toRecord(r);
}

function toRecord(r: Row): AttendeeRecord {
  return {
    id: r.id,
    meetingId: r.meetingId,
    userId: r.userId,
    externalName: r.externalName,
    externalEmail: r.externalEmail,
    role: r.role,
    attendance: r.attendance,
    response: r.response,
    respondedAt: r.respondedAt,
    invitedAt: r.invitedAt,
    department: r.department,
    isOrganizer: r.isOrganizer,
    createdAt: r.createdAt,
  };
}

export function createPrismaAttendeeRepository(prisma: PrismaClient): AttendeeRepository {
  return {
    async add(data: CreateAttendeeData) {
      const row = await prisma.meetingAttendee.create({
        data: {
          meetingId: data.meetingId,
          userId: data.userId ?? null,
          externalName: data.externalName ?? null,
          externalEmail: data.externalEmail ?? null,
          role: data.role ?? 'REQUIRED',
          attendance: data.attendance ?? 'INVITED',
          department: data.department ?? null,
          isOrganizer: data.isOrganizer ?? false,
        },
      });
      return toRecord(row);
    },

    async findById(id) {
      const row = await prisma.meetingAttendee.findUnique({ where: { id } });
      return row ? toRecord(row) : null;
    },

    async listByMeeting(meetingId) {
      const rows = await prisma.meetingAttendee.findMany({ where: { meetingId }, orderBy: { createdAt: 'asc' } });
      return rows.map(toRecord);
    },

    async distinctUserIdsForMeetings(meetingIds) {
      if (meetingIds.length === 0) return [];
      const rows = await prisma.meetingAttendee.findMany({
        where: { meetingId: { in: meetingIds }, userId: { not: null } },
        select: { userId: true },
        distinct: ['userId'],
      });
      return rows.map((r) => r.userId).filter((u): u is string => !!u);
    },

    async update(id, patch: UpdateAttendeeData) {
      const row = await prisma.meetingAttendee.update({
        where: { id },
        data: {
          ...(patch.role !== undefined ? { role: patch.role } : {}),
          ...(patch.attendance !== undefined ? { attendance: patch.attendance } : {}),
          ...(patch.department !== undefined ? { department: patch.department } : {}),
          ...(patch.isOrganizer !== undefined ? { isOrganizer: patch.isOrganizer } : {}),
          ...(patch.response !== undefined ? { response: patch.response } : {}),
          ...(patch.respondedAt !== undefined ? { respondedAt: patch.respondedAt } : {}),
          ...(patch.externalEmail !== undefined ? { externalEmail: patch.externalEmail } : {}),
        },
      });
      return toRecord(row);
    },

    async markInvited(ids, at) {
      if (ids.length === 0) return;
      await prisma.meetingAttendee.updateMany({ where: { id: { in: ids } }, data: { invitedAt: at } });
    },

    async remove(id) {
      await prisma.meetingAttendee.delete({ where: { id } });
    },
  };
}
