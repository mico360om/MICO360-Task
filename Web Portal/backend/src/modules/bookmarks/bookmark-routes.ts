import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { PickOf } from '../companies/company-pick';
import { NOTE_MAX, type Bookmarks, type BookmarkViewer } from './bookmarks';

/**
 * 1.25.0 Bookmarks: a person's own bookmarks on tasks and comments. Staff only — client accounts are refused
 * by the route tables (modules/companies/route-classes.ts; not a portal route).
 */
export interface BookmarkRouteDeps {
  bookmarks: Bookmarks;
  guard: AuthGuard;
  pickOf: PickOf;
}

const id = z.string().min(1).max(64);
const note = z.string().max(NOTE_MAX).nullable();

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  type: z.enum(['task', 'comment']).optional(),
  projectId: id.optional(),
  status: z.enum(['open', 'done']).optional(),
  sort: z.enum(['newest', 'due']).optional(),
  cursor: z.string().regex(/^\d{1,6}$/).optional(),
});

const createBody = z.union([
  z.object({ taskId: id, note: note.optional() }).strict(),
  z.object({ commentId: id, note: note.optional() }).strict(),
]);

export async function registerBookmarkRoutes(app: FastifyInstance, deps: BookmarkRouteDeps): Promise<void> {
  const { bookmarks, guard, pickOf } = deps;
  const own = { preHandler: guard.authenticate };
  const viewerOf = (req: FastifyRequest): BookmarkViewer => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const idParam = z.object({ id });

  app.get('/bookmarks', own, async (req) => {
    const parsed = listQuery.parse(req.query ?? {});
    const query = Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined && v !== ''));
    return { data: await bookmarks.list(viewerOf(req), { ...query, pick: await pickOf(req) }) };
  });

  app.get('/bookmarks/ids', own, async (req) => {
    const { taskId } = z.object({ taskId: id }).parse(req.query ?? {});
    return { data: await bookmarks.idsForTask(viewerOf(req), taskId) };
  });

  app.post('/bookmarks', own, async (req, reply) => {
    const { row, created } = await bookmarks.create(viewerOf(req), createBody.parse(req.body ?? {}));
    reply.code(created ? 201 : 200);
    return { data: row };
  });

  app.patch('/bookmarks/:id', own, async (req) => {
    const { id: bookmarkId } = idParam.parse(req.params);
    const body = z.object({ note }).strict().parse(req.body ?? {});
    return { data: await bookmarks.setNote(viewerOf(req), bookmarkId, body.note) };
  });

  app.delete('/bookmarks/:id', own, async (req, reply) => {
    const { id: bookmarkId } = idParam.parse(req.params);
    await bookmarks.remove(viewerOf(req), bookmarkId);
    reply.code(204);
    return null;
  });
}
