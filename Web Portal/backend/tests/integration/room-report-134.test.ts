import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { createRoomReports } from '../../src/modules/rooms/room-reports';
import { inspectXlsx } from '../../src/lib/xlsx-inspect';
import { roomReportXlsx } from '../../src/modules/rooms/room-reports';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.34.0 (owner, 6 Dec 2026): "make a complete Room booking report" — company and project on the bookings list (and
// as filters), each booking's history (booking and changing a booking are now recorded), the summaries and charts.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RRP');
// 2027-01-12 is a Tuesday. 05:00 UTC = 9:00 AM Muscat.
let clock = new Date('2027-01-12T03:00:00Z');
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async () => null, now: () => clock });
const reports = createRoomReports({ prisma, timeZone: 'Asia/Muscat', now: () => clock });

let contoso: Company;
let fabrikam: Company;
let admin: RoomViewer;
let omar: RoomViewer;
let names: Record<string, string>;
const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);

async function cleanAll() {
  const bookings = (await prisma.roomBooking.findMany({ where: { room: { company: { code: { startsWith: 'RRP' } } } }, select: { id: true } })).map((b) => b.id);
  await prisma.auditLog.deleteMany({ where: { module: 'rooms', entityId: { in: bookings } } });
  await prisma.roomBooking.deleteMany({ where: { id: { in: bookings } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rrp.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RRP' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RRP' } } } });
  await prisma.projectCompany.deleteMany({ where: { company: { code: { startsWith: 'RRP' } } } });
  await w.clean();
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RRP' } } });
}
beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  clock = new Date('2027-01-12T03:00:00Z');
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RRPC${n}` } });
  fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RRPF${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  names = Object.fromEntries([a, o].map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
});

async function setup() {
  const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, companies: [contoso.id, fabrikam.id], name: 'HQ', timeZone: 'Asia/Muscat' });
  const r1 = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 1' });
  const r2 = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 2', needsApproval: true });
  const made = (await w.project(admin.id)).p;
  const tower = await prisma.project.update({ where: { id: made.id }, data: { name: 'Northwind tower', mainCompanyId: contoso.id, companies: { create: [{ companyId: contoso.id }] } } });
  return { r1, r2, tower };
}

describe('booking and changing a booking are recorded', () => {
  it('a website booking: room.booked with what was booked; a change: room.changed with the old and new values', async () => {
    const { r1, r2, tower } = await setup();
    const b = await rooms.book(admin, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Catch-up', companyId: contoso.id });
    const booked = await prisma.auditLog.findFirstOrThrow({ where: { module: 'rooms', entityId: b.id, action: 'room.booked' } });
    expect(booked.userId).toBe(admin.id);
    expect(booked.newValue).toMatchObject({ room: 'Room 1 · HQ', title: 'Catch-up', private: false, company: contoso.name, project: null, status: 'CONFIRMED', startAt: at('05:00').toISOString(), endAt: at('06:00').toISOString() });

    clock = new Date('2027-01-12T03:30:00Z');
    await rooms.editBooking(admin, b.id, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up', projectId: tower.id });
    const changed = await prisma.auditLog.findFirstOrThrow({ where: { module: 'rooms', entityId: b.id, action: 'room.changed' } });
    expect(changed.oldValue).toEqual({ room: 'Room 1 · HQ', startAt: at('05:00').toISOString(), endAt: at('06:00').toISOString(), project: null });
    // An administrator's own change on an approval room doesn't need approval.
    expect(changed.newValue).toEqual({ room: 'Room 2 · HQ', startAt: at('06:00').toISOString(), endAt: at('07:00').toISOString(), project: 'Northwind tower', status: 'CONFIRMED' });

    // Saving with nothing different keeps no entry.
    await rooms.editBooking(admin, b.id, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up', projectId: tower.id });
    expect(await prisma.auditLog.count({ where: { module: 'rooms', entityId: b.id, action: 'room.changed' } })).toBe(1);
  });

  it('a room-only booking approved or declined is recorded too (with the reason)', async () => {
    const { r2 } = await setup();
    const b = await rooms.book(omar, { roomId: r2.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Waiting' });
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: 'room.booked' } })).newValue).toMatchObject({ status: 'PENDING' });
    await rooms.decide(admin, { ids: [b.id], decision: 'decline', reason: 'Board meeting then' });
    const d = await prisma.auditLog.findFirstOrThrow({ where: { module: 'rooms', entityId: b.id, action: 'room.declined' } });
    expect(d).toMatchObject({ userId: admin.id, newValue: { room: 'Room 2 · HQ', reason: 'Board meeting then' } });
  });
});

describe('the bookings list: company and project', () => {
  it('columns and filters (blank: all); the history opens from the row’s id', async () => {
    const { r1, tower } = await setup();
    const a = await rooms.book(admin, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'For Contoso', companyId: contoso.id, projectId: tower.id });
    await rooms.book(admin, { roomId: r1.id, startAt: at('07:00'), endAt: at('08:00'), title: 'For Fabrikam', companyId: fabrikam.id });
    await rooms.book(omar, { roomId: r1.id, startAt: at('09:00'), endAt: at('10:00'), title: 'Nobody’s' });
    const all = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' });
    expect(all.columns.map((c) => c.key)).toEqual(expect.arrayContaining(['company', 'project']));
    expect(all.rows.map((x) => [x.title, x.company, x.project])).toEqual([
      ['For Contoso', contoso.name, 'Northwind tower'],
      ['For Fabrikam', fabrikam.name, null],
      ['Nobody’s', null, null],
    ]);
    expect(all.rows[0]!.id).toBe(a.id);
    expect((await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12', companyId: fabrikam.id })).rows.map((x) => x.title)).toEqual(['For Fabrikam']);
    expect((await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12', projectId: tower.id })).rows.map((x) => x.title)).toEqual(['For Contoso']);
    expect((await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12', companyId: null, projectId: null })).rows).toHaveLength(3);

    // The summaries follow the same filters.
    const x = all.insights!;
    expect(x.totals).toMatchObject({ bookings: 3, hoursBooked: 3 });
    expect(x.byCompany.map((r) => [r.name, r.bookings])).toEqual(expect.arrayContaining([[contoso.name, 1], [fabrikam.name, 1], ['No company', 1]]));
    expect(x.ways).toContainEqual({ way: 'Website', bookings: 3 });
    expect((await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12', companyId: fabrikam.id })).insights!.totals.bookings).toBe(1);
  });
});

describe('review 1.34.0: a downloaded file says which filters were used', () => {
  it('the report names its filters, and Excel writes them under the title', async () => {
    const { r1, tower } = await setup();
    await rooms.book(admin, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'For the tower', companyId: contoso.id, projectId: tower.id });
    const r = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12', roomId: r1.id, companyId: contoso.id, projectId: tower.id, status: 'CONFIRMED', personId: admin.id });
    expect(r.filters).toEqual(['Room: Room 1 · HQ', `Person: ${names[admin.id]}`, 'Status: Booked', `Company: ${contoso.name}`, 'Project: Northwind tower']);
    expect((await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' })).filters).toEqual([]);
    const x = inspectXlsx(roomReportXlsx(r, clock));
    expect(x.text.flat().join(' | ')).toContain(`Company: ${contoso.name}`);
  });
});

describe('review 1.34.0: the record is best-effort', () => {
  it('a booking or a change is saved and returned even when reading its record’s names fails', async () => {
    const { r1, tower } = await setup();
    // Reading project names for the record fails (a database blip); the booking itself must still succeed.
    const flaky = new Proxy(prisma, {
      get(target, key, recv) {
        if (key === 'project') return new Proxy(target.project, { get: (p, k) => (k === 'findUnique' ? (args: { select?: object }) => (args?.select && Object.keys(args.select).join() === 'name' ? Promise.reject(new Error('blip')) : target.project.findUnique(args as never)) : Reflect.get(p, k)) });
        return Reflect.get(target, key, recv);
      },
    });
    const shaky = createRooms({ prisma: flaky, timeZone: 'Asia/Muscat', companyIdsOf: async () => null, now: () => clock });
    const b = await shaky.book(admin, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Still booked', projectId: tower.id });
    expect(b.title).toBe('Still booked');
    const c = await shaky.editBooking(admin, b.id, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Still changed', projectId: tower.id });
    expect(c.title).toBe('Still changed');
  });
});

describe('review 1.34.0: a meeting’s booking is for its meeting’s project (and that project’s company)', () => {
  it('the list shows them, the Company and Project filters find it, the totals count it, and its history names them', async () => {
    const { r1, tower } = await setup();
    const m = await prisma.meeting.create({ data: { title: 'Tower progress', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: at('05:00'), endAt: at('06:00'), roomId: r1.id, projectId: tower.id } });
    await rooms.reconcile([m.id]);
    const solo = await prisma.meeting.create({ data: { title: 'Fabrikam sync', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: at('07:00'), endAt: at('08:00'), roomId: r1.id, companyId: fabrikam.id } });
    await rooms.reconcile([solo.id]);
    const day = { from: '2027-01-12', to: '2027-01-12' };
    const all = await reports.report('bookings', day);
    expect(all.rows.map((x) => [x.title, x.company, x.project])).toEqual([
      ['Tower progress', contoso.name, 'Northwind tower'],
      ['Fabrikam sync', fabrikam.name, null],
    ]);
    expect((await reports.report('bookings', { ...day, projectId: tower.id })).rows.map((x) => x.title)).toEqual(['Tower progress']);
    expect((await reports.report('bookings', { ...day, companyId: contoso.id })).rows.map((x) => x.title)).toEqual(['Tower progress']);
    expect((await reports.report('bookings', { ...day, companyId: fabrikam.id })).rows.map((x) => x.title)).toEqual(['Fabrikam sync']);
    expect(all.insights!.byProject.map((r) => [r.name, r.bookings])).toContainEqual(['Northwind tower', 1]);
    const b = await prisma.roomBooking.findUniqueOrThrow({ where: { meetingId: m.id } });
    expect(await reports.history(b.id)).toMatchObject({ company: contoso.name, project: 'Northwind tower' });
  });

  it('after its booking is cancelled, the meeting’s later changes aren’t added to the booking’s history', async () => {
    const { r1 } = await setup();
    const m = await prisma.meeting.create({ data: { title: 'Weekly', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: at('05:00'), endAt: at('06:00'), roomId: r1.id } });
    await rooms.reconcile([m.id]);
    const b = await prisma.roomBooking.findUniqueOrThrow({ where: { meetingId: m.id } });
    clock = new Date('2027-01-12T03:10:00Z');
    await prisma.meeting.update({ where: { id: m.id }, data: { roomId: null } });
    await rooms.reconcile([m.id]);
    clock = new Date('2027-01-12T03:20:00Z');
    await prisma.auditLog.create({ data: { userId: omar.id, action: 'meeting.updated', module: 'meetings', entityId: m.id, createdAt: new Date('2027-01-12T03:20:00Z'), oldValue: { title: 'Weekly' }, newValue: { title: 'Weekly (moved online)' } } });
    const h = await reports.history(b.id);
    const last = h.steps[h.steps.length - 1]!;
    expect(last.what).toMatch(/Cancelled/);
    expect(h.steps.some((s) => /Meeting changed/.test(s.what))).toBe(false);
  });
});

describe('a booking’s history', () => {
  it('booked, changed (old → new), sent for approval, declined, cancelled — who, where, and when in the building’s time', async () => {
    const { r1, r2 } = await setup();
    const b = await rooms.book(omar, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Catch-up' });
    clock = new Date('2027-01-12T03:20:00Z');
    await rooms.editBooking(omar, b.id, { roomId: r2.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Catch-up 2' });
    clock = new Date('2027-01-12T03:40:00Z');
    await rooms.decide(admin, { ids: [b.id], decision: 'decline', reason: 'Board meeting then' });
    const h = await reports.history(b.id);
    expect(h).toMatchObject({ id: b.id, title: 'Catch-up 2', room: 'Room 2 · HQ', status: 'Declined', note: null });
    expect(h.steps.map((s) => [s.what, s.who, s.where])).toEqual([
      ['Booked', names[omar.id], 'Website'],
      ['Changed', names[omar.id], 'Website'],
      ['Sent for approval again', names[omar.id], 'Website'],
      ['Declined', names[admin.id], 'Website'],
    ]);
    expect(h.steps[0]!.details).toEqual(['Room 1 · HQ', 'Tue 12 Jan, 9:00 AM–10:00 AM', 'Title: Catch-up']);
    expect(h.steps[1]!.details).toEqual(['Room: Room 1 · HQ → Room 2 · HQ', 'Title: Catch-up → Catch-up 2']);
    expect(h.steps[1]!.when).toBe('12 Jan 2027, 7:20 AM');
    expect(h.steps[3]!.details).toEqual(['Reason: Board meeting then']);
    await expect(reports.history('nope')).rejects.toThrow('That booking no longer exists.');
  });

  it('a booking from before booking was recorded says its earlier changes weren’t recorded', async () => {
    const { r1 } = await setup();
    // One recorded booking marks when recording began; an older one (made by hand, like before 1.34.0) has no entry.
    clock = new Date('2027-01-12T03:00:00Z');
    await rooms.book(omar, { roomId: r1.id, startAt: at('07:00'), endAt: at('08:00'), title: 'Recorded' });
    const old = await prisma.roomBooking.create({
      data: { roomId: r1.id, title: 'Old one', organizerId: omar.id, createdById: omar.id, startAt: at('05:00'), endAt: at('06:00'), status: 'CONFIRMED', createdAt: new Date('2020-01-01T08:00:00Z') },
    });
    const fresh = createRoomReports({ prisma, timeZone: 'Asia/Muscat', now: () => clock });
    expect((await fresh.history(old.id)).note).toBe('Changes before 6 Dec 2026 weren’t recorded.');
  });

  it('Excel carries a Summary sheet and a History sheet', async () => {
    const { r1 } = await setup();
    await rooms.book(omar, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Catch-up' });
    const r = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' }, { history: true });
    expect(r.history).toHaveLength(1);
    const x = inspectXlsx(roomReportXlsx(r, clock));
    expect(x.sheets).toEqual(['Room bookings', 'Summary', 'History']);
    expect(x.text.flat().join(' | ')).toContain(`Booked | Room 1 · HQ; Tue 12 Jan, 9:00 AM–10:00 AM; Title: Catch-up | ${names[omar.id]} | Website`);
    // On screen, the list doesn't carry every history.
    expect((await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' })).history).toBeUndefined();
  });
});

// 1.34.1 (review 7 Dec 2026, row 38): the Room usage report and the Bookings list count hours by one rule.
describe('hours booked and used: one rule in both reports', () => {
  it('Room usage’s "Hours booked" matches the Bookings list (no-shows included, full time); "Hours used" too', async () => {
    const { r1 } = await setup();
    const held = await rooms.book(admin, { roomId: r1.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Held' });
    const noShow = await rooms.book(admin, { roomId: r1.id, startAt: at('07:00'), endAt: at('08:00'), title: 'No-show' });
    const early = await rooms.book(admin, { roomId: r1.id, startAt: at('09:00'), endAt: at('10:00'), title: 'Ended early' });
    await prisma.roomBooking.update({ where: { id: noShow.id }, data: { status: 'RELEASED', freedAt: at('07:11') } });
    await prisma.roomBooking.update({ where: { id: early.id }, data: { status: 'ENDED_EARLY', freedAt: at('09:30') } });
    void held;
    clock = at('11:00');
    const day = { from: '2027-01-12', to: '2027-01-12', roomId: r1.id };
    const totals = (await reports.report('bookings', day)).insights!.totals;
    expect(totals).toMatchObject({ hoursBooked: 3, hoursUsed: 1.5 });
    const usage = await reports.report('usage', day);
    expect(usage.columns.map((c) => c.header)).toContain('Hours used');
    expect(usage.rows[0]).toMatchObject({ room: 'Room 1', hours: totals.hoursBooked, hoursUsed: totals.hoursUsed, noShows: 1, endedEarly: 1 });
  });
});
