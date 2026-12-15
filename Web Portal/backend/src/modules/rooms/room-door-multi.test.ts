import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createDoor, PIN_LOCK_MS, PIN_TRIES } from './room-door';
import type { Rooms } from './rooms';

// Several doors per room (owner, Dec 2026: "One meeting room can have multiple doors, so multiple screens can be
// installed"). A small in-memory stand-in for the database with several screens: each screen knows its own name, a
// Book now remembers its door, each step says which door, wrong PINs for a person count across the room's doors,
// only one End early counts, and screen names are unique within a room.

const tick = () => new Promise((r) => setTimeout(r, 0));
const HOLDING = ['PENDING', 'CONFIRMED', 'CHECKED_IN'];

interface Tablet {
  id: string;
  roomId: string;
  name: string;
  createdById: string;
  revokedAt: Date | null;
  tokenHash: string | null;
  pairedAt: Date | null;
  lastSeenAt: Date | null;
  pairingCodeHash: string | null;
  pairingExpiresAt: Date | null;
  pinFailures: number;
  pinLockedUntil: Date | null;
  battery: number | null;
  appVersion: string | null;
}
interface Booking {
  id: string;
  roomId: string;
  organizerId: string;
  createdById: string;
  meetingId: string | null;
  title: string | null;
  startAt: Date;
  endAt: Date;
  status: string;
  private: boolean;
  atDoor: boolean;
  doorTabletId?: string | null;
  freedAt?: Date | null;
  meeting: { title: string; organizerId: string; createdById: string; projectId: string | null; company: null; attendees: Array<{ userId: string; response: string }> } | null;
}

