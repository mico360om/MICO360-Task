import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { PickOf } from '../companies/company-pick';
import type { Weather } from './weather-service';

/**
 * Weather (owner, 16 Dec 2026): the top bar's weather (GET /weather, a signed-in person — the picked company's city)
 * and System Settings → Weather (administrators, checked by the service): the companies' and buildings' cities and the
 * city search. The door screen's own route (/door/weather, its device token) is with the other /door routes
 * (rooms/room-routes.ts); each door design's switch with the door templates.
 */
export interface WeatherRouteDeps {
  weather: Weather;
  guard: AuthGuard;
  pickOf: PickOf;
}

const id = z.string().min(1).max(64);
export const placeBody = z
  .object({
    place: z
      .object({
        name: z.string().trim().min(1).max(160),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .strict()
      .nullable(),
  })
  .strict();

export async function registerWeatherRoutes(app: FastifyInstance, deps: WeatherRouteDeps): Promise<void> {
  const { weather, guard, pickOf } = deps;
  const own = { preHandler: guard.authenticate };
  const viewerOf = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });

  app.get('/weather', own, async (req) => ({ data: await weather.forPerson(viewerOf(req), await pickOf(req)) }));

  app.get('/admin/weather', own, async (req) => ({ data: await weather.overview(viewerOf(req)) }));
  app.get('/admin/weather/places', { ...own, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const q = z.object({ q: z.string().trim().min(1).max(80), lang: z.enum(['en', 'ar']).optional() }).parse(req.query ?? {});
    return { data: await weather.search(viewerOf(req), q.q, q.lang ?? 'en') };
  });
  app.put('/admin/weather/companies/:id', own, async (req) => {
    const { place } = placeBody.parse(req.body ?? {});
    return { data: await weather.setPlace(viewerOf(req), 'company', z.object({ id }).parse(req.params).id, place) };
  });
  app.put('/admin/weather/buildings/:id', own, async (req) => {
    const { place } = placeBody.parse(req.body ?? {});
    return { data: await weather.setPlace(viewerOf(req), 'building', z.object({ id }).parse(req.params).id, place) };
  });
}
