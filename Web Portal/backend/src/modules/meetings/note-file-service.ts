import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { removeStoredFile, type RemoveStoredFileOptions } from '../../lib/stored-files';
import { ClientIdTakenError, RepeatedCreateError } from '../offline/client-id';
import { checkUpload } from '../files/upload-check';
import type { AttachmentStorage, UploadedFile } from '../tasks/attachment-repository';
import type { NoteFileRecord, NoteFileRepository } from './note-file-repository';

/**
 * Files on meetings (owner, 12 Dec 2026): a meeting note's files (a decision is a note too). The same pattern as a
 * task's files (modules/tasks/attachment-service.ts): checked and shrunk by modules/files/upload-check.ts, stored
 * under the meeting's company as `meeting-files`, a row that can't be saved leaves no bytes behind, a removed
 * file's row goes before its bytes, and the offline app's repeated send answers the first file. Who may add or
 * remove files is the route's call (whoever may edit the note).
 */
export interface NoteFileServiceDeps {
  repo: NoteFileRepository;
  storage: AttachmentStorage;
  /** The note, when it is one of this meeting's notes and not deleted (NotFound otherwise). */
  noteOf: (meetingId: string, noteId: string) => Promise<{ id: string }>;
  maxSizeBytes: number;
  /** Allowed mime types; empty array means "allow any". */
  allowedMimeTypes: string[];
  /** The total bytes of one note's files (the server's per-task limit). */
  maxTotalBytesPerNote?: number;
  /** Makes a picture smaller before it is stored (the same bytes back when it can't). */
  shrinkImage?: (content: Buffer, mimeType: string) => Promise<Buffer>;
  /** The company a meeting's files are kept under (its project's, else its own; null: shared). */
  companyOfMeeting?: (meetingId: string) => Promise<string | null>;
  /** A file was added or removed: the meeting's open pages read its files again (its live event). */
  onChanged?: (meetingId: string) => void;
  logger?: RemoveStoredFileOptions['logger'];
  /** The pause before trying a refused file delete again (ms; tests). */
  fileRetryPauseMs?: number;
}

export function createNoteFileService(deps: NoteFileServiceDeps) {
  const { repo, storage } = deps;
  const dropFile = (storageKey: string, what: string) =>
    removeStoredFile(storage, storageKey, { logger: deps.logger, what, ...(deps.fileRetryPauseMs !== undefined ? { pauseMs: deps.fileRetryPauseMs } : {}) });

  /** Offline app: a repeated send (same uploader + client id) answers the first file; that id on another note is refused. */
  async function repeatOf(noteId: string, uploadedById: string, clientId: string): Promise<void> {
    const first = await repo.findByClientId(uploadedById, clientId);
    if (!first) return;
    if (first.noteId !== noteId) throw new ConflictError('That id was already used for a file on another note.', 'CLIENT_ID_IN_USE');
    throw new RepeatedCreateError(first);
  }

  async function upload(meetingId: string, noteId: string, uploadedById: string, file: UploadedFile, opts: { clientId?: string } = {}): Promise<NoteFileRecord> {
    await deps.noteOf(meetingId, noteId);
    if (opts.clientId) await repeatOf(noteId, uploadedById, opts.clientId);
    const { content, filename } = await checkUpload(file, { maxSizeBytes: deps.maxSizeBytes, allowedMimeTypes: deps.allowedMimeTypes, shrinkImage: deps.shrinkImage });
    if (deps.maxTotalBytesPerNote !== undefined) {
      const used = (await repo.listByMeeting(meetingId)).filter((f) => f.noteId === noteId).reduce((sum, f) => sum + f.sizeBytes, 0);
      if (used + content.length > deps.maxTotalBytesPerNote) throw new ValidationError('This note has reached its file storage limit.');
    }
    const companyId = deps.companyOfMeeting ? await deps.companyOfMeeting(meetingId) : null;
    const { storageKey, sizeBytes } = await storage.save({ ...file, filename, content }, { companyId, userId: uploadedById, type: 'meeting-files' });
    let created: NoteFileRecord;
    try {
      created = await repo.create({ noteId, uploadedById, filename, mimeType: file.mimeType, sizeBytes, storageKey, ...(opts.clientId ? { clientId: opts.clientId } : {}) });
    } catch (err) {
      await dropFile(storageKey, 'a meeting file whose record could not be saved');
      // Two sends of the same offline file at once: the one that lost answers with the first one's file.
      if (err instanceof ClientIdTakenError && opts.clientId) await repeatOf(noteId, uploadedById, opts.clientId);
      throw err;
    }
    deps.onChanged?.(meetingId);
    return created;
  }

  /** Every file on the meeting's notes, newest first. */
  function list(meetingId: string): Promise<NoteFileRecord[]> {
    return repo.listByMeeting(meetingId);
  }

  /** One file of this meeting (NotFound for another meeting's, or a deleted note's). */
  async function get(meetingId: string, id: string): Promise<NoteFileRecord> {
    const rec = await repo.findById(id);
    if (!rec || rec.meetingId !== meetingId) throw new NotFoundError('File not found.');
    return rec;
  }

  /** Remove one of the meeting's files: its row first, then its bytes (tried again, else logged). */
  async function remove(meetingId: string, id: string): Promise<NoteFileRecord> {
    const rec = await get(meetingId, id);
    await repo.delete(id);
    await dropFile(rec.storageKey, 'a removed meeting file');
    deps.onChanged?.(meetingId);
    return rec;
  }

  return { upload, list, get, remove };
}

export type NoteFileService = ReturnType<typeof createNoteFileService>;
