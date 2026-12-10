import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createMeetingService } from '../meetings/meeting-service';
import { memoryMeetings } from '../meetings/meeting-memory.fixture';
import { createSettingsService } from '../settings/settings-service';
import type { SettingRecord, SettingsRepository } from '../settings/settings-repository';
import type { Rooms } from './rooms';
import type { Door } from './room-door';
import type { RoomReports } from './room-reports';

// Owner, Dec 2026: "Meeting rooms: On/Off" in System Settings. Off: every rooms address answers 404 ROOMS_OFF —
// for administrators too — and the meeting routes neither show nor change a meeting's room (nothing is deleted).
// On again: everything as before. The switch's own settings address always works.
const tokenService = createTokenService({
  accessSecret: 'rsw-access',
  refreshSecret: 'rsw-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const as = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

function inMemory(): SettingsRepository {
  const map = new Map<string, unknown>();
  return {
    async getAll() {
      return [...map.entries()].map(([key, value]): SettingRecord => ({ key, value }));
    },
    async set(key, value) {
      map.set(key, value);
      return { key, value };
    },
  };
}

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const calls: string[] = [];
  const any = (name: string, value: unknown = []) => async () => (calls.push(name), value);
  const rooms = new Proxy({} as Record<string, unknown>, {
    get: (_t, name: string) => {
      if (name === 'meetingRooms') {
        return async (ids: string[]) => (calls.push('meetingRooms'), new Map(ids.map((id) => [id, { room: { id: 'r1', label: 'Room 1 · HQ', privateAllowed: true, coverUrl: null }, roomBooking: { status: 'CONFIRMED' } }])));
      }
      if (name === 'reconcile' || name === 'reconcileSeriesOf') return any(name, { clashes: [] });
      if (name === 'applyRoomToMeeting') return async (_v: unknown, roomId: string, _s: Date, endAt: Date | null) => (calls.push(name), { roomId, location: 'Room 1 · HQ', endAt });
      if (name === 'holdForMeeting') return any(name, { bookingId: 'h1', endAt: null });
      if (name === 'day') return any(name, { rooms: [], bookings: [] });
      if (name === 'then') return undefined;
      return any(name, name.startsWith('save') || name === 'book' || name === 'archiveRoom' ? { id: 'x' } : []);
    },
  }) as unknown as Rooms;
  const door = new Proxy({} as Record<string, unknown>, {
    get: (_t, name: string) => (name === 'then' ? undefined : name === 'authenticate' ? async () => ({ id: 't1', roomId: 'r1' }) : any(`door.${name}`, {})),
  }) as unknown as Door;
  const reports = new Proxy({} as Record<string, unknown>, { get: (_t, name: string) => (name === 'then' ? undefined : any(`reports.${name}`, [])) }) as unknown as RoomReports;
  const meetings = memoryMeetings();
  const meetingService = createMeetingService({ meetings });
  const settingsService = createSettingsService({ settings: inMemory() });
  const told: Array<[string, unknown]> = [];
  const app = await buildApp({
    authService,
    tokenService,
    rooms,
    roomDoor: door,
    roomReports: reports,
    meetingService,
    settingsService,
    roomsEnabled: () => settingsService.roomsEnabled(),
    onSettingChanged: (key, value) => void told.push([key, value]),
  });
  const m = await meetingService.createMeeting({ title: 'Site review', organizerId: 'boss', createdById: 'boss', startAt: new Date('2027-01-12T06:00:00Z'), endAt: new Date('2027-01-12T07:00:00Z'), roomId: 'r1', location: 'Room 1 · HQ', roomPrivate: true });
  calls.length = 0;
  const setRooms = async (on: boolean) => {
    const res = await app.inject({ method: 'PUT', url: '/api/v1/system-settings/rooms.enabled', headers: await as('a1', ['ADMIN']), payload: { value: on } });
    expect(res.statusCode).toBe(200);
  };
  return { app, calls, meetings, meetingId: m.id, setRooms, told };
}

// Every rooms address the server has (method, address, body).
const ROOM_URLS: Array<[string, string, unknown?]> = [
  ['GET', '/api/v1/rooms'],
  ['GET', '/api/v1/rooms/availability?startAt=2027-01-12T06:00:00Z&endAt=2027-01-12T07:00:00Z'],
  ['GET', '/api/v1/rooms/day?date=2027-01-12'],
  ['GET', '/api/v1/rooms/r1'],
  ['GET', '/api/v1/room-bookings/mine'],
  ['POST', '/api/v1/room-bookings', { roomId: 'r1', startAt: '2027-01-12T06:00:00Z', endAt: '2027-01-12T07:00:00Z', title: 'X' }],
  ['DELETE', '/api/v1/room-bookings/b1'],
  ['GET', '/api/v1/admin/buildings'],
  ['POST', '/api/v1/admin/buildings', { name: 'HQ', companies: 'all' }],
  ['PATCH', '/api/v1/admin/buildings/bd1', { name: 'HQ', companies: 'all' }],
  ['DELETE', '/api/v1/admin/buildings/bd1'],
  ['GET', '/api/v1/admin/rooms'],
  ['POST', '/api/v1/admin/rooms', { buildingId: 'bd1', name: 'Room 1' }],
  ['PATCH', '/api/v1/admin/rooms/r1', { archived: true }],
  ['GET', '/api/v1/admin/room-approvals'],
  ['GET', '/api/v1/users/me/room-pin'],
  ['GET', '/api/v1/admin/rooms/r1/door'],
  ['POST', '/api/v1/admin/room-tablets', { roomId: 'r1', name: 'Door' }],
  ['GET', '/api/v1/door/week'],
  ['GET', '/api/v1/door-requests/aaaaaaaaaaaaaaaaaaaaaaaa'],
  ['GET', '/api/v1/door/status'],
  ['POST', '/api/v1/door/pair', { code: 'ABCD-1234', appVersion: 'web' }],
  ['POST', '/api/v1/door/heartbeat', { battery: 50, appVersion: 'web' }],
  ['GET', '/api/v1/reports/rooms/usage'],
];

describe('Meeting rooms off — the API (Dec 2026)', () => {
  it('on (the default): /config says so and the rooms addresses answer as usual', async () => {
    const { app } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.roomsEnabled).toBe(true);
    const res = await app.inject({ method: 'GET', url: '/api/v1/rooms', headers: await as('u1') });
    expect(res.statusCode).toBe(200);
  });

  it('off: every rooms address is 404 ROOMS_OFF — for administrators too, signed out too — and nothing reaches the rooms', async () => {
    const { app, calls, setRooms, told } = await makeApp();
    await setRooms(false);
    expect(told).toEqual([['rooms.enabled', false]]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.roomsEnabled).toBe(false);
    for (const headers of [await as('a1', ['ADMIN']), await as('u1'), { 'x-door-token': 'tok' }, {}]) {
      for (const [method, url, payload] of ROOM_URLS) {
        const res = await app.inject({ method: method as 'GET', url, headers, ...(payload ? { payload: payload as object } : {}) });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
        expect(res.json(), `${method} ${url}`).toEqual({ error: { code: 'ROOMS_OFF', message: 'Meeting rooms are turned off.' } });
      }
    }
    expect(calls).toEqual([]);
  });

  // 1.34.1 (review 7 Dec 2026, row 43): a door tablet can still be taken out of use while rooms are off.
  it('off: Leave kiosk mode and Unpair at the screen, and the website’s door screens (list, new code, turn off) still work', async () => {
    const { app, calls, setRooms } = await makeApp();
    await setRooms(false);
    calls.length = 0;
    const admin = await as('a1', ['ADMIN']);
    const open: Array<[string, string, Record<string, string>, unknown?]> = [
      ['POST', '/api/v1/door/unlock', {}, { code: 'ABCD-1234' }],
      ['POST', '/api/v1/door/unpair', { 'x-door-token': 'tok' }, { code: 'ABCD-1234' }],
      ['GET', '/api/v1/admin/room-tablets', admin],
      ['GET', '/api/v1/admin/room-tablets?roomId=r1', admin],
      ['POST', '/api/v1/admin/room-tablets/t1/code', admin],
      ['DELETE', '/api/v1/admin/room-tablets/t1', admin],
    ];
    for (const [method, url, headers, payload] of open) {
      const res = await app.inject({ method: method as 'GET', url, headers, ...(payload ? { payload: payload as object } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBeLessThan(300);
    }
    expect(calls).toEqual(['door.checkAdminCode', 'door.unpairSelf', 'door.listTablets', 'door.listTablets', 'door.newPairingCode', 'door.revokeTablet']);
    // Adding a screen, or anything else of the door screens, stays off.
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/room-tablets', headers: admin, payload: { roomId: 'r1', name: 'Door' } })).statusCode).toBe(404);
  });

  it('on again: the same addresses work', async () => {
    const { app, setRooms } = await makeApp();
    await setRooms(false);
    await setRooms(true);
    expect((await app.inject({ method: 'GET', url: '/api/v1/rooms', headers: await as('u1') })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/rooms', headers: await as('a1', ['ADMIN']) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.roomsEnabled).toBe(true);
  });

  it('off: a meeting page shows no room (the meeting keeps it, and its place in words)', async () => {
    const { app, calls, meetings, meetingId, setRooms } = await makeApp();
    const on = (await app.inject({ method: 'GET', url: `/api/v1/meetings/${meetingId}`, headers: await as('boss') })).json().data;
    expect(on.room).toMatchObject({ id: 'r1' });
    await setRooms(false);
    calls.length = 0;
    const off = (await app.inject({ method: 'GET', url: `/api/v1/meetings/${meetingId}`, headers: await as('boss') })).json().data;
    expect(off.room ?? null).toBeNull();
    expect(off.roomBooking ?? null).toBeNull();
    expect(off.location).toBe('Room 1 · HQ');
    expect(calls).toEqual([]);
    expect(meetings.rows.get(meetingId)?.roomId).toBe('r1');
  });

  it('off: editing a meeting leaves its room as it is (a room sent is ignored, not cleared), and no booking is touched', async () => {
    const { app, calls, meetings, meetingId, setRooms } = await makeApp();
    await setRooms(false);
    calls.length = 0;
    const h = await as('boss');
    // A new time, a cleared room, private off: the time changes; the room and private stay.
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${meetingId}`, headers: h, payload: { startAt: '2027-01-12T08:00:00Z', endAt: '2027-01-12T09:00:00Z', roomId: null, roomPrivate: false } });
    expect(res.statusCode).toBe(200);
    const row = meetings.rows.get(meetingId)!;
    expect(row.roomId).toBe('r1');
    expect(row.roomPrivate).toBe(true);
    expect(row.startAt.toISOString()).toBe('2027-01-12T08:00:00.000Z');
    // Cancelling and deleting while off don't reach the rooms either.
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${meetingId}/cancel`, headers: h })).statusCode).toBe(200);
    expect(calls).toEqual([]);
  });

  it('off: a new meeting with a room is saved without one (the place in words stays)', async () => {
    const { app, calls, meetings, setRooms } = await makeApp();
    await setRooms(false);
    calls.length = 0;
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'Design review', startAt: '2027-01-13T06:00:00Z', endAt: '2027-01-13T07:00:00Z', roomId: 'r1', roomPrivate: true, location: 'Head office', fromBookingId: 'b1' } });
    expect(res.statusCode).toBe(201);
    const row = meetings.rows.get(res.json().data.id)!;
    expect(row.roomId ?? null).toBeNull();
    expect(row.roomPrivate ?? false).toBe(false);
    expect(row.location).toBe('Head office');
    expect(calls).toEqual([]);
  });
});