function world(opts: { identify?: 'PIN' | 'ANYONE'; bookings?: Booking[] } = {}) {
  let NOW = new Date('2027-01-12T06:05:00Z');
  const users = [
    { id: 'org', firstName: 'Omar', lastName: 'Haddad', roles: ['EMPLOYEE'] },
    { id: 'sara', firstName: 'Sara', lastName: 'Nasser', roles: ['EMPLOYEE'] },
    { id: 'adm', firstName: 'Ali', lastName: 'Admin', roles: ['ADMIN'] },
  ];
  const user = (id: string) => users.find((u) => u.id === id);
  const tablet = (id: string, name: string, roomId = 'r1'): Tablet => ({
    id, roomId, name, createdById: 'adm', revokedAt: null, tokenHash: `tok-${id}`, pairedAt: NOW, lastSeenAt: NOW,
    pairingCodeHash: null, pairingExpiresAt: null, pinFailures: 0, pinLockedUntil: null, battery: null, appVersion: null,
  });
  const tablets: Tablet[] = [tablet('north', 'North door'), tablet('south', 'South door'), tablet('other', 'North door', 'r2')];
  const meetingBooking: Booking = {
    id: 'b1', roomId: 'r1', organizerId: 'org', createdById: 'org', meetingId: 'm1', title: null,
    startAt: new Date('2027-01-12T06:00:00Z'), endAt: new Date('2027-01-12T07:00:00Z'), status: 'CHECKED_IN', private: false, atDoor: false,
    meeting: { title: 'Weekly site review', organizerId: 'org', createdById: 'org', projectId: null, company: null, attendees: [{ userId: 'sara', response: 'ACCEPTED' }] },
  };
  const bookings: Booking[] = opts.bookings ?? [meetingBooking];
  const audit: Array<{ action: string; newValue: Record<string, unknown> }> = [];
  const history: Array<{ action: string; newValue: Record<string, unknown> }> = [];
  const room = (id: string) => ({
    id, companyId: 'home', name: id === 'r1' ? 'Big Hall' : 'Small Hall', building: { name: 'HQ', timeZone: 'UTC', allCompanies: true, companies: [] },
    companyLimit: null, whoMayBook: 'all', colour: null, capacity: 40, checkInGrace: 10, doorCheckIn: true, doorBookNow: true, doorEndEarly: true,
    doorExtend: true, doorIdentify: opts.identify ?? 'ANYONE', needsApproval: false, bookable: true, archivedAt: null, bufferMinutes: 0, privateAllowed: true,
  });
  const find = (where: { id?: string; tokenHash?: string; pairingCodeHash?: string }) =>
    tablets.find((t) => (where.id && t.id === where.id) || (where.tokenHash && t.tokenHash === where.tokenHash) || (where.pairingCodeHash && t.pairingCodeHash === where.pairingCodeHash));
  const matchesTablet = (t: Tablet, where: Record<string, unknown> = {}) =>
    (!('roomId' in where) || t.roomId === where.roomId) &&
    (!('revokedAt' in where) || (where.revokedAt === null ? t.revokedAt === null : true)) &&
    (!('pairedAt' in where) || t.pairedAt !== null) &&
    (!('id' in where) || (typeof where.id === 'object' && where.id && 'not' in (where.id as object) ? t.id !== (where.id as { not: string }).not : t.id === where.id));
  let txQueue: Promise<unknown> = Promise.resolve();
  let made = 0;
  const prisma = {
    roomTablet: {
      async findUnique({ where }: { where: { id?: string; tokenHash?: string; pairingCodeHash?: string } }) {
        await tick();
        const t = find(where);
        return t ? { ...t } : null;
      },
      async findMany({ where }: { where?: Record<string, unknown> }) {
        await tick();
        return tablets.filter((t) => matchesTablet(t, where)).map((t) => ({ ...t, room: { ...room(t.roomId) } }));
      },
      async count({ where }: { where?: Record<string, unknown> }) {
        await tick();
        return tablets.filter((t) => matchesTablet(t, where)).length;
      },
      async create({ data }: { data: Partial<Tablet> & { roomId: string; name: string } }) {
        await tick();
        const t = { ...tablet(`t${tablets.length + 1}`, data.name, data.roomId), ...data, pairedAt: null, tokenHash: null };
        tablets.push(t);
        return { ...t };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<Tablet> }) {
        await tick();
        const t = find(where)!;
        Object.assign(t, data);
        return { ...t };
      },
      async updateMany({ where, data }: { where: { id: string }; data: Partial<Tablet> }) {
        await tick();
        const t = find(where);
        if (!t) return { count: 0 };
        Object.assign(t, data);
        return { count: 1 };
      },
    },
    roomPin: { async findUnique() { await tick(); return null; } },
    roomBooking: {
      async findMany({ where }: { where: { roomId: string } }) {
        await tick();
        return bookings
          .filter((b) => b.roomId === where.roomId && HOLDING.includes(b.status))
          .map((b) => ({ ...b, organizer: { firstName: user(b.organizerId)!.firstName, lastName: user(b.organizerId)!.lastName, primaryCompany: null, companies: [] }, company: null, project: null }));
      },
      async updateMany({ where, data }: { where: { id: string; status?: string | { in: string[] }; endAt?: Date }; data: Partial<Booking> }) {
        await tick();
        const b = bookings.find((x) => x.id === where.id);
        if (!b) return { count: 0 };
        const st = where.status;
        if (typeof st === 'string' && b.status !== st) return { count: 0 };
        if (st && typeof st === 'object' && !st.in.includes(b.status)) return { count: 0 };
        if (where.endAt && b.endAt.getTime() !== where.endAt.getTime()) return { count: 0 };
        Object.assign(b, data);
        return { count: 1 };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<Booking> }) {
        await tick();
        Object.assign(bookings.find((b) => b.id === where.id)!, data);
        return {};
      },
      async create({ data }: { data: Booking }) {
        await tick();
        const b = { ...data, id: `new${++made}`, meetingId: null, meeting: null, private: false };
        bookings.push(b);
        return b;
      },
    },
    user: {
      async findMany(args: { where: { id?: { in: string[] } } }) {
        await tick();
        return users.filter((u) => !args.where.id || args.where.id.in.includes(u.id));
      },
      async count({ where }: { where: { id: string } }) { await tick(); return user(where.id) ? 1 : 0; },
    },
    project: { async findMany() { return []; } },
    company: { async findUnique() { return null; } },
    meeting: { async updateMany() { return { count: 1 }; }, async update() { return {}; } },
    auditLog: { async create({ data }: { data: { action: string; newValue: Record<string, unknown> } }) { audit.push({ action: data.action, newValue: data.newValue }); return {}; } },
    systemSetting: { async findUnique() { return null; } },
    async $transaction(fn: (tx: unknown) => Promise<unknown>) {
      const run = txQueue.then(() => fn(prisma));
      txQueue = run.catch(() => undefined);
      return run;
    },
    // The door's only raw query: one screen's PIN counter and lock, read under its row lock (the id is the value).
    async $queryRaw(_s: TemplateStringsArray, id: string) {
      await tick();
      const t = find({ id })!;
      return [{ pinFailures: t.pinFailures, pinLockedUntil: t.pinLockedUntil }];
    },
  };
  const rooms = {
    async loadRoom(id: string) {
      if (id !== 'r1' && id !== 'r2') throw new Error('no room');
      return room(id);
    },
    tzOf: () => 'UTC',
    rulesOf: () => ({ name: 'Big Hall', openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null }),
    async rolesOf(id: string) { return user(id)?.roles ?? []; },
    async mayBook() { return true; },
    changed() {},
    async holdSlot() {},
  } as unknown as Rooms;
  const door = createDoor({
    prisma: prisma as unknown as PrismaClient,
    rooms,
    pinKey: 'k',
    appUrl: 'https://example.test',
    now: () => NOW,
    history: async (e) => { history.push({ action: e.action, newValue: e.newValue as Record<string, unknown> }); },
  });
  const screen = (id: string) => {
    const t = find({ id })!;
    return { id: t.id, roomId: t.roomId, name: t.name, createdById: t.createdById };
  };
  const later = (ms: number) => { NOW = new Date(NOW.getTime() + ms); };
  return { door, tablets, bookings, meetingBooking, audit, history, screen, later, find };
}

