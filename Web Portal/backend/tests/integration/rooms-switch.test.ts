import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { buildApp } from '../../src/app';
import { createTokenService } from '../../src/modules/auth/token-service';
import { createAuthService } from '../../src/modules/auth/auth-service';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { createDoor } from '../../src/modules/rooms/room-door';
import { DOOR_TOKEN_HEADER } from '../../src/modules/rooms/room-routes';
import { createRoomReports } from '../../src/modules/rooms/room-reports';
import { createRoomsSwitch, ROOMS_SETTING_KEY, whileRoomsOn } from '../../src/modules/rooms/rooms-switch';
import { createSettingsService } from '../../src/modules/settings/settings-service';
import { createPrismaSettingsRepository } from '../../src/modules/settings/prisma-settings-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Owner, Dec 2026: System Settings → "Meeting rooms: On/Off". Off: every rooms address answers 404 ROOMS_OFF (for
// administrators too) and the minute sweep waits. On again: buildings, rooms, bookings, photos, door screens and PINs
// exactly as they were — nothing deleted or changed.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RSW');
let clock = new Date('2027-01-12T05:00:00Z');
const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async () => null, now: () => clock });
const door = createDoor({ prisma, rooms, pinKey: 'test-pin-key', appUrl: 'http://localhost:4812', now: () => clock });
const settingsService = createSettingsService({ settings: createPrismaSettingsRepository(prisma) });
// No cache: each request reads the setting (the server keeps it a few seconds, and a saved change counts at once).
const roomsSwitch = createRoomsSwitch(() => settingsService.roomsEnabled(), { ttlMs: 0 });

const tokenService = createTokenService({
  accessSecret: 'rsw-access',
  refreshSecret: 'rsw-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

let contoso: Company;
let admin: RoomViewer;
let omar: RoomViewer;
let roomId = '';
let buildingId = '';
let doorToken = '';
let settingBefore: unknown;

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RSW' } } } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rsw.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.roomPin.deleteMany({ where: { userId: { in: people } } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RSW' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RSW' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RSW' } } });
  await w.clean();
}

/** Everything the rooms keep, for this file's company: compared before and after the off period. */
async function snapshot() {
  const roomIds = (await prisma.room.findMany({ where: { companyId: contoso.id }, select: { id: true } })).map((r) => r.id);
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rsw.test' } }, select: { id: true } })).map((u) => u.id);
  return {
    buildings: await prisma.building.findMany({ where: { companyId: contoso.id }, include: { companies: true }, orderBy: { id: 'asc' } }),
    rooms: await prisma.room.findMany({ where: { id: { in: roomIds } }, orderBy: { id: 'asc' } }),
    bookings: await prisma.roomBooking.findMany({ where: { roomId: { in: roomIds } }, orderBy: { id: 'asc' } }),
    photos: await prisma.roomPhoto.findMany({ where: { roomId: { in: roomIds } }, orderBy: { id: 'asc' } }),
    tablets: await prisma.roomTablet.findMany({ where: { roomId: { in: roomIds } }, orderBy: { id: 'asc' } }),
    pins: await prisma.roomPin.findMany({ where: { userId: { in: people } }, orderBy: { userId: 'asc' } }),
    meetings: await prisma.meeting.findMany({ where: { organizerId: { in: people } }, select: { id: true, roomId: true, roomPrivate: true, location: true, status: true }, orderBy: { id: 'asc' } }),
  };
}

