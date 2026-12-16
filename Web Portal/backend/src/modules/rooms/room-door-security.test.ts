import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createDoor, PIN_TRIES } from './room-door';
import type { Rooms } from './rooms';

// Security review (Dec 2026) of the door screen: who may act on a booking at the door, the wrong-PIN lockout, private
// bookings when "private allowed" is turned off, and a screen that unpairs itself. A small in-memory stand-in for the
// database (only what the door reads and writes).

const NOW = new Date('2027-01-12T06:05:00Z');
const tick = () => new Promise((r) => setTimeout(r, 0));

interface User { id: string; firstName: string; lastName: string; roles: string[]; status?: string; jobTitle?: string | null }
interface Booking {
  id: string;
  organizerId: string;
  createdById: string;
  meetingId: string | null;
  title: string | null;
  startAt: Date;
  endAt: Date;
  status: string;
  private: boolean;
  atDoor: boolean;
  meeting: { title: string; organizerId: string; createdById: string; projectId: string | null; company: null; attendees: Array<{ userId: string; response: string }> } | null;
}

function world(opts: { privateAllowed?: boolean; showOrganizer?: boolean; users?: User[]; bookings?: Booking[] } = {}) {
  const users: User[] = opts.users ?? [
    { id: 'org', firstName: 'Omar', lastName: 'Haddad', roles: ['EMPLOYEE'] },
    { id: 'sara', firstName: 'Sara', lastName: 'Nasser', roles: ['EMPLOYEE'], jobTitle: 'Site engineer' },
    { id: 'gone', firstName: 'Gina', lastName: 'Declined', roles: ['EMPLOYEE'] },
    { id: 'adm', firstName: 'Ali', lastName: 'Admin', roles: ['ADMIN'] },
    { id: 'eve', firstName: 'Eve', lastName: 'Other', roles: ['EMPLOYEE'] },
  ];
  const meetingBooking: Booking = {
    id: 'b1',
    organizerId: 'org',
    createdById: 'org',
    meetingId: 'm1',
    title: null,
    startAt: new Date('2027-01-12T06:00:00Z'),
    endAt: new Date('2027-01-12T07:00:00Z'),
    status: 'CONFIRMED',
    private: false,
    atDoor: false,
    meeting: { title: 'Secret merger talks', organizerId: 'org', createdById: 'org', projectId: null, company: null, attendees: [{ userId: 'sara', response: 'ACCEPTED' }, { userId: 'gone', response: 'DECLINED' }] },
  };
  const bookings: Booking[] = opts.bookings ?? [meetingBooking];
  const tablet = {
    id: 't1',
    roomId: 'r1',
    name: 'Door',
    createdById: 'adm',
    revokedAt: null as Date | null,
    tokenHash: 'tok' as string | null,
    pairedAt: NOW as Date | null,
    offlineAlertedAt: null as Date | null,
    pairingCodeHash: null as string | null,
    pairingExpiresAt: null as Date | null,
    pinFailures: 0,
    pinLockedUntil: null as Date | null,
  };
  const room = {
    id: 'r1',
    companyId: 'home',
    name: 'Room 1',
    building: { name: 'HQ', timeZone: 'UTC', allCompanies: true, companies: [] },
    companyLimit: null,
    whoMayBook: 'all',
    colour: null,
    capacity: 8,
    checkInGrace: 10,
    doorCheckIn: true,
    doorBookNow: false,
    doorEndEarly: true,
    doorExtend: false,
    doorIdentify: 'PIN',
    needsApproval: false,
    bookable: true,
    archivedAt: null,
    bufferMinutes: 0,
    privateAllowed: opts.privateAllowed ?? true,
    doorShowOrganizer: opts.showOrganizer ?? true,
  };
  const user = (id: string) => users.find((u) => u.id === id);
  const applyTablet = (data: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'increment' in (v as object)) (tablet as Record<string, unknown>)[k] = ((tablet as Record<string, unknown>)[k] as number) + (v as { increment: number }).increment;
      else if (v && typeof v === 'object' && 'decrement' in (v as object)) (tablet as Record<string, unknown>)[k] = ((tablet as Record<string, unknown>)[k] as number) - (v as { decrement: number }).decrement;
      else (tablet as Record<string, unknown>)[k] = v;
    }
  };
  const revoked: string[] = [];
  let txQueue: Promise<unknown> = Promise.resolve();
  const staffQueries: unknown[] = [];
  const prisma = {
    roomTablet: {
      // Several doors per room (Dec 2026): the status counts the room’s screens (this one).
      async count() { await tick(); return 1; },
      async findUnique({ where }: { where: { id?: string; pairingCodeHash?: string; tokenHash?: string } }) {
        await tick();
        const hit = (where.id && where.id === tablet.id) || (where.pairingCodeHash && where.pairingCodeHash === tablet.pairingCodeHash) || (where.tokenHash && where.tokenHash === tablet.tokenHash);
        return hit ? { ...tablet } : null;
      },
      async update({ data }: { where: unknown; data: Record<string, unknown> }) {
        await tick();
        applyTablet(data);
        return { ...tablet };
      },
      async updateMany({ where, data }: { where: { id: string; pairingCodeHash?: string | null }; data: Record<string, unknown> }) {
        await tick();
        if (where.id !== tablet.id || ('pairingCodeHash' in where && where.pairingCodeHash !== tablet.pairingCodeHash)) return { count: 0 };
        applyTablet(data);
        return { count: 1 };
      },
    },
    roomPin: { async findUnique() { await tick(); return null; } },
    roomBooking: {
      async findMany() { await tick(); return bookings.map((b) => ({ ...b, roomId: 'r1', organizer: { firstName: user(b.organizerId)!.firstName, lastName: user(b.organizerId)!.lastName, primaryCompany: null, companies: [] } })); },
      async updateMany() { await tick(); return { count: 1 }; },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) { await tick(); Object.assign(bookings.find((b) => b.id === where.id)!, data); return {}; },
    },
    user: {
      async findMany(args: { where: { id?: { in: string[] } } }) {
        await tick();
        if (!args.where.id) {
          staffQueries.push(args);
          return users.map((u) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName, username: `${u.id}-login`, jobTitle: u.jobTitle ?? null, avatarUrl: null }));
        }
        return users.filter((u) => args.where.id!.in.includes(u.id) && (u.status ?? 'ACTIVE') === 'ACTIVE' && !u.roles.includes('CLIENT'));
      },
      async count({ where }: { where: { id: string } }) { await tick(); return users.some((u) => u.id === where.id && (u.status ?? 'ACTIVE') === 'ACTIVE') ? 1 : 0; },
    },
    project: { async findMany() { return []; } },
    // 1.34.0: the building's home company (the door's brand).
    company: { async findUnique({ where }: { where: { id: string } }) { return where.id === 'home' ? { id: 'home', name: 'Contoso', logoUrl: '/uploads/company-logos/home.png' } : null; } },
    meeting: { async updateMany() { return { count: 1 }; }, async update() { return {}; } },
    auditLog: { async create() { return {}; } },
    // Door screen templates (Dec 2026): the site default (none stored: Classic).
    systemSetting: { async findUnique() { return null; } },
    // One transaction at a time, as the screen's row lock (SELECT … FOR UPDATE) makes them on the real database.
    async $transaction(fn: (tx: unknown) => Promise<unknown>) {
      const run = txQueue.then(() => fn(prisma));
      txQueue = run.catch(() => undefined);
      return run;
    },
    // The door's only raw query: the screen's PIN counter and lock, read under the row lock.
    async $queryRaw() { await tick(); return [{ pinFailures: tablet.pinFailures, pinLockedUntil: tablet.pinLockedUntil }]; },
  };
  const rooms = {
    async loadRoom() { return room; },
    tzOf: () => 'UTC',
    rulesOf: () => ({ name: room.name, openFrom: null, openUntil: null, openDays: null, minLength: null, maxLength: null, bookAheadDays: null }),
    async rolesOf(id: string) { return user(id)?.roles ?? []; },
    async mayBook() { return true; },
    changed() {},
    async holdSlot() {},
  } as unknown as Rooms;
  const door = createDoor({ prisma: prisma as unknown as PrismaClient, rooms, pinKey: 'k', appUrl: 'https://example.test', now: () => NOW, onTabletRevoked: (id) => revoked.push(id) });
  const t = { id: tablet.id, roomId: tablet.roomId, name: tablet.name, createdById: tablet.createdById };
  return { door, tablet, t, bookings, meetingBooking, revoked, room, staffQueries };
}

