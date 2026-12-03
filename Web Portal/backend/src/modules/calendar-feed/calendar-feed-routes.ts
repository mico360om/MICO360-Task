import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { CalendarFeedService } from './calendar-feed-service';

export interface CalendarFeedRouteDeps {
  service: CalendarFeedService;
  guard: AuthGuard;
  /** Feed requests a minute from one address (design R7). Default 30. */
  perMinute?: number;
  audit?: { record(entry: { userId: string | null; ip: string | null; module: string; action: string; entityId: string | null; newValue?: unknown }): Promise<unknown> };
}

const fileParam = z.object({ file: z.string().max(200) });
const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Not found.' } };

/**
 * 1.28 Calendar feed. Settings → Calendar & dates shows, makes (or resets) and turns off the person's link;
 * the link itself needs no sign-in (calendar apps can't sign in) and is rate limited per address.
 */
export async function registerCalendarFeedRoutes(app: FastifyInstance, deps: CalendarFeedRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const audited = async (req: FastifyRequest, action: string) => {
    // Who and when only: the link's secret never goes into the audit log.
    await deps.audit?.record({ userId: req.user!.id, ip: req.ip ?? null, module: 'calendar', action, entityId: req.user!.id }).catch(() => undefined);
  };

  app.get('/users/me/calendar-feed', { preHandler: guard.authenticate }, async (req) => ({ data: await service.link(req.user!.id) }));

  app.post('/users/me/calendar-feed', { preHandler: guard.authenticate }, async (req) => {
    const had = (await service.link(req.user!.id)).url !== null;
    const made = await service.make(req.user!.id);
    await audited(req, had ? 'calendar_feed.reset' : 'calendar_feed.made');
    return { data: made };
  });

  app.delete('/users/me/calendar-feed', { preHandler: guard.authenticate }, async (req, reply) => {
    await service.turnOff(req.user!.id);
    await audited(req, 'calendar_feed.turned_off');
    return reply.status(204).send();
  });

  app.get(
    '/calendar-feed/:file',
    {
      config: {
        rateLimit: { max: deps.perMinute ?? 30, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => `calendar-feed:${req.ip}` },
      },
    },
    async (req, reply) => {
      const parsed = fileParam.safeParse(req.params);
      const body = parsed.success ? await service.render(parsed.data.file) : null;
      if (body === null) return reply.status(404).send(NOT_FOUND);
      return reply
        .header('content-type', 'text/calendar; charset=utf-8')
        .header('content-disposition', 'inline; filename="mico360-tasks.ics"')
        .header('cache-control', 'private, max-age=0, no-cache')
        .header('referrer-policy', 'no-referrer')
        .header('x-robots-tag', 'noindex')
        .send(body);
    },
  );
}
