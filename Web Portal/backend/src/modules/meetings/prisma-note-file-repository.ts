import type { PrismaClient, MeetingNoteAttachment } from '@prisma/client';
import { ClientIdTakenError, isClientIdConflict } from '../offline/client-id';
import { uploadUrlOf } from '../files/upload-paths';
import type { NoteFileRecord, NoteFileRepository } from './note-file-repository';

type Row = MeetingNoteAttachment & { note: { meetingId: string } };

const withNote = { note: { select: { meetingId: true } } } as const;

function toRecord(r: Row): NoteFileRecord {
  return {
    id: r.id,
    noteId: r.noteId,
    meetingId: r.note.meetingId,
    uploadedById: r.uploadedById,
    filename: r.fileName,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    storageKey: r.storageKey,
    url: uploadUrlOf(r.storageKey),
    createdAt: r.createdAt,
  };
}

/** Files on meetings: the meeting_note_attachments rows. A deleted note's files are left out (they come back with it). */
export function createPrismaNoteFileRepository(prisma: PrismaClient): NoteFileRepository {
  return {
    async create(data) {
      try {
        const { filename, ...rest } = data;
        return toRecord(await prisma.meetingNoteAttachment.create({ data: { ...rest, fileName: filename }, include: withNote }));
      } catch (err) {
        // Offline app: another send of the same file (same uploader + client id) saved first.
        if (isClientIdConflict(err)) throw new ClientIdTakenError();
        throw err;
      }
    },
    async findById(id) {
      const r = await prisma.meetingNoteAttachment.findFirst({ where: { id, note: { deletedAt: null } }, include: withNote });
      return r ? toRecord(r) : null;
    },
    async listByMeeting(meetingId) {
      const rows = await prisma.meetingNoteAttachment.findMany({
        where: { note: { meetingId, deletedAt: null } },
        include: withNote,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return rows.map(toRecord);
    },
    async findByClientId(uploadedById, clientId) {
      const r = await prisma.meetingNoteAttachment.findFirst({ where: { uploadedById, clientId }, include: withNote });
      return r ? toRecord(r) : null;
    },
    async delete(id) {
      await prisma.meetingNoteAttachment.delete({ where: { id } });
    },
  };
}
