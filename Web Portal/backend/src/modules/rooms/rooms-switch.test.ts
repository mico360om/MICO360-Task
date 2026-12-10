import { describe, it, expect } from 'vitest';
import { createRoomsSwitch, isOpenWhenRoomsOff, isRoomsPath, RoomsOffError, ROOMS_OFF_CODE, ROOMS_OFF_MESSAGE, whileRoomsOn } from './rooms-switch';

// Owner, Dec 2026: System Settings → "Meeting rooms: On/Off". When off, every rooms address answers
// 404 ROOMS_OFF (administrators too); the switch's own settings address never does.
describe('rooms switch — which addresses are rooms addresses', () => {
  const rooms = [
    '/api/v1/rooms',
    '/api/v1/rooms?x=1',
    '/api/v1/rooms/availability?startAt=a&endAt=b',
    '/api/v1/rooms/day?date=2027-01-12',
    '/api/v1/rooms/r1',
    '/api/v1/room-bookings',
    '/api/v1/room-bookings/mine',
    '/api/v1/room-bookings/b1',
    '/api/v1/admin/buildings',
    '/api/v1/admin/buildings/bd1',
    '/api/v1/admin/rooms',
    '/api/v1/admin/rooms/r1/photos',
    '/api/v1/admin/rooms/r1/plan',
    '/api/v1/admin/rooms/r1/door',
    '/api/v1/admin/room-approvals',
    '/api/v1/admin/room-approvals/decide',
    '/api/v1/admin/room-tablets',
    '/api/v1/admin/room-tablets/t1/code',
    '/api/v1/users/me/room-pin',
    '/api/v1/door-requests/abc',
    '/api/v1/door-requests/abc/confirm',
    '/api/v1/door/pair',
    '/api/v1/door/status',
    '/api/v1/door/qr/abc',
    '/api/v1/reports/rooms/usage',
    '/api/v1/reports/rooms/usage.xlsx?from=a',
    // Door-screen templates (another lane): any /admin/door… address is a rooms address too.
    '/api/v1/admin/door-templates',
    '/api/v1/buildings',
  ];
  const others = [
    '/api/v1/config',
    '/api/v1/system-settings',
    '/api/v1/system-settings/rooms.enabled',
    '/api/v1/meetings',
    '/api/v1/meetings/m1',
    '/api/v1/reports/overview',
    '/api/v1/users/me',
    '/api/v1/users/me/preferences',
    '/api/v1/roomsx',
    '/api/v1/doors',
    '/api/v1/admin/users',
    '/rooms',
    '/door',
    '/uploads/rooms/a.jpg',
  ];
  it.each(rooms)('%s is a rooms address', (url) => expect(isRoomsPath(url)).toBe(true));
  it.each(others)('%s is not', (url) => expect(isRoomsPath(url)).toBe(false));
});

// 1.34.1 (review 7 Dec 2026, row 43): taking a door tablet out of use works while rooms are off.
describe('rooms switch — what still works while off', () => {
  it.each([
    ['POST', '/api/v1/door/unlock'],
    ['POST', '/api/v1/door/unpair'],
    ['GET', '/api/v1/admin/room-tablets'],
    ['GET', '/api/v1/admin/room-tablets?roomId=r1'],
    ['POST', '/api/v1/admin/room-tablets/t1/code'],
    ['DELETE', '/api/v1/admin/room-tablets/t1'],
  ])('%s %s', (method, url) => expect(isOpenWhenRoomsOff(method, url)).toBe(true));
  it.each([
    ['GET', '/api/v1/door/unpair'],
    ['POST', '/api/v1/door/pair'],
    ['GET', '/api/v1/door/status'],
    ['POST', '/api/v1/door/actions'],
    ['POST', '/api/v1/admin/room-tablets'],
    ['DELETE', '/api/v1/admin/room-tablets/t1/code'],
    ['GET', '/api/v1/admin/room-tablets/t1/code'],
    ['DELETE', '/api/v1/room-bookings/b1'],
  ])('not %s %s', (method, url) => expect(isOpenWhenRoomsOff(method, url)).toBe(false));
});

describe('rooms switch — the error', () => {
  it('is a 404 with code ROOMS_OFF and plain words', () => {
    const e = new RoomsOffError();
    expect(e.status).toBe(404);
    expect(e.code).toBe(ROOMS_OFF_CODE);
    expect(ROOMS_OFF_CODE).toBe('ROOMS_OFF');
    expect(e.message).toBe(ROOMS_OFF_MESSAGE);
    expect(ROOMS_OFF_MESSAGE).toBe('Meeting rooms are turned off.');
  });
});

describe('rooms switch — reading the setting', () => {
  it('reads once, then keeps the answer for a short while', async () => {
    let reads = 0;
    let stored = false;
    let clock = 1000;
    const sw = createRoomsSwitch(async () => (reads++, stored), { ttlMs: 5000, now: () => clock });
    expect(await sw.enabled()).toBe(false);
    stored = true;
    expect(await sw.enabled()).toBe(false);
    expect(reads).toBe(1);
    clock += 5001;
    expect(await sw.enabled()).toBe(true);
    expect(reads).toBe(2);
  });

  it('a change made on this server counts at once', async () => {
    let stored = true;
    const sw = createRoomsSwitch(async () => stored);
    expect(await sw.enabled()).toBe(true);
    stored = false;
    sw.changed(false);
    expect(await sw.enabled()).toBe(false);
  });

  it('a failed read keeps the last answer; with none, rooms stay on (the default)', async () => {
    let fail = true;
    let clock = 0;
    const sw = createRoomsSwitch(async () => {
      if (fail) throw new Error('no database');
      return false;
    }, { ttlMs: 10, now: () => clock });
    expect(await sw.enabled()).toBe(true);
    fail = false;
    clock += 11;
    expect(await sw.enabled()).toBe(false);
    fail = true;
    clock += 11;
    expect(await sw.enabled()).toBe(false);
  });
});

describe('rooms switch — background jobs pause while off', () => {
  it('runs the job only when rooms are on', async () => {
    let on = false;
    const sw = createRoomsSwitch(async () => on, { ttlMs: 0 });
    const runs: number[] = [];
    const job = whileRoomsOn(sw, async () => void runs.push(1));
    await job();
    expect(runs).toEqual([]);
    on = true;
    await job();
    expect(runs).toEqual([1]);
  });
});
