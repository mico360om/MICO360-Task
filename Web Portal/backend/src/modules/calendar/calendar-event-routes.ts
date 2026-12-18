import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { CalendarEvents } from './calendar-events';

/**
 * Calendar integration: important events (calendar-events.ts has the rules).
 *
 *   list    GET            /calendar/events/options        what New event offers this person (projects they run, companies they lead)
 *   object  POST           /calendar/events                add one (a project's or a company's)
 *   object  GET/PATCH/DELETE /calendar/events/:id          one event (404 to anyone who may not see it)
 *   object  GET            /projects/:id/calendar-events   the project dashboard's upcoming events
 */
export interface CalendarEventRouteDeps {
  events: CalendarEvents;
  guard: AuthGuard;
  /** The picked company (companies: New event follows the pick). */
  pickOf?: (req: FastifyRequest) => Promise<string | null>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });

export async function registerCalendarEventRoutes(app: FastifyInstance, deps: CalendarEventRouteDeps): Promise<void> {
  const { events, guard } = deps;
  const viewer = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const auth = { preHandler: guard.authenticate };

  app.get('/calendar/events/options', auth, async (req) => {
    const pick = deps.pickOf ? await deps.pickOf(req) : null;
    return { data: await events.options(viewer(req), pick) };
  });

  app.post('/calendar/events', auth, async (req, reply) => reply.status(201).send({ data: await events.create(viewer(req), req.body, req.ip ?? null) }));

  app.get('/calendar/events/:id', auth, async (req) => ({ data: await events.get(viewer(req), idParam.parse(req.params).id) }));

  app.patch('/calendar/events/:id', auth, async (req) => ({ data: await events.update(viewer(req), idParam.parse(req.params).id, req.body, req.ip ?? null) }));

  app.delete('/calendar/events/:id', auth, async (req, reply) => {
    await events.remove(viewer(req), idParam.parse(req.params).id, req.ip ?? null);
    return reply.status(204).send();
  });

  app.get('/projects/:id/calendar-events', auth, async (req) => {
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    return { data: await events.forProject(viewer(req), idParam.parse(req.params).id, new Date(today.getTime() - 86_400_000)) };
  });
}
