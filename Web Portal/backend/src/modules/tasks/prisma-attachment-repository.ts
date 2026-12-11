import type { PrismaClient, Attachment } from '@prisma/client';
import type { AttachmentRecord, AttachmentRepository } from './attachment-repository';
import { ClientIdTakenError, isClientIdConflict } from '../offline/client-id';

function toRecord(a: Attachment): AttachmentRecord {
  return {
    id: a.id,
    taskId: a.taskId,
    uploadedById: a.uploadedById,
    filename: a.filename,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    storageKey: a.storageKey,
    url: a.url,
    createdAt: a.createdAt,
    fromClient: a.fromClient,
    clientVisible: a.clientVisible,
  };
}

export function createPrismaAttachmentRepository(prisma: PrismaClient): AttachmentRepository {
  return {
    async create(data) {
      try {
        return toRecord(await prisma.attachment.create({ data }));
      } catch (err) {
        // Offline app: another send of the same file (same uploader + client id) saved first.
        if (isClientIdConflict(err)) throw new ClientIdTakenError();
        throw err;
      }
    },
    async findByClientId(uploadedById, clientId) {
      const a = await prisma.attachment.findFirst({ where: { uploadedById, clientId } });
      return a ? toRecord(a) : null;
    },
    async list(taskId) {
      const rows = await prisma.attachment.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } });
      return rows.map(toRecord);
    },
    async listMany(taskIds) {
      if (!taskIds.length) return [];
      const rows = await prisma.attachment.findMany({ where: { taskId: { in: taskIds } }, orderBy: { createdAt: 'asc' } });
      return rows.map(toRecord);
    },
    async findById(id) {
      const a = await prisma.attachment.findUnique({ where: { id } });
      return a ? toRecord(a) : null;
    },
    async delete(id) {
      await prisma.attachment.delete({ where: { id } });
    },
    async setClientVisible(id, visible) {
      return toRecord(await prisma.attachment.update({ where: { id }, data: { clientVisible: visible } }));
    },
  };
}
