import type { PrismaClient, MeetingNote } from '@prisma/client';
import type { NoteRepository, NoteRecord, CreateNoteData, UpdateNoteData } from './note-repository';
import { ClientIdTakenError, isClientIdConflict } from '../offline/client-id';

type Row = MeetingNote;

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

function toRecord(r: Row): NoteRecord {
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
  };
}

export function createPrismaNoteRepository(prisma: PrismaClient): NoteRepository {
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
        },
      }).catch((err: unknown) => {
        if (isClientIdConflict(err)) throw new ClientIdTakenError();
        throw err;
      });
      return toRecord(row);
    },

    async findByClientId(authorId, clientId) {
      const row = await prisma.meetingNote.findFirst({ where: { authorId, clientId, deletedAt: null } });
      return row ? toRecord(row) : null;
    },

    async updateIfVersion(id, version, patch) {
      const { count } = await prisma.meetingNote.updateMany({ where: { id, version, deletedAt: null }, data: dataOf(patch) });
      if (count !== 1) return null;
      const row = await prisma.meetingNote.findFirst({ where: { id, deletedAt: null } });
      return row ? toRecord(row) : null;
    },

    async findById(id) {
      const row = await prisma.meetingNote.findFirst({ where: { id, deletedAt: null } });
      return row ? toRecord(row) : null;
    },

    async listByMeeting(meetingId) {
      const rows = await prisma.meetingNote.findMany({ where: { meetingId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
      return rows.map(toRecord);
    },

    async update(id, patch: UpdateNoteData) {
      const row = await prisma.meetingNote.update({
        where: { id },
        data: dataOf(patch),
      });
      return toRecord(row);
    },

    async remove(id) {
      await prisma.meetingNote.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
    },

    async findDeleted(id) {
      const row = await prisma.meetingNote.findFirst({ where: { id, deletedAt: { not: null } } });
      return row ? toRecord(row) : null;
    },

    async restore(id) {
      return toRecord(await prisma.meetingNote.update({ where: { id }, data: { deletedAt: null, version: { increment: 1 } } }));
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
