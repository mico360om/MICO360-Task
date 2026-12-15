import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { AuthGuard } from '../auth/auth-guard';
import { noteText } from '../../lib/rich-text';
import type { AiFilesService } from './ai-files-service';

/**
 * AI lane D (16 Dec 2026). Every route is for a signed-in staff member (client accounts never reach them) and only for
 * what that person may see: a task's comment, description and files by canViewTask, a meeting note by the full view of
 * its meeting. Someone who can't see it gets 404, as for the thing itself.
 *
 *   GET  /ai/files/status                     { translate, readFiles } — which buttons show for this person
 *   POST /ai/translate                        { kind: comment|task|note, id, target?, retry? } → done | working
 *   GET  /ai/files/:fileId/facts              what "Read this file" found before (no AI)
 *   POST /ai/files/:fileId/read               { again?, retry? } → done | working
 *   POST /ai/files/:fileId/fill               { fieldIds } → the task's field values (only fields the facts suggest)
 */
type Check = (userId: string, roles: string[], id: string) => Promise<boolean>;

export interface AiFilesRouteDeps {
  service: AiFilesService;
  prisma: PrismaClient;
  guard: AuthGuard;
  canViewTask?: Check;
  /** May change the task's field values (the task-field routes' rule). */
  canEditTask?: Check;
  /** The full view of a meeting (an invitee's view has no live notes). */
  canViewMeetingFully?: Check;
  /** A task's custom fields changed (open pages read it again). */
  onTaskChanged?: (taskId: string) => void;
}

const translateBody = z.object({
  kind: z.enum(['comment', 'task', 'note']),
  id: z.string().min(1).max(191),
  target: z.enum(['en', 'ar']).nullable().optional(),
  retry: z.boolean().optional(),
});
const readBody = z.object({ again: z.boolean().optional(), retry: z.boolean().optional() });
const fillBody = z.object({ fieldIds: z.array(z.string().min(1).max(191)).min(1).max(30) });

const notFound = (what: string) => ({ error: { code: 'NOT_FOUND', message: `${what} not found.` } });

export async function registerAiFilesRoutes(app: FastifyInstance, deps: AiFilesRouteDeps): Promise<void> {
  const { service, prisma, guard } = deps;
  const viewer = (req: FastifyRequest) => ({ userId: req.user!.id, roles: req.user!.roles ?? [] });
  const ask = (check: Check | undefined, req: FastifyRequest, id: string) => (check ? check(req.user!.id, req.user!.roles ?? [], id) : Promise.resolve(true));

  app.get('/ai/files/status', { preHandler: guard.authenticate }, async (req) => ({ data: await service.status(viewer(req)) }));

  /** The words of the thing asked about, when this person may see it; null otherwise. */
  async function sourceText(req: FastifyRequest, kind: 'comment' | 'task' | 'note', id: string): Promise<string | null> {
    if (kind === 'comment') {
      const c = await prisma.comment.findFirst({ where: { id, deletedAt: null, task: { deletedAt: null } }, select: { body: true, taskId: true } });
      return c && (await ask(deps.canViewTask, req, c.taskId)) ? c.body : null;
    }
    if (kind === 'task') {
      const t = await prisma.task.findFirst({ where: { id, deletedAt: null }, select: { description: true } });
      return t && (await ask(deps.canViewTask, req, id)) ? (t.description ?? '') : null;
    }
    const n = await prisma.meetingNote.findFirst({ where: { id, deletedAt: null }, select: { body: true, bodyFormat: true, meetingId: true } });
    return n && (await ask(deps.canViewMeetingFully, req, n.meetingId)) ? noteText({ body: n.body, bodyFormat: n.bodyFormat }) : null;
  }

  app.post('/ai/translate', { preHandler: guard.authenticate }, async (req, reply) => {
    const body = translateBody.parse(req.body ?? {});
    const text = await sourceText(req, body.kind, body.id);
    if (text === null) return reply.status(404).send(notFound(body.kind === 'task' ? 'Task' : body.kind === 'note' ? 'Note' : 'Comment'));
    return { data: await service.translate(viewer(req), text, { target: body.target ?? null, retry: body.retry }) };
  });

  /** The file's task, when this person may see it (404 otherwise). */
  async function visibleFile(req: FastifyRequest, reply: FastifyReply, fileId: string): Promise<{ taskId: string } | null> {
    const f = await prisma.attachment.findFirst({ where: { id: fileId, task: { deletedAt: null } }, select: { taskId: true } });
    if (!f || !(await ask(deps.canViewTask, req, f.taskId))) {
      await reply.status(404).send(notFound('File'));
      return null;
    }
    return f;
  }
  const mayEdit = (req: FastifyRequest, taskId: string) => ask(deps.canEditTask ?? deps.canViewTask, req, taskId);

  app.get('/ai/files/:fileId/facts', { preHandler: guard.authenticate }, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    const f = await visibleFile(req, reply, fileId);
    if (!f) return reply;
    return { data: await service.factsOf(fileId, await mayEdit(req, f.taskId)) };
  });

  app.post('/ai/files/:fileId/read', { preHandler: guard.authenticate }, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    const body = readBody.parse(req.body ?? {});
    const f = await visibleFile(req, reply, fileId);
    if (!f) return reply;
    return { data: await service.readFile(viewer(req), fileId, { again: body.again, retry: body.retry, canEdit: await mayEdit(req, f.taskId) }) };
  });

  app.post('/ai/files/:fileId/fill', { preHandler: guard.authenticate }, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    const body = fillBody.parse(req.body ?? {});
    const f = await visibleFile(req, reply, fileId);
    if (!f) return reply;
    if (!(await mayEdit(req, f.taskId))) return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'You can’t change this task’s fields.' } });
    const out = await service.fill(viewer(req), fileId, [...new Set(body.fieldIds)]);
    deps.onTaskChanged?.(f.taskId);
    return { data: out };
  });
}
