import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { RoomViewer } from './rooms';
import type { RoomAi } from './room-ai';
import type { Lang } from '../../lib/i18n-core';
import { saidLang } from '../../lib/request-lang';
import { fallbackTitleIn, findResultIn } from './room-ai-lang';
import { NO_PICK, type PickOf } from '../companies/company-pick';

/**
 * Room AI (owner, 16 Dec 2026; docs/superpowers/specs/2026-12-16-room-ai-design.md): find a room by typing, the
 * right-size hint, "Still need the room?" answers, Rooms › Insights (usage summary and repeat no-shows). Every route
 * is a rooms address (turned off with Meeting rooms); who may do what is checked by the service.
 */
export async function registerRoomAiRoutes(app: FastifyInstance, deps: { roomAi: RoomAi; guard: AuthGuard; pickOf?: PickOf }): Promise<void> {
  const { roomAi, guard } = deps;
  const own = { preHandler: guard.authenticate };
  const viewerOf = (req: FastifyRequest): RoomViewer => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  /** Arabic version (Dec 2026): the page's language (X-Lang), else the person's own. */
  const langOf = async (req: FastifyRequest): Promise<Lang> => saidLang(req) ?? ((await roomAi.langOf?.(req.user!.id)) || 'en');
  const id = z.string().min(1).max(64);
  const month = z.string().regex(/^\d{4}-\d{2}$/).optional();
  const hhmm = z.string().max(5);
  const criteria = z
    .object({
      date: z.string().max(10).optional(),
      start: hhmm.optional(),
      latestEnd: hhmm.nullable().optional(),
      minutes: z.number().int().optional(),
      people: z.number().int().nullable().optional(),
      equipment: z.array(z.string().max(20)).max(10).optional(),
      building: z.string().max(64).nullable().optional(),
      seatingStyle: z.string().max(20).nullable().optional(),
    })
    .strict();

  app.post('/rooms/find', { ...own, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const body = z.object({ text: z.string().trim().max(300).optional(), criteria: criteria.optional(), ai: z.boolean().optional() }).strict().parse(req.body ?? {});
    return { data: findResultIn(await roomAi.find(viewerOf(req), body), await langOf(req)) };
  });

  app.get('/rooms/right-size', own, async (req) => {
    await (deps.pickOf ?? NO_PICK)(req); // a company the person isn't in: 403, like every list
    const q = z
      .object({ roomId: id, startAt: z.coerce.date(), endAt: z.coerce.date(), people: z.coerce.number().int().min(1).max(10000), bookingId: id.optional(), meetingId: id.optional() })
      .parse(req.query ?? {});
    return { data: await roomAi.rightSize(viewerOf(req), q) };
  });

  app.get('/room-bookings/checks', own, async (req) => {
    const rows = await roomAi.checks(viewerOf(req));
    const lang = rows.length ? await langOf(req) : 'en';
    return { data: rows.map((r) => ({ ...r, title: fallbackTitleIn(r.title, lang) })) };
  });

  app.post('/room-bookings/:id/still-needed', own, async (req) => {
    const { id: bookingId } = z.object({ id }).parse(req.params);
    const body = z.object({ answer: z.enum(['keep', 'release']) }).strict().parse(req.body ?? {});
    return { data: await roomAi.answer(viewerOf(req), bookingId, body.answer) };
  });

  app.get('/admin/room-insights', own, async (req) => ({ data: await roomAi.insights(viewerOf(req), z.object({ month }).parse(req.query ?? {})) }));
  app.post('/admin/room-insights/write', { ...own, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => ({
    data: await roomAi.write(viewerOf(req), z.object({ month }).strict().parse(req.body ?? {})),
  }));
  app.put('/admin/room-insights/email', own, async (req) => ({ data: await roomAi.setEmail(viewerOf(req), z.object({ on: z.boolean() }).strict().parse(req.body ?? {}).on) }));

  app.get('/admin/room-no-shows', own, async (req) => {
    const rows = await roomAi.noShowSeries(viewerOf(req));
    const lang = rows.length ? await langOf(req) : 'en';
    return { data: rows.map((r) => ({ ...r, title: fallbackTitleIn(r.title, lang) })) };
  });
  app.post('/admin/room-no-shows/release', own, async (req) => ({
    data: await roomAi.releaseSeries(viewerOf(req), z.object({ seriesKey: id }).strict().parse(req.body ?? {}).seriesKey),
  }));
}
