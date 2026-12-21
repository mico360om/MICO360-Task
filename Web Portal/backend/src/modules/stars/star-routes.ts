import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { PickOf } from '../companies/company-pick';
import type { StarKind, Stars, StarViewer } from './stars';

/**
 * Starred items (21 Dec 2026): a person's own starred projects and tasks. Staff only — client accounts are refused by
 * the route tables (modules/companies/route-classes.ts; not a portal route).
 */
export interface StarRouteDeps {
  stars: Stars;
  guard: AuthGuard;
  pickOf: PickOf;
}

const id = z.string().min(1).max(64);
const listQuery = z.object({
  type: z.enum(['project', 'task']).default('task'),
  q: z.string().trim().max(200).optional(),
  cursor: z.string().max(100).optional(),
});

export async function registerStarRoutes(app: FastifyInstance, deps: StarRouteDeps): Promise<void> {
  const { stars, guard, pickOf } = deps;
  const own = { preHandler: guard.authenticate };
  const viewerOf = (req: FastifyRequest): StarViewer => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const idOf = (req: FastifyRequest) => z.object({ id }).parse(req.params).id;

  app.get('/starred', own, async (req) => {
    const query = listQuery.parse(req.query ?? {});
    return { data: await stars.list(viewerOf(req), { ...query, pick: await pickOf(req) }) };
  });

  // Every starred id at once: pages mark their cards and rows from it (never a request per card).
  app.get('/starred/ids', own, async (req) => ({ data: await stars.ids(viewerOf(req)) }));

  // Again is fine: starring a starred item, or taking off a star that isn't there, answers the same.
  const put = (kind: StarKind) => async (req: FastifyRequest) => {
    await stars.star(viewerOf(req), kind, idOf(req));
    return { data: { starred: true } };
  };
  const remove = (kind: StarKind) => async (req: FastifyRequest) => {
    await stars.unstar(viewerOf(req), kind, idOf(req));
    return { data: { starred: false } };
  };
  app.put('/starred/projects/:id', own, put('project'));
  app.delete('/starred/projects/:id', own, remove('project'));
  app.put('/starred/tasks/:id', own, put('task'));
  app.delete('/starred/tasks/:id', own, remove('task'));
}
