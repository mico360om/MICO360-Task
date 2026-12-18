import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { CalendarLinkService } from './calendar-link-service';

/**
 * Calendar integration: My settings → Calendar → "Show my Google / Outlook calendar" (own rows only).
 *
 *   own  GET/POST      /users/me/calendar-links               my links (never the address itself); add one
 *   own  PATCH/DELETE  /users/me/calendar-links/:id           rename / recolour; remove (its events go with it)
 *   own  POST          /users/me/calendar-links/:id/refresh   read it now
 *   own  POST          /users/me/calendar-links/test          test a link before saving it (nothing kept)
 *
 * Someone else's link answers 404. Reading a link reaches out to another server, so test and refresh are limited
 * (10 a minute per person, and one read at a time each). The audit log gets who and when, never the address.
 */
export interface CalendarLinkRouteDeps {
  service: CalendarLinkService;
  guard: AuthGuard;
  /** Tests and refreshes a minute per person (default 10). */
  readsPerMinute?: number;
  /** The signed-in person behind a request, read from its token (the limit runs before sign-in is checked). */
  userIdOf?: (req: FastifyRequest) => string | null;
  audit?: { record(entry: { userId: string | null; ip: string | null; module: string; action: string; entityId: string | null; newValue?: unknown }): Promise<unknown> };
}

const body = (req: FastifyRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});

export async function registerCalendarLinkRoutes(app: FastifyInstance, deps: CalendarLinkRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const reads = {
    preHandler: guard.authenticate,
    config: { rateLimit: { max: deps.readsPerMinute ?? 10, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => `calendar-links:${deps.userIdOf?.(req) ?? `ip:${req.ip}`}` } },
  };
  const audited = async (req: FastifyRequest, action: string, entityId: string, newValue?: unknown) => {
    await deps.audit?.record({ userId: req.user!.id, ip: req.ip ?? null, module: 'calendar', action, entityId, newValue }).catch(() => undefined);
  };
  const idOf = (req: FastifyRequest) => String((req.params as { id: string }).id ?? '').slice(0, 191);

  app.get('/users/me/calendar-links', { preHandler: guard.authenticate }, async (req) => ({ data: await service.list(req.user!.id) }));

  app.post('/users/me/calendar-links', reads, async (req, reply) => {
    const b = body(req);
    const made = await service.add(req.user!.id, { name: b.name, color: b.color, url: b.url });
    await audited(req, 'calendar_link.added', made.id, { name: made.name, host: made.hint });
    return reply.status(201).send({ data: made });
  });

  app.post('/users/me/calendar-links/test', reads, async (req) => ({ data: await service.test(req.user!.id, body(req).url) }));

  app.patch('/users/me/calendar-links/:id', { preHandler: guard.authenticate }, async (req) => {
    const b = body(req);
    return { data: await service.update(req.user!.id, idOf(req), { name: b.name, color: b.color }) };
  });

  app.post('/users/me/calendar-links/:id/refresh', reads, async (req) => ({ data: await service.refresh(req.user!.id, idOf(req)) }));

  app.delete('/users/me/calendar-links/:id', { preHandler: guard.authenticate }, async (req, reply) => {
    const id = idOf(req);
    await service.remove(req.user!.id, id);
    await audited(req, 'calendar_link.removed', id);
    return reply.status(204).send();
  });
}
