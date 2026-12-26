import type { PrismaClient, MeetingNote, MeetingNoteDecider } from '@prisma/client';
import type { NoteRepository, NoteRecord, NoteDecider, NoteDeciderData, CreateNoteData, UpdateNoteData } from './note-repository';
import type { MeetingDeciders } from './note-service';
import { personName } from '../../lib/person-summary';
import { ClientIdTakenError, isClientIdConflict } from '../offline/client-id';

type Row = MeetingNote & { deciders: MeetingNoteDecider[] };

export const DECIDERS = { orderBy: [{ position: 'asc' as const }, { id: 'asc' as const }] };
const WITH_DECIDERS = { deciders: DECIDERS };

/** Decider rows with their names: portal users as they are called now, guests as they were on the meeting. */
export async function namedDeciders(prisma: Pick<PrismaClient, 'user'>, rows: readonly Pick<MeetingNoteDecider, 'userId' | 'attendeeId' | 'guestName'>[]): Promise<(row: Pick<MeetingNoteDecider, 'userId' | 'attendeeId' | 'guestName'>) => NoteDecider> {
  const ids = [...new Set(rows.map((r) => r.userId).filter((id): id is string => !!id))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, firstName: true, lastName: true } }) : [];
  const names = new Map(users.map((u) => [u.id, personName(u)]));
  return (r) => ({ userId: r.userId, attendeeId: r.userId ? null : r.attendeeId, name: (r.userId ? names.get(r.userId) : r.guestName) ?? '' });
}

/** "Decided by" may name the meeting's organizer, creator and attendees (guests by their row). */
export function createPrismaMeetingDeciders(prisma: PrismaClient): (meetingId: string) => Promise<MeetingDeciders> {
  return async (meetingId) => {
    const m = await prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { organizerId: true, createdById: true, attendees: { select: { id: true, userId: true, externalName: true, externalEmail: true } } },
    });
    return {
      userIds: new Set(m ? [m.organizerId, m.createdById, ...m.attendees.flatMap((a) => (a.userId ? [a.userId] : []))] : []),
      attendees: new Map((m?.attendees ?? []).map((a) => [a.id, { userId: a.userId, name: a.externalName, email: a.externalEmail }])),
    };
  };
}

const deciderRow = (d: NoteDeciderData, position: number) => ({ userId: d.userId, attendeeId: d.attendeeId, guestName: d.guestName, guestEmail: d.guestEmail, position });

/** The columns an update sets (shared by the plain and the version-checked write). */
function dataOf(patch: UpdateNoteData) {
  return {
    ...(patch.type !== undefined ? { type: patch.type } : {}),
    ...(patch.body !== undefined ? { body: patch.body } : {}),
    ...(patch.bodyFormat !== undefined ? { bodyFormat: patch.bodyFormat } : {}),
    ...(patch.highlighted !== undefined ? { highlighted: patch.highlighted } : {}),
    ...(patch.agendaItemId !== undefined ? { agendaItemId: patch.agendaItemId } : {}),
    ...(patch.taskId !== undefined ? { taskId: patch.taskId } : {}),
    ...(patch.actionItemId !== undefined ? { actionItemId: patch.actionItemId } : {}),
    ...(patch.editedAt !== undefined ? { editedAt: patch.editedAt } : {}),
    ...(patch.editedById !== undefined ? { editedById: patch.editedById } : {}),
    // Offline app: every update counts, online ones too.
    version: { increment: 1 },
  };
}

function toRecord(r: Row, named: (d: MeetingNoteDecider) => NoteDecider): NoteRecord {
  return {
    id: r.id,
    meetingId: r.meetingId,
    agendaItemId: r.agendaItemId,
    authorId: r.authorId,
    type: r.type,
    body: r.body,
    bodyFormat: r.bodyFormat,
    highlighted: r.highlighted,
    taskId: r.taskId,
    actionItemId: r.actionItemId,
    decisionId: r.decisionId,
    createdAt: r.createdAt,
    editedAt: r.editedAt,
    editedById: r.editedById,
    version: r.version,
    updatedAt: r.updatedAt,
    clientId: r.clientId,
    decidedBy: r.deciders.map(named),
  };
}

