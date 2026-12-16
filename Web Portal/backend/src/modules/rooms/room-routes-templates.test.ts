import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ForbiddenError } from '../../lib/http-errors';
import type { Rooms } from './rooms';
import type { DoorTemplates } from './door-templates';

// Door screen templates (Dec 2026) on the routes: administrators read and set the site default and each room's own
// template; strict bodies; the room's Edit dialog may carry it too.
const tokenService = createTokenService({
  accessSecret: 'dtpl-access',
  refreshSecret: 'dtpl-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const adminOnly = (v: { roles: string[] }) => {
  if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators.');
};

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: Array<[string, ...unknown[]]> = [];
  const rooms = {
    async saveRoom(v: { roles: string[] }, input: unknown) { adminOnly(v); calls.push(['saveRoom', input]); return { id: 'r1' }; },
  } as unknown as Rooms;
  const doorTemplates = {
    async overview(v: { roles: string[] }) { adminOnly(v); return { default: 'classic', templates: ['classic'], rooms: [] }; },
    async setDefault(v: { roles: string[] }, name: string) { adminOnly(v); calls.push(['setDefault', name]); return { default: name }; },
    async setRoom(v: { roles: string[] }, id: string, name: string | null) { adminOnly(v); calls.push(['setRoom', id, name]); return { id, doorTemplate: name, effective: name ?? 'classic' }; },
  } as unknown as DoorTemplates;
  const app = await buildApp({ authService, tokenService, rooms, doorTemplates });
  return { app, calls };
}

describe('door screen templates — the routes', () => {
  it('administrators only (sign-in needed)', async () => {
    const { app } = await makeApp();
    for (const [method, url, payload] of [
      ['GET', '/api/v1/admin/door-templates', undefined],
      ['PUT', '/api/v1/admin/door-templates/default', { template: 'split' }],
      ['PUT', '/api/v1/admin/door-templates/rooms/r1', { template: 'split' }],
    ] as const) {
      expect((await app.inject({ method, url, payload })).statusCode, url).toBe(401);
      expect((await app.inject({ method, url, payload, headers: await auth() })).statusCode, url).toBe(403);
    }
  });

  it('reads the overview, sets the default and a room’s own (null: back to the default)', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/door-templates', headers: h })).json().data.default).toBe('classic');
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/default', headers: h, payload: { template: 'timeline' } })).json()).toEqual({ data: { default: 'timeline' } });
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/rooms/r1', headers: h, payload: { template: 'photo' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/rooms/r2', headers: h, payload: { template: null } })).statusCode).toBe(200);
    expect(calls).toEqual([['setDefault', 'timeline'], ['setRoom', 'r1', 'photo'], ['setRoom', 'r2', null]]);
  });

  it('refuses unknown names and extra fields', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    for (const payload of [{ template: 'fancy' }, { template: 'split', extra: 1 }, {}]) {
      expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/default', headers: h, payload })).statusCode, JSON.stringify(payload)).toBe(400);
      expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/rooms/r1', headers: h, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/default', headers: h, payload: { template: null } })).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('the room’s Edit dialog may set its template (a known name or null)', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    const ok = await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { buildingId: 'b1', name: 'Room 1', doorTemplate: 'ribbon' } });
    expect(ok.statusCode).toBe(200);
    expect(calls).toContainEqual(['saveRoom', { buildingId: 'b1', name: 'Room 1', doorTemplate: 'ribbon', id: 'r1' }]);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { buildingId: 'b1', name: 'Room 1', doorTemplate: 'fancy' } })).statusCode).toBe(400);
  });

  // Arabic stage G (Dec 2026): a door screen has no signed-in person, so the room sets its screens' language.
  it('the room’s Edit dialog may set its door screens’ language (English or Arabic only)', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    const ok = await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { buildingId: 'b1', name: 'Room 1', doorLanguage: 'ar' } });
    expect(ok.statusCode).toBe(200);
    expect(calls).toContainEqual(['saveRoom', { buildingId: 'b1', name: 'Room 1', doorLanguage: 'ar', id: 'r1' }]);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { buildingId: 'b1', name: 'Room 1', doorLanguage: 'fr' } })).statusCode).toBe(400);
  });

  // Door clarity (owner, 16 Dec 2026): "Show who booked" on the room's door screens (a yes/no only).
  it('the room’s Edit dialog may turn “Show who booked” off and on', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    const ok = await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { buildingId: 'b1', name: 'Room 1', doorShowOrganizer: false } });
    expect(ok.statusCode).toBe(200);
    expect(calls).toContainEqual(['saveRoom', { buildingId: 'b1', name: 'Room 1', doorShowOrganizer: false, id: 'r1' }]);
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/admin/rooms/r1', headers: h, payload: { buildingId: 'b1', name: 'Room 1', doorShowOrganizer: 'no' } })).statusCode).toBe(400);
  });
});