const codeOf = (p: Promise<unknown>) => p.then(() => 'OK', (e: { code?: string }) => e.code ?? String(e));
const admin = { id: 'adm', roles: ['ADMIN'] };

describe('(a) each screen knows which door it is', () => {
  it('the status names the screen and how many screens the room has', async () => {
    const w = world();
    const s = await w.door.status(w.screen('south'));
    expect(s.screen).toEqual({ name: 'South door', count: 2 });
  });

  it('a turned-off or unpaired screen is not counted', async () => {
    const w = world();
    w.find({ id: 'south' })!.revokedAt = new Date();
    expect((await w.door.status(w.screen('north'))).screen).toEqual({ name: 'North door', count: 1 });
  });

  it('the administrator’s preview is no screen', async () => {
    const w = world();
    expect((await w.door.preview(admin, 'r1')).screen).toBeNull();
  });
});

describe('(b) which door did what', () => {
  it('Book now remembers the screen it was made at', async () => {
    const w = world({ bookings: [] });
    await w.door.act(w.screen('south'), { action: 'BOOK_NOW', minutes: 30 });
    expect(w.bookings[0]).toMatchObject({ atDoor: true, doorTabletId: 'south' });
  });

  it('check in, extend and end early say the door in the history', async () => {
    const w = world();
    w.meetingBooking.status = 'CONFIRMED';
    await w.door.act(w.screen('north'), { action: 'CHECK_IN' });
    await w.door.act(w.screen('south'), { action: 'EXTEND', minutes: 15 });
    await w.door.act(w.screen('north'), { action: 'END_EARLY' });
    expect(w.history.map((h) => [h.action, h.newValue.screen])).toEqual([
      ['room.checked_in', 'North door'],
      ['room.extended', 'South door'],
      ['room.ended_early', 'North door'],
    ]);
  });

  it('a booking without a meeting: the audit entry says the door', async () => {
    const w = world({ bookings: [] });
    await w.door.act(w.screen('south'), { action: 'BOOK_NOW', minutes: 30 });
    await w.door.act(w.screen('north'), { action: 'END_EARLY' });
    expect(w.audit.find((a) => a.action === 'room.ended_early')?.newValue.screen).toBe('North door');
  });
});