export function createPrismaNoteRepository(prisma: PrismaClient): NoteRepository {
  const records = async (rows: Row[]): Promise<NoteRecord[]> => {
    const named = await namedDeciders(prisma, rows.flatMap((r) => r.deciders));
    return rows.map((r) => toRecord(r, named));
  };
  const record = async (row: Row): Promise<NoteRecord> => (await records([row]))[0]!;
  return {
    async add(data: CreateNoteData) {
      const row = await prisma.meetingNote.create({
        data: {
          ...(data.clientId ? { clientId: data.clientId } : {}),
          meetingId: data.meetingId,
          agendaItemId: data.agendaItemId ?? null,
          authorId: data.authorId,
          type: data.type,
          body: data.body,
          bodyFormat: data.bodyFormat ?? 'PLAIN',
          highlighted: data.highlighted ?? false,
          ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          ...(data.decidedBy?.length ? { deciders: { create: data.decidedBy.map(deciderRow) } } : {}),
        },
        include: WITH_DECIDERS,
      }).catch((err: unknown) => {
        if (isClientIdConflict(err)) throw new ClientIdTakenError();
        throw err;
      });
      return record(row);
    },

    async findByClientId(authorId, clientId) {
      const row = await prisma.meetingNote.findFirst({ where: { authorId, clientId, deletedAt: null }, include: WITH_DECIDERS });
      return row ? record(row) : null;
    },

    async updateIfVersion(id, version, patch) {
      const where = { id, version, deletedAt: null };
      const deciders = patch.decidedBy;
      // The deciders go with the version check in one go: the losing save of two leaves them alone.
      const count = deciders
        ? await prisma.$transaction(async (tx) => {
            const done = (await tx.meetingNote.updateMany({ where, data: dataOf(patch) })).count;
            if (done !== 1) return 0;
            await tx.meetingNoteDecider.deleteMany({ where: { noteId: id } });
            if (deciders.length) await tx.meetingNoteDecider.createMany({ data: deciders.map((d, i) => ({ noteId: id, ...deciderRow(d, i) })) });
            return done;
          })
        : (await prisma.meetingNote.updateMany({ where, data: dataOf(patch) })).count;
      if (count !== 1) return null;
      const row = await prisma.meetingNote.findFirst({ where: { id, deletedAt: null }, include: WITH_DECIDERS });
      return row ? record(row) : null;
    },

    async findById(id) {
      const row = await prisma.meetingNote.findFirst({ where: { id, deletedAt: null }, include: WITH_DECIDERS });
      return row ? record(row) : null;
    },

    async listByMeeting(meetingId) {
      const rows = await prisma.meetingNote.findMany({ where: { meetingId, deletedAt: null }, orderBy: { createdAt: 'asc' }, include: WITH_DECIDERS });
      return records(rows);
    },

    async update(id, patch: UpdateNoteData) {
      const row = await prisma.meetingNote.update({
        where: { id },
        data: { ...dataOf(patch), ...(patch.decidedBy ? { deciders: { deleteMany: {}, create: patch.decidedBy.map(deciderRow) } } : {}) },
        include: WITH_DECIDERS,
      });
      return record(row);
    },

    async remove(id) {
      await prisma.meetingNote.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
    },

    async findDeleted(id) {
      const row = await prisma.meetingNote.findFirst({ where: { id, deletedAt: { not: null } }, include: WITH_DECIDERS });
      return row ? record(row) : null;
    },

    async restore(id) {
      return record(await prisma.meetingNote.update({ where: { id }, data: { deletedAt: null, version: { increment: 1 } }, include: WITH_DECIDERS }));
    },

    async decidersOf(id) {
      return prisma.meetingNoteDecider.findMany({ where: { noteId: id }, ...DECIDERS, select: { userId: true, attendeeId: true, guestName: true, guestEmail: true } });
    },

    async claimTask(id, marker, replacing) {
      // One conditional write: a free note, or (#19) exactly the timed-out claim being taken over.
      const { count } = await prisma.meetingNote.updateMany({ where: { id, taskId: replacing ?? null, deletedAt: null }, data: { taskId: marker } });
      return count === 1;
    },

    async releaseTaskClaim(id, marker) {
      await prisma.meetingNote.updateMany({ where: { id, taskId: marker }, data: { taskId: null } });
    },

    async linkClaimedTask(id, marker, taskId, actionItemId) {
      const { count } = await prisma.meetingNote.updateMany({ where: { id, taskId: marker }, data: { taskId, ...(actionItemId ? { actionItemId } : {}), version: { increment: 1 } } });
      return count === 1;
    },
  };
}
