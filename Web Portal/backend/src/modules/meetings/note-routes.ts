import type { MeetingHistory } from './meeting-history';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { NoteService } from './note-service';
import type { NoteTaskService } from './note-task-service';
import type { AuthGuard } from '../auth/auth-guard';
import { offlineStampOf } from '../offline/offline-context';
import { clientIdOf, RepeatedCreateError } from '../offline/client-id';
import { EditConflictError, nameClashes } from '../offline/clash';

const typeEnum = z.enum(['DISCUSSION', 'DECISION', 'ACTION', 'ISSUE', 'QUESTION', 'INFORMATION']);
const priorityEnum = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);

const createTaskFromNoteSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
  columnId: z.string().min(1).nullable().optional(),
  priority: priorityEnum.optional(),
  dueDate: z.string().nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
});

const formatEnum = z.enum(['PLAIN', 'RICH']);

/** 27 Dec 2026 "Decided by": people on the meeting, as the notes list gives them (the name beside each is only for show). */
const decidersSchema = z
  .array(z.object({ userId: z.string().min(1).max(64).nullish(), attendeeId: z.string().min(1).max(64).nullish(), name: z.string().max(400).nullish() }).refine((d) => !!(d.userId || d.attendeeId)))
  .max(50);

const addSchema = z.object({
  decidedBy: decidersSchema.optional(),
  body: z.string().min(1),
  format: formatEnum.optional(),
  type: typeEnum.optional(),
  agendaItemId: z.string().min(1).nullable().optional(),
  highlighted: z.boolean().optional(),
});

const patchSchema = z.object({
  decidedBy: decidersSchema.optional(),
  body: z.string().min(1).optional(),
  format: formatEnum.optional(),
  type: typeEnum.optional(),
  agendaItemId: z.string().min(1).nullable().optional(),
  highlighted: z.boolean().optional(),
  /** Offline app: the note's version the person saw; and each changed field as they saw it. Changed since → 409 EDIT_CONFLICT. */
  baseVersion: z.number().int().min(0).optional(),
  base: z.record(z.string(), z.unknown()).optional(),
});

export interface NoteRouteDeps {
  /** Offline app: people's names by id (a clash names who changed the field). */
  namesOf?: (userIds: string[]) => Promise<Map<string, string>>;
  /** Offline app: the secret that checks a phone's sync token (JWT access secret); absent = every request counts at arrival time. */
  offlineSecret?: string;
  /** 1.26: the meeting's History (someone else’s note changed or removed). */
  history?: MeetingHistory;
  noteService: NoteService;
  guard: AuthGuard;
  /** Object-level view/edit authorization on the parent meeting. */
  canViewMeeting?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
  /** When present, enables ⭐ Create Task from Note. */
  noteTaskService?: NoteTaskService;
  /**
   * Project ids the caller may see (null = admin/any): where they may create a task, and (1.22.3
   * review) whose tasks' numbers their notes list may name.
   */
  accessibleProjectIds?: (userId: string, roles: string[]) => Promise<string[] | null>;
  /**
   * 1.22.3: the current numbers of tasks by id (a task that is gone is left out); with `projectIds`, only
   * of the tasks in those projects (null: every project).
   */
  resolveTaskKeys?: (taskIds: string[], projectIds?: readonly string[] | null) => Promise<Record<string, string>>;
}