async function makeApp() {
  return buildApp({
    authService,
    tokenService,
    rooms,
    roomDoor: door,
    roomReports: createRoomReports({ prisma, timeZone: 'Asia/Muscat' }),
    roomTimeZone: 'Asia/Muscat',
    settingsService,
    roomsEnabled: () => roomsSwitch.enabled(),
    onSettingChanged: (key, value) => {
      if (key === ROOMS_SETTING_KEY) roomsSwitch.changed(value !== false);
    },
  });
}
const as = async (v: RoomViewer) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id: v.id, roles: v.roles })).accessToken}` });

beforeAll(async () => {
  settingBefore = (await prisma.systemSetting.findUnique({ where: { key: ROOMS_SETTING_KEY } }))?.value;
  await cleanAll();
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RSWC${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' });
  buildingId = hq.id;
  const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 1', capacity: 8, equipment: ['Screen'], doorCheckIn: true, checkInGrace: 10 });
  roomId = r.id;
  await prisma.roomPhoto.create({ data: { roomId, url: '/uploads/rsw/room1.jpg', alt: 'Room 1', position: 0 } });
  const m = await prisma.meeting.create({ data: { title: 'Site review', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: at('06:00'), endAt: at('07:00'), roomId, roomPrivate: true, location: 'Room 1 · HQ' } });
  await rooms.reconcile([m.id]);
  await rooms.book(omar, { roomId, startAt: at('09:00'), endAt: at('10:00'), title: 'Catch-up' });
  await door.setPin(omar.id, '482915');
  const { code } = await door.createTablet(admin, { roomId, name: 'Door' });
  doorToken = (await door.pair(code)).token;
});
afterAll(async () => {
  // The site's own switch as it was before this file.
  if (settingBefore === undefined) await prisma.systemSetting.deleteMany({ where: { key: ROOMS_SETTING_KEY } });
  else await prisma.systemSetting.update({ where: { key: ROOMS_SETTING_KEY }, data: { value: settingBefore as never } });
  await cleanAll();
  await prisma.$disconnect();
});

describe('Meeting rooms on/off (Dec 2026)', () => {
  it('off → every rooms address is 404 ROOMS_OFF for an administrator, staff and the door; the sweep waits; on again → everything exactly as it was', async () => {
    const app = await makeApp();
    // On (the default): the rooms answer.
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/rooms', headers: await as(admin) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/status', headers: { [DOOR_TOKEN_HEADER]: doorToken } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.roomsEnabled).toBe(true);

    const before = await snapshot();
    expect(before.rooms).toHaveLength(1);
    expect(before.bookings).toHaveLength(2);
    expect(before.photos).toHaveLength(1);
    expect(before.tablets).toHaveLength(1);
    expect(before.pins).toHaveLength(1);
    expect(before.meetings[0]).toMatchObject({ roomId, roomPrivate: true });

    // An administrator turns them off (System Settings).
    const off = await app.inject({ method: 'PUT', url: `/api/v1/system-settings/${ROOMS_SETTING_KEY}`, headers: await as(admin), payload: { value: false } });
    expect(off.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/config' })).json().data.roomsEnabled).toBe(false);
    // The switch itself stays reachable (the only way back).
    expect((await app.inject({ method: 'GET', url: '/api/v1/system-settings', headers: await as(admin) })).statusCode).toBe(200);

    const urls: Array<[string, string, Record<string, string>, unknown?]> = [
      ['GET', '/api/v1/rooms', await as(omar)],
      ['GET', `/api/v1/rooms/${roomId}`, await as(admin)],
      ['GET', '/api/v1/rooms/day?date=2027-01-12', await as(admin)],
      ['GET', '/api/v1/room-bookings/mine', await as(omar)],
      ['POST', '/api/v1/room-bookings', await as(admin), { roomId, startAt: at('11:00').toISOString(), endAt: at('12:00').toISOString(), title: 'X' }],
      ['GET', '/api/v1/admin/buildings', await as(admin)],
      ['DELETE', `/api/v1/admin/buildings/${buildingId}`, await as(admin)],
      ['GET', '/api/v1/admin/rooms', await as(admin)],
      ['PATCH', `/api/v1/admin/rooms/${roomId}`, await as(admin), { archived: true }],
      ['GET', '/api/v1/admin/room-approvals', await as(admin)],
      ['GET', '/api/v1/users/me/room-pin', await as(omar)],
      ['DELETE', '/api/v1/users/me/room-pin', await as(omar)],
      ['GET', '/api/v1/reports/rooms/usage', await as(admin)],
      ['GET', '/api/v1/door/status', { [DOOR_TOKEN_HEADER]: doorToken }],
      ['POST', '/api/v1/door/actions', { [DOOR_TOKEN_HEADER]: doorToken }, { action: 'BOOK_NOW', minutes: 30 }],
    ];
    for (const [method, url, headers, payload] of urls) {
      const res = await app.inject({ method: method as 'GET', url, headers, ...(payload ? { payload: payload as object } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json().error, `${method} ${url}`).toEqual({ code: 'ROOMS_OFF', message: 'Meeting rooms are turned off.' });
    }
    // 1.34.1 (review 7 Dec 2026, row 43): the door screens' list still answers (to unpair or turn one off); a wrong
    // code at the screen is checked (not ROOMS_OFF) and changes nothing.
    const screens = await app.inject({ method: 'GET', url: `/api/v1/admin/room-tablets?roomId=${roomId}`, headers: await as(admin) });
    expect(screens.statusCode).toBe(200);
    expect(screens.json().data).toHaveLength(1);
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/door/unpair', headers: { [DOOR_TOKEN_HEADER]: doorToken }, payload: { code: 'ZZZZ-9999' } });
    expect(wrong.json().error?.code).toBe('PAIRING_CODE');

    // The minute sweep waits: nobody checked in to the 06:00 meeting by 06:11, but no booking is released while off.
    clock = at('06:30');
    await whileRoomsOn(roomsSwitch, () => door.sweep())();
    expect(await snapshot()).toEqual(before);

    // On again: everything exactly as it was, and the rooms answer once more.
    const on = await app.inject({ method: 'PUT', url: `/api/v1/system-settings/${ROOMS_SETTING_KEY}`, headers: await as(admin), payload: { value: true } });
    expect(on.statusCode).toBe(200);
    expect(await snapshot()).toEqual(before);
    const list = await app.inject({ method: 'GET', url: '/api/v1/admin/rooms', headers: await as(admin) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.map((r: { id: string; name: string }) => [r.id, r.name])).toEqual([[roomId, 'Room 1']]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/door/status', headers: { [DOOR_TOKEN_HEADER]: doorToken } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/room-pin', headers: await as(omar) })).json().data).toMatchObject({ isDefault: false });

    // And the sweep runs again (from now on, as usual). 1.34.1: the 06:00 meeting's check-in time ended at 06:10,
    // while the rooms were off and the door answered 404 — nobody could check in, so its booking is not released.
    await whileRoomsOn(roomsSwitch, () => door.sweep())();
    expect((await door.sweep()).released).toBe(0);
    const meetingBooking = (await prisma.roomBooking.findMany({ where: { roomId, meetingId: { not: null } } }))[0];
    expect(meetingBooking?.status).toBe('CONFIRMED');
    await app.close();
  });
});