describe('(c) wrong PINs for a person count across all the room’s doors', () => {
  it('tries at two doors add up: the person is locked at every door of the room', async () => {
    const w = world({ identify: 'PIN' });
    for (let i = 0; i < 3; i++) expect(await codeOf(w.door.act(w.screen('north'), { action: 'END_EARLY', userId: 'sara', pin: '9999' }))).toBe('WRONG_PIN');
    expect(await codeOf(w.door.act(w.screen('south'), { action: 'END_EARLY', userId: 'sara', pin: '9999' }))).toBe('WRONG_PIN');
    expect(await codeOf(w.door.act(w.screen('south'), { action: 'END_EARLY', userId: 'sara', pin: '9999' }))).toBe('PIN_LOCKED');
    // Even her right PIN, at either door.
    expect(await codeOf(w.door.act(w.screen('north'), { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('PIN_LOCKED');
    expect(await codeOf(w.door.act(w.screen('south'), { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('PIN_LOCKED');
  });

  it('others still use the doors; the person may try again after the lock', async () => {
    const w = world({ identify: 'PIN' });
    for (let i = 0; i < PIN_TRIES; i++) await codeOf(w.door.act(w.screen(i % 2 ? 'south' : 'north'), { action: 'END_EARLY', userId: 'sara', pin: '9999' }));
    expect(await codeOf(w.door.act(w.screen('south'), { action: 'EXTEND', minutes: 15, userId: 'org', pin: '1234' }))).toBe('OK');
    w.later(PIN_LOCK_MS + 1_000);
    expect(await codeOf(w.door.act(w.screen('north'), { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('OK');
  });

  it('another room’s doors are not affected', async () => {
    const w = world({ identify: 'PIN' });
    w.bookings.push({ ...w.meetingBooking, id: 'b2', roomId: 'r2', meetingId: 'm2' });
    for (let i = 0; i < PIN_TRIES; i++) await codeOf(w.door.act(w.screen('north'), { action: 'END_EARLY', userId: 'sara', pin: '9999' }));
    expect(await codeOf(w.door.act(w.screen('other'), { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('OK');
  });

  it('the per-screen limit stays: five wrong PINs at one door lock that door for everyone', async () => {
    const w = world({ identify: 'PIN' });
    for (let i = 0; i < PIN_TRIES; i++) await codeOf(w.door.act(w.screen('north'), { action: 'END_EARLY', userId: i % 2 ? 'sara' : 'org', pin: '9999' }));
    expect(w.find({ id: 'north' })!.pinLockedUntil).not.toBeNull();
    expect(await codeOf(w.door.act(w.screen('north'), { action: 'END_EARLY', userId: 'org', pin: '1234' }))).toBe('PIN_LOCKED');
    expect(await codeOf(w.door.act(w.screen('south'), { action: 'END_EARLY', userId: 'org', pin: '1234' }))).toBe('OK');
  });
});

describe('(d) two doors pressing at once: only one counts', () => {
  it('End early at both doors: one ends it, the other is told plainly', async () => {
    const w = world();
    const results = await Promise.allSettled([
      w.door.act(w.screen('north'), { action: 'END_EARLY' }),
      w.door.act(w.screen('south'), { action: 'END_EARLY' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ code: 'ALREADY_ENDED', message: 'This meeting already ended.' });
    expect(w.history.filter((h) => h.action === 'room.ended_early')).toHaveLength(1);
  });

  it('Extend at both doors: it is made longer once', async () => {
    const w = world();
    const results = await Promise.allSettled([
      w.door.act(w.screen('north'), { action: 'EXTEND', minutes: 15 }),
      w.door.act(w.screen('south'), { action: 'EXTEND', minutes: 15 }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'ALREADY_CHANGED' });
    expect(w.meetingBooking.endAt.toISOString()).toBe('2027-01-12T07:15:00.000Z');
    expect(w.history.filter((h) => h.action === 'room.extended')).toHaveLength(1);
  });
});

describe('(e)/(f) screen names: unique within a room, and renaming', () => {
  it('a name already used in the room is refused, whatever its capitals', async () => {
    const w = world();
    await expect(w.door.createTablet(admin, { roomId: 'r1', name: '  north DOOR ' })).rejects.toThrow('This room already has a door screen called “North door”. Give this one another name.');
  });

  it('the same name in another room, or a turned-off screen’s name, is fine', async () => {
    const w = world();
    w.find({ id: 'south' })!.revokedAt = new Date();
    expect(await codeOf(w.door.createTablet(admin, { roomId: 'r1', name: 'South door' }))).toBe('OK');
    expect(await codeOf(w.door.createTablet(admin, { roomId: 'r2', name: 'East door' }))).toBe('OK');
  });

  it('rename: a new name, unique in the room (its own name in other capitals is fine)', async () => {
    const w = world();
    const row = await w.door.renameTablet(admin, 'south', { name: 'Garden door' });
    expect(row).toMatchObject({ id: 'south', name: 'Garden door' });
    await expect(w.door.renameTablet(admin, 'south', { name: 'North Door' })).rejects.toThrow('This room already has a door screen called “North door”.');
    expect(await codeOf(w.door.renameTablet(admin, 'south', { name: 'GARDEN DOOR' }))).toBe('OK');
    await expect(w.door.renameTablet(admin, 'south', { name: '   ' })).rejects.toThrow('Give the door screen a name.');
  });

  it('only administrators rename', async () => {
    const w = world();
    expect(await codeOf(w.door.renameTablet({ id: 'sara', roles: ['EMPLOYEE'] }, 'south', { name: 'X' }))).toBe('FORBIDDEN');
  });
});