export async function registerNoteRoutes(app: FastifyInstance, deps: NoteRouteDeps): Promise<void> {
  const { noteService, guard } = deps;
  const forbidden = { error: { code: 'FORBIDDEN', message: 'You do not have access to this meeting.' } };
  const notFound = { error: { code: 'NOT_FOUND', message: 'Meeting not found.' } };
  const notAuthor = { error: { code: 'FORBIDDEN', message: 'Only the person who wrote this note, the meeting’s organizers, the people invited to it or an administrator can change it.' } };
  const canView = (req: FastifyRequest, id: string): Promise<boolean> =>
    deps.canViewMeeting ? deps.canViewMeeting(req.user!.id, req.user!.roles ?? [], id) : Promise.resolve(true);
  const canModerate = (req: FastifyRequest, id: string): Promise<boolean> => noteService.canEditMeeting(req.user!.id, req.user!.roles ?? [], id);
  const keep = (req: FastifyRequest, meetingId: string, action: string, values: { oldValue?: unknown; newValue?: unknown } = {}) =>
    deps.history ? deps.history.record({ meetingId, actorId: req.user!.id, action, ...values }) : Promise.resolve();
  const canUseProject = async (req: FastifyRequest, projectId: string): Promise<boolean> => {
    if (!deps.accessibleProjectIds) return true;
    const allowed = await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? []);
    return !allowed || allowed.includes(projectId);
  };

  app.get('/meetings/:id/notes', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(404).send(notFound);
    // 1.22.3: each note's task by its number (`taskKey`, additive; null without a task or when it is gone).
    // 1.22.3 review: and null for a task the reader may not open (moved to a project they aren't on) —
    // the page then says "Task", as before.
    const notes = await noteService.listNotes(id);
    const ids = [...new Set(notes.map((n) => n.taskId).filter((t): t is string => Boolean(t)))];
    const resolve = deps.resolveTaskKeys;
    const keys = ids.length && resolve ? await resolve(ids, deps.accessibleProjectIds ? await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? []) : null) : {};
    return { data: notes.map((n) => ({ ...n, taskKey: (n.taskId && keys[n.taskId]) || null })) };
  });

  app.post('/meetings/:id/notes', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const clientId = clientIdOf(req);
    if (!(await canView(req, id))) {
      // A repeat of a create whose meeting the person can no longer open answers as the meeting's notes do.
      if (clientId && (await noteService.findByClientId(req.user!.id, clientId))) return reply.status(404).send(notFound);
      return reply.status(403).send(forbidden);
    }
    const offline = offlineStampOf(req, deps.offlineSecret);
    try {
      const note = await noteService.addNote(id, req.user!.id, { ...addSchema.parse(req.body), ...(offline ? { createdAt: offline.madeAt } : {}), ...(clientId ? { clientId } : {}) });
      return reply.status(201).send({ data: note });
    } catch (err) {
      // Offline app: the same note sent again (same X-Client-Id, same person, same meeting) answers the first one, 200.
      if (err instanceof RepeatedCreateError) return reply.status(200).send({ data: err.existing });
      throw err;
    }
  });

  app.patch('/meetings/:id/notes/:noteId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, noteId } = req.params as { id: string; noteId: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    const { base, baseVersion, ...patch } = patchSchema.parse(req.body);
    const note = await noteService.getNote(id, noteId);
    // The author changes their note; so may whoever moderates the meeting (its organizer, an
    // administrator — 1.22.1, owner 4 Nov), and the note then says who edited it.
    if (note.authorId !== req.user!.id && !(await canModerate(req, id))) return reply.status(403).send(notAuthor);
    const check = { ...(base ? { base } : {}), ...(baseVersion !== undefined ? { baseVersion } : {}) };
    const saved = await noteService.updateNote(id, noteId, patch, req.user!.id, check).catch(async (err: unknown) => {
      if (err instanceof EditConflictError) {
        await nameClashes(err.clashes, deps.namesOf);
        // The fields that did go through are still a change to someone else's note.
        if (err.applied.length && note.authorId !== req.user!.id) await keep(req, id, 'note.changed', { oldValue: { authorId: note.authorId, type: note.type } });
      }
      throw err;
    });
    // 1.26: someone else's note changed (the author's own edits are the note's own business).
    if (note.authorId !== req.user!.id) await keep(req, id, 'note.changed', { oldValue: { authorId: note.authorId, type: note.type } });
    return { data: saved };
  });

  app.delete('/meetings/:id/notes/:noteId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, noteId } = req.params as { id: string; noteId: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    const note = await noteService.getNote(id, noteId);
    if (note.authorId !== req.user!.id && !(await canModerate(req, id))) return reply.status(403).send(notAuthor);
    await noteService.removeNote(id, noteId);
    if (note.authorId !== req.user!.id) await keep(req, id, 'note.removed', { oldValue: { authorId: note.authorId, type: note.type } });
    return reply.status(204).send();
  });

  // Undo a delete (MTG-07): same rule as deleting — the author, or someone who moderates the meeting.
  app.post('/meetings/:id/notes/:noteId/restore', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, noteId } = req.params as { id: string; noteId: string };
    if (!(await canView(req, id))) return reply.status(403).send(forbidden);
    const note = await noteService.getDeletedNote(id, noteId);
    if (note.authorId !== req.user!.id && !(await canModerate(req, id))) return reply.status(403).send(notAuthor);
    return { data: await noteService.restoreNote(id, noteId) };
  });

  // ⭐ Create Task from Note — promote a note into a board task and back-link it.
  if (deps.noteTaskService) {
    const noteTaskService = deps.noteTaskService;
    app.post('/meetings/:id/notes/:noteId/task', { preHandler: guard.authenticate }, async (req, reply) => {
      const { id, noteId } = req.params as { id: string; noteId: string };
      if (!(await canView(req, id))) return reply.status(403).send(forbidden);
      const body = createTaskFromNoteSchema.parse(req.body);
      // A chosen target project must be one the caller can access (fail fast before any lookups).
      if (body.projectId && !(await canUseProject(req, body.projectId))) {
        return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'You do not have access to that project.' } });
      }
      // The service re-checks whichever project it resolves to — including the meeting's own.
      const result = await noteTaskService.createTaskFromNote(id, noteId, req.user!.id, body, {
        canUseProject: (projectId) => canUseProject(req, projectId),
      });
      return reply.status(201).send({ data: result });
    });
  }
}
