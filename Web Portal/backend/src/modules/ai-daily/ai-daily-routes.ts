import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import { ValidationError } from '../../lib/http-errors';
import { MAX_INBOX_TASKS, type AiDailyService, type DailyViewer } from './ai-daily-service';

/** Photos the picture reader takes. */
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;

const id = z.string().trim().min(1).max(64);
const proposeBody = z.object({ text: z.string().max(8000).optional(), projectId: id.nullable().optional() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createBody = z.object({
  source: z.enum(['text', 'photo']),
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        description: z.string().max(4000).nullable().optional(),
        projectId: id,
        assigneeIds: z.array(id).max(20),
        dueDate: day.nullable().optional(),
        priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).nullable().optional(),
        fields: z.record(z.string().max(64), z.string().max(5000)).optional(),
      }),
    )
    .min(1)
    .max(MAX_INBOX_TASKS),
});
const replyBody = z.object({ commentId: id });
const briefQuery = z.object({ refresh: z.enum(['1', 'true']).optional() });

export interface AiDailyRouteDeps {
  service: AiDailyService;
  guard: AuthGuard;
  pickOf?: PickOf;
}

/**
 * AI for the working day (staff only — a client account's session is refused by the guard's route table):
 *   GET  /ai/daily/status              which helpers are on for me
 *   GET  /ai/brief                     my day: the facts now, and the AI sentence when written (?refresh=1)
 *   GET  /ai/brief/sentence            just the sentence's state (asked again while it is being written)
 *   POST /ai/inbox/propose             JSON { text, projectId? } or multipart (photo, text, projectId)
 *   POST /ai/inbox/create              the ticked rows → tasks
 *   POST /tasks/:id/ai/catch-up        where are we and what's next
 *   POST /tasks/:id/ai/reply           a suggested reply to one of its comments (never sent)
 */
export async function registerAiDailyRoutes(app: FastifyInstance, deps: AiDailyRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const viewerOf = async (req: FastifyRequest): Promise<DailyViewer> => ({ userId: req.user!.id, roles: req.user!.roles ?? [], pick: await (deps.pickOf ?? NO_PICK)(req) });
  /** The page closed (or the person pressed Stop): the AI call is given up. */
  const abortOnClose = (req: FastifyRequest) => {
    const c = new AbortController();
    req.raw.on('close', () => {
      if (!req.raw.complete || req.raw.destroyed) c.abort();
    });
    return c.signal;
  };

  app.get('/ai/daily/status', { preHandler: guard.authenticate }, async () => ({ data: await service.status() }));

  app.get('/ai/brief', { preHandler: guard.authenticate }, async (req) => {
    const { refresh } = briefQuery.parse(req.query ?? {});
    return { data: await service.brief(await viewerOf(req), { refresh: !!refresh }) };
  });

  app.get('/ai/brief/sentence', { preHandler: guard.authenticate }, async (req) => ({ data: await service.briefSentence(await viewerOf(req)) }));

  app.post('/ai/inbox/propose', { preHandler: guard.authenticate }, async (req) => {
    const viewer = await viewerOf(req);
    if (req.isMultipart()) {
      let photo: { data: Buffer; mimeType: string; filename: string } | null = null;
      const fields: Record<string, string> = {};
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (!PHOTO_TYPES.has(part.mimetype)) throw new ValidationError('Add a photo (JPEG, PNG, WebP or HEIC) or a PDF.');
          const data = await part.toBuffer();
          if (data.length > PHOTO_MAX_BYTES) throw new ValidationError('That photo is too large (10 MB at most).');
          photo = { data, mimeType: part.mimetype, filename: part.filename || 'photo' };
        } else if (typeof part.value === 'string') {
          fields[part.fieldname] = part.value;
        }
      }
      const body = proposeBody.parse({ text: fields.text || undefined, projectId: fields.projectId || null });
      return { data: await service.proposeInbox(viewer, { text: body.text, photo, projectId: body.projectId ?? null }, abortOnClose(req)) };
    }
    const body = proposeBody.parse(req.body ?? {});
    return { data: await service.proposeInbox(viewer, { text: body.text, projectId: body.projectId ?? null }, abortOnClose(req)) };
  });

  app.post('/ai/inbox/create', { preHandler: guard.authenticate }, async (req, reply) => {
    const body = createBody.parse(req.body ?? {});
    const out = await service.createFromInbox(await viewerOf(req), body, req.ip ?? null);
    return reply.status(out.created.length ? 201 : 200).send({ data: out });
  });

  app.post('/tasks/:id/ai/catch-up', { preHandler: guard.authenticate }, async (req) => {
    const { id: taskId } = req.params as { id: string };
    return { data: await service.catchUp(await viewerOf(req), taskId, abortOnClose(req)) };
  });

  app.post('/tasks/:id/ai/reply', { preHandler: guard.authenticate }, async (req) => {
    const { id: taskId } = req.params as { id: string };
    const { commentId } = replyBody.parse(req.body ?? {});
    return { data: await service.smartReply(await viewerOf(req), taskId, commentId, abortOnClose(req)) };
  });
}