const codeOf = (p: Promise<unknown>) => p.then(() => 'OK', (e: { code?: string }) => e.code ?? String(e));

describe('door actions on a booking made on the website: only the people the door offers', () => {
  it('an administrator who is not on the booking is refused like a wrong PIN', async () => {
    const { door, t } = world();
    expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'adm', pin: '1234' }))).toBe('WRONG_PIN');
  });

  it('a declined invitee (not listed at the door) is refused', async () => {
    const { door, t } = world();
    expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'gone', pin: '1234' }))).toBe('WRONG_PIN');
  });

  it('a listed person with their PIN can act', async () => {
    const { door, t } = world();
    expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('OK');
  });

  it('a private booking offers only its organizer: an invitee is refused', async () => {
    const w = world();
    w.meetingBooking.private = true;
    expect(await codeOf(w.door.act(w.t, { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('WRONG_PIN');
    expect(await codeOf(w.door.act(w.t, { action: 'END_EARLY', userId: 'org', pin: '1234' }))).toBe('OK');
  });

  it('a booking made at the door: any staff member who may book still acts (owner 4 Dec)', async () => {
    const w = world();
    Object.assign(w.meetingBooking, { atDoor: true, meetingId: null, meeting: null, title: 'Booked at the door', organizerId: 'adm', createdById: 'adm' });
    expect(await codeOf(w.door.act(w.t, { action: 'END_EARLY', userId: 'eve', pin: '1234' }))).toBe('OK');
  });
});

describe('wrong-PIN lockout', () => {
  it('parallel wrong guesses are all counted: the screen locks', async () => {
    const { door, t, tablet } = world();
    const results = await Promise.all(Array.from({ length: PIN_TRIES + 3 }, () => codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9999' }))));
    expect(results.filter((r) => r === 'WRONG_PIN').length).toBeLessThan(PIN_TRIES);
    expect(results).toContain('PIN_LOCKED');
    expect(tablet.pinLockedUntil).not.toBeNull();
    expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '1234' }))).toBe('PIN_LOCKED');
  });

  it('a correct PIN for one person does not wipe the wrong PINs tried against another', async () => {
    const { door, t } = world();
    for (let i = 0; i < PIN_TRIES - 1; i++) expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9999' }))).toBe('WRONG_PIN');
    // Someone else (with their own PIN) acts in between — that clears nothing for Sara.
    expect(await codeOf(door.act(t, { action: 'CHECK_IN', userId: 'org', pin: '1234' }))).not.toBe('PIN_LOCKED');
    expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9998' }))).toBe('PIN_LOCKED');
  });

  it('five wrong PINs in a row still lock with the same message', async () => {
    const { door, t } = world();
    for (let i = 0; i < PIN_TRIES - 1; i++) expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9999' }))).toBe('WRONG_PIN');
    await expect(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9999' })).rejects.toThrow('Too many wrong PINs. Try again in 5 minutes.');
  });

  it('a person’s own correct PIN clears their count', async () => {
    const { door, t } = world();
    for (let i = 0; i < PIN_TRIES - 1; i++) await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9999' }));
    expect(await codeOf(door.act(t, { action: 'CHECK_IN', userId: 'sara', pin: '1234' }))).not.toBe('PIN_LOCKED');
    expect(await codeOf(door.act(t, { action: 'END_EARLY', userId: 'sara', pin: '9999' }))).toBe('WRONG_PIN');
  });
});

describe('private bookings stay hidden at the door when "private allowed" is turned off', () => {
  it('title, organizer and people are hidden on b.private alone', async () => {
    const w = world({ privateAllowed: false });
    w.meetingBooking.private = true;
    const s = await w.door.status(w.t);
    expect(s.current).toMatchObject({ title: 'Booked', organizerName: null, private: true, company: null });
    expect(s.current!.people).toEqual([{ id: 'org', name: 'Omar' }]);
    expect(s.today[0]).toMatchObject({ title: 'Booked', organizerName: null, private: true });
  });
});

// Door clarity (owner, 16 Dec 2026): "Show who booked" — a room can keep the organizer's name off its door screens.
// The server leaves the name out of what the door gets (hiding it only on the screen is not enough).
describe('the room’s “Show who booked” switch', () => {
  it('on (the default): the organizer’s name is sent', async () => {
    const w = world();
    const s = await w.door.status(w.t);
    expect(s.current).toMatchObject({ title: 'Secret merger talks', organizerName: 'Omar Haddad' });
    expect(s.today[0]!.organizerName).toBe('Omar Haddad');
  });

  it('off: no organizer name anywhere in the door’s data — status, today and the Next 7 days list', async () => {
    const w = world({ showOrganizer: false });
    const s = await w.door.status(w.t);
    expect(s.current).toMatchObject({ title: 'Secret merger talks', organizerName: null });
    expect(s.today.every((b) => b.organizerName === null)).toBe(true);
    const week = await w.door.week(w.t);
    expect(week.days.flatMap((d) => d.bookings).every((b) => b.organizerName === null)).toBe(true);
    expect(JSON.stringify({ ...s, current: { ...s.current, people: [] } })).not.toContain('Haddad');
    // Still the people who may act at the door (tap your name, then the PIN): the switch is about the display.
    expect(s.current!.people.map((p) => p.id)).toContain('org');
  });

  it('off, and a private booking: still only "Booked"', async () => {
    const w = world({ showOrganizer: false });
    w.meetingBooking.private = true;
    const s = await w.door.status(w.t);
    expect(s.current).toMatchObject({ title: 'Booked', organizerName: null, private: true });
  });
});

describe('the door shows its building’s home company (1.34.0)', () => {
  it('status carries the home company’s name and logo', async () => {
    const w = world();
    const s = await w.door.status(w.t);
    expect(s.homeCompany).toEqual({ id: 'home', name: 'Contoso', logoUrl: '/uploads/company-logos/home.png' });
  });
});

describe('a screen that unpairs itself', () => {
  it('closes its live connection', async () => {
    const w = world();
    w.tablet.pairingCodeHash = createHash('sha256').update('ABCDEFGH').digest('hex');
    w.tablet.pairingExpiresAt = new Date(NOW.getTime() + 60_000);
    await w.door.unpairSelf(w.t, 'ABCD-EFGH');
    expect(w.tablet.tokenHash).toBeNull();
    expect(w.revoked).toEqual(['t1']);
  });
});

// Owner decision (Dec 2026): "Who are you?" shows each person's job title under the name — never their login name —
// and typing matches first name, last name and job title only.
describe('the door staff list: job title, not username', () => {
  it('returns jobTitle (null when empty) and no username; the search never looks at usernames', async () => {
    const w = world();
    Object.assign(w.meetingBooking, { atDoor: true, meetingId: null, meeting: null, title: 'Booked at the door', organizerId: 'adm', createdById: 'adm' });
    const list = await w.door.staffList(w.t, { q: 'site' });
    const sara = list.people.find((p) => p.id === 'sara')!;
    expect(Object.keys(sara).sort()).toEqual(['avatarUrl', 'id', 'jobTitle', 'name']);
    expect(sara).toMatchObject({ jobTitle: 'Site engineer' });
    expect(list.people.find((p) => p.id === 'org')).toMatchObject({ jobTitle: null });
    const query = JSON.stringify(w.staffQueries.at(-1));
    expect(query).not.toContain('username');
    expect(query).toContain('"jobTitle":{"contains":"site"}');
  });
});
