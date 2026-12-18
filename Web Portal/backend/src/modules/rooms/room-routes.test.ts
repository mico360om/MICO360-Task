import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ConflictError, ForbiddenError } from '../../lib/http-errors';
import { RoomTakenError, type Rooms } from './rooms';
import type { RoomPictures } from './room-pictures';
import type { RoomAi } from './room-ai';
import { CompanyNotAvailableError } from '../companies/company-pick';

// 1.28 Meeting rooms on the routes: what is accepted and passed on; staff only (the service's own rules —
// administrators, who may book which room, no double booking — have DB tests: tests/integration/rooms*.test.ts).
const tokenService = createTokenService({
  accessSecret: 'rm-access',
  refreshSecret: 'rm-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

async function makeApp(opts: { taken?: boolean; companies?: Record<string, string[]> } = {}) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: Array<[string, ...unknown[]]> = [];
  const adminOnly = (v: { roles: string[] }) => {
    if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators manage rooms.');
  };
  const rooms = {
    async bookableRooms(v: { id: string }) { calls.push(['rooms', v.id]); return [{ id: 'r1', label: 'Room 1 · HQ' }]; },
    async availability(v: { id: string }, q: unknown) { calls.push(['availability', v.id, q]); return []; },
    async day(v: { id: string }, q: unknown) { calls.push(['day', v.id, q]); return { rooms: [], bookings: [] }; },
    async mine(v: { id: string }) { calls.push(['mine', v.id]); return []; },
    async book(v: { id: string }, input: unknown) {
      calls.push(['book', v.id, input]);
      if (opts.taken) throw new RoomTakenError('Room 1 · HQ');
      return { id: 'b1' };
    },
    async cancelBooking(v: { id: string }, id: string) { calls.push(['cancel', v.id, id]); },
    async listBuildings(v: { roles: string[] }) { adminOnly(v); return []; },
    async saveBuilding(v: { roles: string[] }, input: unknown) { adminOnly(v); calls.push(['saveBuilding', input]); return { id: 'bd1' }; },
    async deleteBuilding(v: { roles: string[] }, id: string) { adminOnly(v); calls.push(['deleteBuilding', id]); },
    async listRooms(v: { roles: string[] }, q: unknown) { adminOnly(v); calls.push(['listRooms', q]); return []; },
    async saveRoom(v: { roles: string[] }, input: unknown) { adminOnly(v); calls.push(['saveRoom', input]); return { id: 'r1' }; },
    async archiveRoom(v: { roles: string[] }, id: string, archived: boolean) { adminOnly(v); calls.push(['archive', id, archived]); return { id }; },
    async deleteRoom(v: { roles: string[] }, id: string) {
      adminOnly(v);
      calls.push(['deleteRoom', id]);
      if (id === 'used') throw new ConflictError('This room has booking history. Archive it instead to keep the record.');
      if (id === 'screens') throw new ConflictError('This room has door screens paired to it. Unpair them first (Door screens on the room’s card).');
      return { pictureUrls: ['/api/v1/files/public/c1/room-pictures/a.webp'] };
    },
  } as unknown as Rooms;
  const pictures = { async dropFiles(urls: string[]) { calls.push(['dropFiles', urls]); } } as unknown as RoomPictures;
  // Final test (19 Dec 2026): the company picked in the top bar (X-Company-Id), checked like every list.
  const companyAccess = opts.companies
    ? ({
        async checkPick(v: { id: string }, pick: string | null) {
          if (pick && !(opts.companies![v.id] ?? []).includes(pick)) throw new CompanyNotAvailableError();
          return pick;
        },
      } as unknown as NonNullable<Parameters<typeof buildApp>[0]['companyAccess']>)
    : undefined;
  const roomAi = { async rightSize(_v: unknown, q: unknown) { calls.push(['rightSize', q]); return null; } } as unknown as RoomAi;
  const app = await buildApp({ authService, tokenService, rooms, roomPictures: pictures, roomAi, ...(companyAccess ? { companyAccess } : {}) });
  return { app, calls };
}

const URLS = [
  ['GET', '/api/v1/rooms'],
  ['GET', '/api/v1/rooms/availability?startAt=2027-01-12T06:00:00Z&endAt=2027-01-12T07:00:00Z'],
  ['GET', '/api/v1/rooms/day?date=2027-01-12'],
  ['GET', '/api/v1/room-bookings/mine'],
  ['POST', '/api/v1/room-bookings'],
  ['DELETE', '/api/v1/room-bookings/b1'],
  ['GET', '/api/v1/admin/buildings'],
  ['POST', '/api/v1/admin/buildings'],
  ['PATCH', '/api/v1/admin/buildings/bd1'],
  ['DELETE', '/api/v1/admin/buildings/bd1'],
  ['GET', '/api/v1/admin/rooms'],
  ['POST', '/api/v1/admin/rooms'],
  ['PATCH', '/api/v1/admin/rooms/r1'],
  ['DELETE', '/api/v1/admin/rooms/r1'],
] as const;

describe('meeting rooms — the routes (1.28)', () => {
  it('signed out → 401 on every route', async () => {
    const { app } = await makeApp();
    for (const [method, url] of URLS) expect((await app.inject({ method, url })).statusCode, url).toBe(401);
  });

  it('a client account is refused every rooms route (403 CLIENT_NOT_ALLOWED)', async () => {
    const { app } = await makeApp();
    const h = await auth('c1', ['CLIENT']);
    for (const [method, url] of URLS) {
      const res = await app.inject({ method, url, headers: h, ...(method === 'POST' || method === 'PATCH' ? { payload: {} } : {}) });
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code, url).toBe('CLIENT_NOT_ALLOWED');
    }
  });

  it('free/busy passes the times (and the meeting being edited) on', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/rooms/availability?startAt=2027-01-12T06:00:00Z&endAt=2027-01-12T07:00:00Z&meetingId=m1', headers: await auth() });
    expect(res.statusCode).toBe(200);
    expect(calls[0]).toEqual(['availability', 'u1', { startAt: new Date('2027-01-12T06:00:00Z'), endAt: new Date('2027-01-12T07:00:00Z'), excludeMeetingId: 'm1', excludeBookingId: undefined }]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/rooms/availability?startAt=nope&endAt=2027-01-12T07:00:00Z', headers: await auth() })).statusCode).toBe(400);
  });

  it('the day needs a YYYY-MM-DD date', async () => {
    const { app } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/rooms/day?date=12/01/2027', headers: await auth() })).statusCode).toBe(400);
  });

  it('booking a room on its own: 201 with the booking; a taken time is 409 ROOM_TAKEN', async () => {
    const ok = await makeApp();
    const payload = { roomId: 'r1', startAt: '2027-01-12T06:00:00Z', endAt: '2027-01-12T07:00:00Z', title: ' Design review ' };
    const res = await ok.app.inject({ method: 'POST', url: '/api/v1/room-bookings', headers: await auth(), payload });
    expect(res.statusCode).toBe(201);
    expect(ok.calls[0]).toEqual(['book', 'u1', { roomId: 'r1', startAt: new Date('2027-01-12T06:00:00Z'), endAt: new Date('2027-01-12T07:00:00Z'), title: 'Design review' }]);
    const taken = await makeApp({ taken: true });
    const clash = await taken.app.inject({ method: 'POST', url: '/api/v1/room-bookings', headers: await auth(), payload });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error).toMatchObject({ code: 'ROOM_TAKEN', message: 'Room 1 · HQ was just booked by someone else — pick another time or room.' });
  });

  it('a booking carries its company and project (owner, 5 Dec 2026); a bad id is 400', async () => {
    const { app, calls } = await makeApp();
    const payload = { roomId: 'r1', startAt: '2027-01-12T06:00:00Z', endAt: '2027-01-12T07:00:00Z', title: 'Review', companyId: 'c1', projectId: null };
    expect((await app.inject({ method: 'POST', url: '/api/v1/room-bookings', headers: await auth(), payload })).statusCode).toBe(201);
    expect(calls[0]).toEqual(['book', 'u1', expect.objectContaining({ companyId: 'c1', projectId: null })]);
    const bad = await app.inject({ method: 'POST', url: '/api/v1/room-bookings', headers: await auth(), payload: { ...payload, projectId: 5 } });
    expect(bad.statusCode).toBe(400);
  });

  it('an employee is refused Admin › Rooms (403); an administrator saves a room', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/rooms', headers: await auth() })).statusCode).toBe(403);
    const room = { companyId: 'c1', buildingId: 'bd1', name: 'Room 1', capacity: 8, equipment: ['Screen'], limitTo: ['c1'] };
    const res = await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await auth('a1', ['ADMIN']), payload: room });
    expect(res.statusCode).toBe(201);
    expect(calls.at(-1)).toEqual(['saveRoom', room]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await auth('a1', ['ADMIN']), payload: { ...room, colour: 'red' } })).statusCode).toBe(400);
    // 1.29: the old "shared with" field is gone — a room is limited to some of its building's companies.
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await auth('a1', ['ADMIN']), payload: { buildingId: 'bd1', name: 'Room 2', sharedWith: 'all' } })).statusCode).toBe(400);
  });

  it('1.29: a building is saved with several companies, or all; it needs at least one', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    const several = { name: 'Tower B', companies: ['c1', 'c2'], timeZone: 'Asia/Dubai' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/buildings', headers: h, payload: several })).statusCode).toBe(201);
    expect(calls.at(-1)).toEqual(['saveBuilding', several]);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/admin/buildings/bd1', headers: h, payload: { name: 'Tower B', companies: 'all' } })).statusCode).toBe(200);
    expect(calls.at(-1)).toEqual(['saveBuilding', { name: 'Tower B', companies: 'all', id: 'bd1' }]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/buildings', headers: h, payload: { name: 'Tower C', companies: [] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/buildings', headers: h, payload: { name: 'Tower C' } })).statusCode).toBe(400);
  });

  it('PATCH with only "archived" archives the room; anything else saves it', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { archived: true } })).statusCode).toBe(200);
    expect(calls.at(-1)).toEqual(['archive', 'r1', true]);
    await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { companyId: 'c1', buildingId: 'bd1', name: 'Room 1a' } });
    expect(calls.at(-1)).toEqual(['saveRoom', { companyId: 'c1', buildingId: 'bd1', name: 'Room 1a', id: 'r1' }]);
  });

  it('owner, 4 Dec 2026: an administrator deletes a room with no booking history (its pictures go too); one with history is 409', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/rooms/r1', headers: await auth() })).statusCode).toBe(403);
    const h = await auth('a1', ['ADMIN']);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/rooms/r1', headers: h })).statusCode).toBe(204);
    expect(calls.slice(-2)).toEqual([['deleteRoom', 'r1'], ['dropFiles', ['/api/v1/files/public/c1/room-pictures/a.webp']]]);
    const kept = await app.inject({ method: 'DELETE', url: '/api/v1/admin/rooms/used', headers: h });
    expect(kept.statusCode).toBe(409);
    expect(kept.json().error.message).toBe('This room has booking history. Archive it instead to keep the record.');
    expect(calls.at(-1)).toEqual(['deleteRoom', 'used']);
    // Owner, 4 Dec 2026: door screens paired to it — unpair them first (409, nothing deleted).
    const screens = await app.inject({ method: 'DELETE', url: '/api/v1/admin/rooms/screens', headers: h });
    expect(screens.statusCode).toBe(409);
    expect(screens.json().error.message).toBe('This room has door screens paired to it. Unpair them first (Door screens on the room’s card).');
    expect(calls.at(-1)).toEqual(['deleteRoom', 'screens']);
  });

  it('a company the person is not in, picked in the top bar, is refused on the rooms lists (403, never widened)', async () => {
    const { app, calls } = await makeApp({ companies: { u1: ['A'] } });
    const lists = [
      '/api/v1/rooms',
      '/api/v1/rooms/availability?startAt=2027-01-12T06:00:00Z&endAt=2027-01-12T07:00:00Z',
      '/api/v1/rooms/day?date=2027-01-12',
      '/api/v1/rooms/right-size?roomId=r1&startAt=2027-01-12T06:00:00Z&endAt=2027-01-12T07:00:00Z&people=4',
    ];
    for (const url of lists) {
      const foreign = await app.inject({ method: 'GET', url, headers: { ...(await auth()), 'x-company-id': 'B' } });
      expect(foreign.statusCode, url).toBe(403);
      expect(foreign.json().error.code, url).toBe('COMPANY_NOT_AVAILABLE');
    }
    expect(calls).toEqual([]);
    for (const url of lists) {
      const own = await app.inject({ method: 'GET', url, headers: { ...(await auth()), 'x-company-id': 'A' } });
      expect(own.statusCode, url).toBe(200);
      const none = await app.inject({ method: 'GET', url, headers: await auth() });
      expect(none.statusCode, url).toBe(200);
    }
  });
});
