import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ForbiddenError } from '../../lib/http-errors';
import type { Rooms } from './rooms';
import type { RoomPictures } from './room-pictures';

// 1.29 room details on the routes: a room's details for staff; photos, their order and the floor plan for
// administrators (the service's own rules have DB tests: tests/integration/rooms-photos.test.ts).
const tokenService = createTokenService({
  accessSecret: 'rp-access',
  refreshSecret: 'rp-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const admin = () => auth('a1', ['ADMIN']);

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: unknown[][] = [];
  const adminOnly = (v: { roles: string[] }) => {
    if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators manage rooms.');
  };
  const rooms = {
    async details(v: { id: string }, id: string) { calls.push(['details', v.id, id]); return { id, photos: [] }; },
    async saveRoom(v: { roles: string[] }, input: unknown) { adminOnly(v); calls.push(['saveRoom', input]); return { id: 'r1' }; },
  } as unknown as Rooms;
  const roomPictures = {
    async addPhoto(v: { roles: string[] }, roomId: string, file: { filename: string; mimeType: string; content: Buffer }) {
      adminOnly(v);
      calls.push(['addPhoto', roomId, file.filename, file.mimeType, file.content.toString()]);
      return [{ id: 'p1', url: '/uploads/x.png', alt: null }];
    },
    async removePhoto(v: { roles: string[] }, roomId: string, photoId: string) { adminOnly(v); calls.push(['removePhoto', roomId, photoId]); return []; },
    async arrangePhotos(v: { roles: string[] }, roomId: string, list: unknown) { adminOnly(v); calls.push(['arrangePhotos', roomId, list]); return []; },
    async setPlan(v: { roles: string[] }, roomId: string, file: { filename: string }) { adminOnly(v); calls.push(['setPlan', roomId, file.filename]); return { floorPlanUrl: '/uploads/p.png' }; },
    async clearPlan(v: { roles: string[] }, roomId: string) { adminOnly(v); calls.push(['clearPlan', roomId]); return { floorPlanUrl: null }; },
  } as unknown as RoomPictures;
  const app = await buildApp({ authService, tokenService, rooms, roomPictures });
  return { app, calls };
}

function picture(filename = 'room.png') {
  const boundary = '----roomphoto';
  const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\nPNGDATA\r\n--${boundary}--\r\n`;
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const URLS = [
  ['GET', '/api/v1/rooms/r1'],
  ['POST', '/api/v1/admin/rooms/r1/photos'],
  ['PUT', '/api/v1/admin/rooms/r1/photos'],
  ['DELETE', '/api/v1/admin/rooms/r1/photos/p1'],
  ['POST', '/api/v1/admin/rooms/r1/plan'],
  ['DELETE', '/api/v1/admin/rooms/r1/plan'],
] as const;

describe('room details — the routes (1.29)', () => {
  it('signed out → 401; a client account → 403 CLIENT_NOT_ALLOWED', async () => {
    const { app } = await makeApp();
    const h = await auth('c1', ['CLIENT']);
    for (const [method, url] of URLS) {
      expect((await app.inject({ method, url })).statusCode, url).toBe(401);
      const res = await app.inject({ method, url, headers: h, ...(method === 'PUT' ? { payload: {} } : {}) });
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code, url).toBe('CLIENT_NOT_ALLOWED');
    }
  });

  it('staff read a room’s details', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/rooms/r1', headers: await auth() });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([['details', 'u1', 'r1']]);
  });

  it('a photo is uploaded as a file; employees are refused', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/v1/admin/rooms/r1/photos', headers: { ...(await admin()), ...picture().headers }, payload: picture().payload });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toEqual([{ id: 'p1', url: '/uploads/x.png', alt: null }]);
    expect(calls).toEqual([['addPhoto', 'r1', 'room.png', 'image/png', 'PNGDATA']]);
    const staff = await app.inject({ method: 'POST', url: '/api/v1/admin/rooms/r1/photos', headers: { ...(await auth()), ...picture().headers }, payload: picture().payload });
    expect(staff.statusCode).toBe(403);
    // Not a file upload at all: refused, nothing saved.
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms/r1/photos', headers: await admin(), payload: {} })).statusCode).toBeGreaterThanOrEqual(400);
    expect(calls).toHaveLength(1);
  });

  it('order and descriptions: a list of the room’s photos', async () => {
    const { app, calls } = await makeApp();
    const photos = [{ id: 'p2', alt: 'Front' }, { id: 'p1', alt: null }];
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/rooms/r1/photos', headers: await admin(), payload: { photos } })).statusCode).toBe(200);
    expect(calls.at(-1)).toEqual(['arrangePhotos', 'r1', photos]);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/rooms/r1/photos', headers: await admin(), payload: { photos: [{ id: 'p1', alt: 'x'.repeat(201) }] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/rooms/r1/photos', headers: await admin(), payload: { photos: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}` })) } })).statusCode).toBe(400);
  });

  it('remove a photo; set and clear the floor plan', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/rooms/r1/photos/p1', headers: await admin() })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms/r1/plan', headers: { ...(await admin()), ...picture('plan.png').headers }, payload: picture('plan.png').payload })).json().data).toEqual({ floorPlanUrl: '/uploads/p.png' });
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/admin/rooms/r1/plan', headers: await admin() })).statusCode).toBe(200);
    expect(calls).toEqual([['removePhoto', 'r1', 'p1'], ['setPlan', 'r1', 'plan.png'], ['clearPlan', 'r1']]);
  });

  it('the seating style is one of the nine (or none)', async () => {
    const { app, calls } = await makeApp();
    const room = { buildingId: 'bd1', name: 'Room 1', seatingStyle: 'U_SHAPE' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await admin(), payload: room })).statusCode).toBe(201);
    expect(calls.at(-1)).toEqual(['saveRoom', room]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await admin(), payload: { ...room, seatingStyle: null } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await admin(), payload: { ...room, seatingStyle: 'BANQUET' } })).statusCode).toBe(400);
    // Owner, 4 Dec 2026: L tables (left, right) and a table with a sofa.
    for (const s of ['L_SHAPE_LEFT', 'L_SHAPE_RIGHT', 'TABLE_SOFA', 'BOARDROOM', 'OPEN_SPACE'])
      expect((await app.inject({ method: 'POST', url: '/api/v1/admin/rooms', headers: await admin(), payload: { ...room, seatingStyle: s } })).statusCode).toBe(201);
  });
});
