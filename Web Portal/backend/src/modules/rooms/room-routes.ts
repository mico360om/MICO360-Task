import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { Rooms, RoomViewer } from './rooms';

/**
 * 1.28 Meeting rooms (stage 1a): rooms for staff (which they may book, free or busy, a day per room, their
 * bookings, a room booked on its own) and Admin › Rooms (buildings and rooms — administrators only, checked
 * by the service). Client accounts are refused by the route tables (modules/companies/route-classes.ts).
 */
export interface RoomRouteDeps {
  rooms: Rooms;
  guard: AuthGuard;
}

const id = z.string().min(1).max(64);
const when = z.coerce.date();
const name = z.string().trim().min(1).max(120);

const roomBody = z
  .object({
    companyId: id,
    buildingId: id,
    name,
    floor: z.string().trim().max(60).nullable().optional(),
    capacity: z.number().int().min(1).max(10000).nullable().optional(),
    equipment: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    colour: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    bookable: z.boolean().optional(),
    defaultLength: z.number().int().min(5).max(1440).optional(),
    bufferMinutes: z.number().int().min(0).max(120).optional(),
    sharedWith: z.union([z.null(), z.literal('all'), z.array(id).max(200)]).optional(),
  })
  .strict();

const buildingBody = z.object({ companyId: id, name, timeZone: z.string().trim().max(64).nullable().optional() }).strict();

export async function registerRoomRoutes(app: FastifyInstance, deps: RoomRouteDeps): Promise<void> {
  const { rooms, guard } = deps;
  const own = { preHandler: guard.authenticate };
  const viewerOf = (req: FastifyRequest): RoomViewer => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const idParam = z.object({ id });

  app.get('/rooms', own, async (req) => ({ data: await rooms.bookableRooms(viewerOf(req)) }));

  app.get('/rooms/availability', own, async (req) => {
    const q = z.object({ startAt: when, endAt: when, meetingId: id.optional(), bookingId: id.optional() }).parse(req.query ?? {});
    return { data: await rooms.availability(viewerOf(req), { startAt: q.startAt, endAt: q.endAt, excludeMeetingId: q.meetingId, excludeBookingId: q.bookingId }) };
  });

  app.get('/rooms/day', own, async (req) => {
    const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), buildingId: id.optional() }).parse(req.query ?? {});
    return { data: await rooms.day(viewerOf(req), q) };
  });

  app.get('/room-bookings/mine', own, async (req) => ({ data: await rooms.mine(viewerOf(req)) }));

  app.post('/room-bookings', own, async (req, reply) => {
    const body = z.object({ roomId: id, startAt: when, endAt: when, title: z.string().trim().min(1).max(200) }).strict().parse(req.body ?? {});
    reply.code(201);
    return { data: await rooms.book(viewerOf(req), body) };
  });

  app.delete('/room-bookings/:id', own, async (req, reply) => {
    await rooms.cancelBooking(viewerOf(req), idParam.parse(req.params).id);
    reply.code(204);
    return null;
  });

  // ── Admin › Rooms ──────────────────────────────────────────────────────────
  app.get('/admin/buildings', own, async (req) => ({ data: await rooms.listBuildings(viewerOf(req)) }));

  app.post('/admin/buildings', own, async (req, reply) => {
    reply.code(201);
    return { data: await rooms.saveBuilding(viewerOf(req), buildingBody.parse(req.body ?? {})) };
  });

  app.patch('/admin/buildings/:id', own, async (req) => {
    const { id: buildingId } = idParam.parse(req.params);
    return { data: await rooms.saveBuilding(viewerOf(req), { ...buildingBody.parse(req.body ?? {}), id: buildingId }) };
  });

  app.delete('/admin/buildings/:id', own, async (req, reply) => {
    await rooms.deleteBuilding(viewerOf(req), idParam.parse(req.params).id);
    reply.code(204);
    return null;
  });

  app.get('/admin/rooms', own, async (req) => {
    const q = z.object({ archived: z.enum(['1', '0']).optional() }).parse(req.query ?? {});
    return { data: await rooms.listRooms(viewerOf(req), { includeArchived: q.archived === '1' }) };
  });

  app.post('/admin/rooms', own, async (req, reply) => {
    reply.code(201);
    return { data: await rooms.saveRoom(viewerOf(req), roomBody.parse(req.body ?? {})) };
  });

  app.patch('/admin/rooms/:id', own, async (req) => {
    const { id: roomId } = idParam.parse(req.params);
    const body = req.body as { archived?: unknown } | undefined;
    if (body && typeof body === 'object' && 'archived' in body && Object.keys(body).length === 1) {
      return { data: await rooms.archiveRoom(viewerOf(req), roomId, z.boolean().parse(body.archived)) };
    }
    return { data: await rooms.saveRoom(viewerOf(req), { ...roomBody.parse(req.body ?? {}), id: roomId }) };
  });
}
