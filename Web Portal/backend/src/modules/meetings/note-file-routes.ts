import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { ValidationError } from '../../lib/http-errors';
import { signFiles, viewerOfRequest, type FileLinks } from '../files/file-links';
import { clientIdOf, RepeatedCreateError } from '../offline/client-id';
import type { MeetingHistory } from './meeting-history';
import type { NoteFileRecord } from './note-file-repository';
import type { NoteFileService } from './note-file-service';
import type { NoteService } from './note-service';

export interface NoteFileRouteDeps {
  noteFileService: NoteFileService;
  noteService: NoteService;
  guard: AuthGuard;
  /** The meeting's full view (as its notes): who may see its files. */
  canViewMeeting?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
  /** The meeting's History: files added and removed. */
  history?: MeetingHistory;
  /** Each file's `url` signed for the person asking (private file links); absent: the stored address. */
  fileLinks?: FileLinks;
}

/** A file as it goes out: its link signed for the reader, never its storage key. */
type FileOut = Omit<NoteFileRecord, 'storageKey'>;

export const FILES_REFUSED = 'Only the person who wrote this note, the meeting’s organizers, the people invited to it or an administrator can add or remove files.';

/**
 * Files on meetings (owner, 12 Dec 2026):
 *   GET    /meetings/:id/files                 every file on the meeting's notes, newest first (anyone who sees the meeting)
 *   POST   /meetings/:id/notes/:noteId/files   add one file to a note (whoever may edit the note)
 *   DELETE /meetings/:id/files/:fileId          remove one (whoever may edit its note)
 * Whoever may edit a note: its author, or whoever may edit the meeting (organizer, co-organizers, invited employees,
 * the project's manager, an administrator) — as the note's own PATCH. Adding and removing are in the History.
 */
export async function registerNoteFileRoutes(app: FastifyInstance, deps: NoteFileRouteDeps): Promise<void> {
  const { noteFileService, noteService, guard } = deps;
  const notFound = { error: { code: 'NOT_FOUND', message: 'Meeting not found.' } };
  const forbidden = { error: { code: 'FORBIDDEN', message: 'You do not have access to this meeting.' } };
  const refused = { error: { code: 'FORBIDDEN', message: FILES_REFUSED } };
  const canView = (req: FastifyRequest, id: string): Promise<boolean> =>
    deps.canViewMeeting ? deps.canViewMeeting(req.user!.id, req.user!.roles ?? [], id) : Promise.resolve(true);
  /** The note, when the person may change its files (null: they may not). */
  const editableNote = async (req: FastifyRequest, meetingId: string, noteId: string) => {
    const note = await noteService.getNote(meetingId, noteId);
    if (note.authorId === req.user!.id) return note;
    return (await noteService.canEditMeeting(req.user!.id, req.user!.roles ?? [], meetingId)) ? note : null;
  };
  const out = (req: FastifyRequest, files: NoteFileRecord[]): FileOut[] =>
    signFiles(deps.fileLinks, files, viewerOfRequest(req)).map(({ storageKey: _key, ...rest }) => rest);
  const keep = (req: FastifyRequest, meetingId: string, action: string, values: { oldValue?: unknown; newValue?: unknown }) =>
    deps.history ? deps.history.record({ meetingId, actorId: req.user!.id, action, ...values }) : Promise.resolve();

  app.get('/meetings/:id/files', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(404).send(notFound);
    return { data: out(req, await noteFileService.list(id)) };
  });

  app.post('/meetings/:id/notes/:noteId/files', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, noteId } = req.params as { id: string; noteId: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    const note = await editableNote(req, id, noteId);
    if (!note) return reply.status(403).send(refused);
    const file = await req.file();
    if (!file) throw new ValidationError('No file uploaded.');
    const content = await file.toBuffer();
    const clientId = clientIdOf(req);
    let rec: NoteFileRecord;
    try {
      rec = await noteFileService.upload(id, noteId, req.user!.id, { filename: file.filename, mimeType: file.mimetype, content }, clientId ? { clientId } : {});
    } catch (err) {
      // Offline app: the same file sent again (same X-Client-Id, same person, same note) answers the first one, 200.
      if (err instanceof RepeatedCreateError) return reply.status(200).send({ data: out(req, [err.existing as NoteFileRecord])[0] });
      throw err;
    }
    await keep(req, id, 'file.added', { newValue: { filename: rec.filename, noteId, noteType: note.type } });
    return reply.status(201).send({ data: out(req, [rec])[0] });
  });

  app.delete('/meetings/:id/files/:fileId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, fileId } = req.params as { id: string; fileId: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    const rec = await noteFileService.get(id, fileId);
    const note = await editableNote(req, id, rec.noteId);
    if (!note) return reply.status(403).send(refused);
    await noteFileService.remove(id, fileId);
    await keep(req, id, 'file.removed', { oldValue: { filename: rec.filename, noteId: rec.noteId, noteType: note.type } });
    return reply.status(204).send();
  });
}
