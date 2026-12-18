import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ForbiddenError } from '../../lib/http-errors';
import type { Weather } from './weather-service';
import type { Rooms } from '../rooms/rooms';
import type { Door } from '../rooms/room-door';
import type { DoorTemplates } from '../rooms/door-templates';

// Weather (owner, 16 Dec 2026) on the routes: the top bar's (a signed-in person), the door screen's (its device token,
// like every /door route), and System Settings → Weather (administrators), with strict bodies.
const tokenService = createTokenService({
  accessSecret: 'wx-access',
  refreshSecret: 'wx-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id = 'u1', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const adminOnly = (v: { roles: string[] }) => {
  if (!v.roles.includes('ADMIN')) throw new ForbiddenError('Only administrators.');
};
const NOW = { place: 'Muscat, Oman', temperature: 31.4, code: 1, isDay: true, high: 33, low: 24, feelsLike: 26, humidity: 61, wind: 14, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21', days: [{ date: '2026-12-16', code: 2, high: 33, low: 24, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21' }], utcOffsetSeconds: 14400, observedAt: '2026-12-16T10:00:00.000Z', stale: false };

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: Array<[string, ...unknown[]]> = [];
  const weather = {
    async forPerson(v: { id: string }, pick: string | null) { calls.push(['forPerson', v.id, pick]); return { enabled: true, weather: NOW }; },
    async forDoor(t: { roomId: string }) { calls.push(['forDoor', t.roomId]); return { enabled: true, weather: NOW }; },
    async overview(v: { roles: string[] }) { adminOnly(v); return { enabled: true, companies: [], buildings: [] }; },
    async setPlace(v: { roles: string[] }, kind: string, id: string, place: unknown) { adminOnly(v); calls.push(['setPlace', kind, id, place]); return { id, place }; },
    async search(v: { roles: string[] }, q: string, lang: string) { adminOnly(v); calls.push(['search', q, lang]); return []; },
  } as unknown as Weather;
  const door = {
    async authenticate(token?: string | null) { return token === 'good-door-token' ? { id: 't1', roomId: 'r1', name: 'North door', createdById: 'a1' } : null; },
  } as unknown as Door;
  const doorTemplates = {
    async setWeather(v: { roles: string[] }, name: string, on: boolean) { adminOnly(v); calls.push(['setWeather', name, on]); return { weatherOff: on ? [] : [name] }; },
  } as unknown as DoorTemplates;
  const app = await buildApp({ authService, tokenService, weather, rooms: {} as Rooms, roomDoor: door, doorTemplates });
  return { app, calls };
}

describe('weather routes', () => {
  it('GET /weather — signed-in people only; the picked company is passed on', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/weather' })).statusCode).toBe(401);
    const res = await app.inject({ method: 'GET', url: '/api/v1/weather', headers: await auth('u7') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { enabled: true, weather: NOW } });
    expect(calls).toEqual([['forPerson', 'u7', null]]);
  });

  it('GET /door/weather — the screen’s own token, never a sign-in', async () => {
    const { app, calls } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/weather' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/weather', headers: await auth('a1', ['ADMIN']) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/weather', headers: { 'x-door-token': 'wrong' } })).json().error.code).toBe('DOOR_UNPAIRED');
    const ok = await app.inject({ method: 'GET', url: '/api/v1/door/weather', headers: { 'x-door-token': 'good-door-token' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.weather.place).toBe('Muscat, Oman');
    expect(calls).toEqual([['forDoor', 'r1']]);
  });

  it('System Settings → Weather: administrators only', async () => {
    const { app } = await makeApp();
    const place = { name: 'Muscat, Oman', latitude: 23.58, longitude: 58.4 };
    for (const [method, url, payload] of [
      ['GET', '/api/v1/admin/weather', undefined],
      ['GET', '/api/v1/admin/weather/places?q=Muscat', undefined],
      ['PUT', '/api/v1/admin/weather/companies/c1', { place }],
      ['PUT', '/api/v1/admin/weather/buildings/b1', { place: null }],
      ['PUT', '/api/v1/admin/door-templates/weather', { template: 'split', on: false }],
    ] as const) {
      expect((await app.inject({ method, url, payload })).statusCode, url).toBe(401);
      expect((await app.inject({ method, url, payload, headers: await auth() })).statusCode, url).toBe(403);
    }
  });

  it('sets a company’s or building’s city, searches, and switches a door design', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    const place = { name: 'Muscat, Oman', latitude: 23.58413, longitude: 58.40778 };
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/weather/companies/c1', headers: h, payload: { place } })).json()).toEqual({ data: { id: 'c1', place } });
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/weather/buildings/b1', headers: h, payload: { place: null } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/weather/places?q=Musc&lang=ar', headers: h })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/weather', headers: h, payload: { template: 'split', on: false } })).json()).toEqual({ data: { weatherOff: ['split'] } });
    expect(calls).toEqual([
      ['setPlace', 'company', 'c1', place],
      ['setPlace', 'building', 'b1', null],
      ['search', 'Musc', 'ar'],
      ['setWeather', 'split', false],
    ]);
  });

  it('refuses broken places, searches and switches', async () => {
    const { app, calls } = await makeApp();
    const h = await auth('a1', ['ADMIN']);
    for (const payload of [{}, { place: { name: '', latitude: 1, longitude: 1 } }, { place: { name: 'X', latitude: 91, longitude: 1 } }, { place: { name: 'X', latitude: 1, longitude: -181 } }, { place: null, extra: 1 }, { place: { name: 'X', latitude: 1, longitude: 1, id: 7 } }]) {
      expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/weather/companies/c1', headers: h, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url: `/api/v1/admin/weather/places?q=${'x'.repeat(81)}`, headers: h })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/weather/places', headers: h })).statusCode).toBe(400);
    for (const payload of [{ template: 'fancy', on: true }, { template: 'split' }, { template: 'split', on: 'yes' }]) {
      expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/door-templates/weather', headers: h, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});
