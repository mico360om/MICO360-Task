import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { ForbiddenError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.29 (owner, 4 Dec 2026): a building is in several companies, or all; its rooms follow it, and a room can be
// limited to some of the building's companies (never others).
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RBC');

const companiesOf = new Map<string, string[] | null>();
const audits: Array<{ action: string; oldValue?: unknown; newValue?: unknown }> = [];
const rooms = createRooms({
  prisma,
  timeZone: 'Asia/Muscat',
  companyIdsOf: async (userId) => companiesOf.get(userId) ?? [],
  audit: async (e) => {
    audits.push(e);
  },
});

let contoso: Company;
let fabrikam: Company;
let northwind: Company;
let admin: RoomViewer;
let omar: RoomViewer; // Contoso
let sara: RoomViewer; // Fabrikam
let lina: RoomViewer; // Northwind

async function clean() {
  // Final test (19 Dec 2026): a booking writes its own History row ("room.booked", the room booking record) — removed
  // with the booking, so the file leaves no rows behind (the people who booked are removed by w.clean()).
  const bookings = await prisma.roomBooking.findMany({ where: { room: { company: { code: { startsWith: 'RBC' } } } }, select: { id: true } });
  const people = await prisma.user.findMany({ where: { email: { endsWith: '@rbc.test' } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { module: 'rooms', OR: [{ entityId: { in: bookings.map((b) => b.id) } }, { userId: { in: people.map((u) => u.id) } }] } });
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RBC' } } } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RBC' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RBC' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RBC' } } });
}

beforeAll(async () => {
  await clean();
  await w.clean();
});
afterAll(async () => {
  await clean();
  await w.clean();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await clean();
  await w.clean();
  audits.length = 0;
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RBCC${n}` } });
  fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RBCF${n}` } });
  northwind = await prisma.company.create({ data: { name: `Northwind ${n}`, code: `RBCN${n}` } });
  const [a, o, s, l] = [await w.user(true), await w.user(), await w.user(), await w.user()];
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  sara = { id: s.id, roles: ['EMPLOYEE'] };
  lina = { id: l.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  companiesOf.set(a.id, null).set(o.id, [contoso.id]).set(s.id, [fabrikam.id]).set(l.id, [northwind.id]);
});

const at = (hhmm: string, day = '2027-02-09') => new Date(`${day}T${hhmm}:00Z`);
const names = async (v: RoomViewer) => (await rooms.bookableRooms(v)).map((r) => r.name);

describe('a building in several companies', () => {
  it('staff of every one of its companies may book its rooms; others may not', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [fabrikam.id, contoso.id], companyId: contoso.id, name: 'HQ' });
    expect(hq).toMatchObject({ companyId: contoso.id, companies: [contoso.id, fabrikam.id] });
    const r = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 1' });
    expect(r).toMatchObject({ companyId: contoso.id, limitTo: null, companies: [contoso.id, fabrikam.id] });
    expect(await names(omar)).toEqual(['Room 1']);
    expect(await names(sara)).toEqual(['Room 1']);
    expect(await names(lina)).toEqual([]);
    await expect(rooms.book(lina, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rooms.book(sara, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review' })).resolves.toMatchObject({ status: 'CONFIRMED' });
    // The day view and free/busy follow the same rule.
    expect((await rooms.day(sara, { date: '2027-02-09' })).rooms.map((x) => x.name)).toEqual(['Room 1']);
    expect((await rooms.availability(lina, { startAt: at('08:00'), endAt: at('09:00') })).length).toBe(0);
  });

  it('"All companies" includes a company added later', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: 'all', companyId: contoso.id, name: 'Shared tower' });
    expect(hq.companies).toBe('all');
    await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 1' });
    const later = await prisma.company.create({ data: { name: `Later ${Date.now()}`, code: `RBCL${Date.now().toString(36).slice(-4).toUpperCase()}` } });
    companiesOf.set(lina.id, [later.id]);
    expect(await names(lina)).toEqual(['Room 1']);
  });

  it('at least one company; an unknown one is refused', async () => {
    await expect(rooms.saveBuilding(admin, { companies: [], name: 'Empty' })).rejects.toThrow('Pick at least one company for the building.');
    await expect(rooms.saveBuilding(admin, { companies: ['no-such-company'], name: 'Ghost' })).rejects.toThrow('One of the companies picked no longer exists.');
  });

  it('the old way (one companyId) still makes a one-company building', async () => {
    const b = await rooms.saveBuilding(admin, { companyId: northwind.id, name: 'Annex' });
    expect(b.companies).toEqual([northwind.id]);
  });
});

describe('a room limited to some of the building’s companies', () => {
  it('only those may book it; a company outside the building is refused in plain words', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [contoso.id, fabrikam.id], name: 'HQ' });
    const r = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Board room', limitTo: [fabrikam.id] });
    expect(r).toMatchObject({ limitTo: [fabrikam.id], companies: [fabrikam.id] });
    expect(await names(omar)).toEqual([]);
    expect(await names(sara)).toEqual(['Board room']);
    await expect(rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 9', limitTo: [northwind.id] })).rejects.toThrow('A room can only be limited to its building’s companies.');
    await expect(rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 9', limitTo: [] })).rejects.toThrow('Pick at least one of the building’s companies.');
    // Back to everyone in the building's companies.
    expect(await rooms.saveRoom(admin, { id: r.id, buildingId: hq.id, name: 'Board room', limitTo: null })).toMatchObject({ limitTo: null });
    expect(await names(omar)).toEqual(['Board room']);
  });
});

describe('changing a building’s companies later', () => {
  it('access follows the building; room limits keep only its companies; bookings stay', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [contoso.id, fabrikam.id, northwind.id], name: 'HQ' });
    const open = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 1' });
    const twoOf = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 2', limitTo: [fabrikam.id, northwind.id] });
    const nwOnly = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 3', limitTo: [northwind.id] });
    const kept = await rooms.book(lina, { roomId: open.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Kept' });

    // 1.28.1 review (owner safety): a room whose limit would lose every company is never opened silently — refused.
    await expect(rooms.saveBuilding(admin, { id: hq.id, companies: [contoso.id, fabrikam.id], name: 'HQ' })).rejects.toThrow(
      `Room 3 is limited to ${northwind.name} only. Change that room first, or keep ${northwind.name} in this building.`,
    );
    expect((await rooms.listRooms(admin, {})).find((r) => r.id === nwOnly.id)).toMatchObject({ limitTo: [northwind.id] });
    expect((await rooms.saveBuilding(admin, { id: hq.id, name: 'HQ' })).companies).toEqual([contoso.id, fabrikam.id, northwind.id]);
    await rooms.saveRoom(admin, { id: nwOnly.id, buildingId: hq.id, name: 'Room 3', limitTo: null });

    const after = await rooms.saveBuilding(admin, { id: hq.id, companies: [contoso.id, fabrikam.id], name: 'HQ' });
    expect(after.companies).toEqual([contoso.id, fabrikam.id]);
    const list = new Map((await rooms.listRooms(admin, {})).map((r) => [r.id, r]));
    expect(list.get(twoOf.id)).toMatchObject({ limitTo: [fabrikam.id], companies: [fabrikam.id] });
    expect(list.get(nwOnly.id)).toMatchObject({ limitTo: null, companies: [contoso.id, fabrikam.id] });
    expect(await names(lina)).toEqual([]);
    expect(await names(omar)).toEqual(['Room 1', 'Room 3']);
    // Lina's booking is kept — only future booking rights changed.
    expect(await prisma.roomBooking.findUnique({ where: { id: kept.id } })).toMatchObject({ status: 'CONFIRMED' });
  });

  it('1.28.1 review: an old browser tab’s save ({companyId, name, timeZone}) keeps the building’s companies and room limits', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [contoso.id, fabrikam.id, northwind.id], companyId: contoso.id, name: 'HQ' });
    const r = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 2', limitTo: [fabrikam.id, northwind.id] });
    const renamed = await rooms.saveBuilding(admin, { id: hq.id, companyId: contoso.id, name: 'HQ North', timeZone: 'Asia/Dubai' });
    expect(renamed).toMatchObject({ name: 'HQ North', timeZone: 'Asia/Dubai', companyId: contoso.id, companies: [contoso.id, fabrikam.id, northwind.id] });
    expect((await rooms.listRooms(admin, {})).find((x) => x.id === r.id)).toMatchObject({ limitTo: [fabrikam.id, northwind.id] });
    // companyId alone: a new home among the building's companies…
    expect(await rooms.saveBuilding(admin, { id: hq.id, companyId: fabrikam.id, name: 'HQ North' })).toMatchObject({ companyId: fabrikam.id, companies: [fabrikam.id, contoso.id, northwind.id] });
    // …never a company outside it.
    const other = await prisma.company.create({ data: { name: `Acme ${Date.now().toString(36)}`, code: `RBCA${Date.now().toString(36).slice(-4).toUpperCase()}` } });
    await expect(rooms.saveBuilding(admin, { id: hq.id, companyId: other.id, name: 'HQ North' })).rejects.toThrow('That company isn’t one of this building’s companies. Add it to the building first.');
    // An "All companies" building: the old save keeps it so.
    await rooms.saveBuilding(admin, { id: hq.id, companies: 'all', name: 'HQ North' });
    expect(await rooms.saveBuilding(admin, { id: hq.id, companyId: other.id, name: 'HQ North' })).toMatchObject({ companyId: other.id, companies: 'all' });
  });

  it('removing the home company moves the building (and its rooms) to the first one left', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [contoso.id, fabrikam.id], name: 'HQ' });
    const r = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 1' });
    expect(hq.companyId).toBe(contoso.id);
    const moved = await rooms.saveBuilding(admin, { id: hq.id, companies: [fabrikam.id], name: 'HQ' });
    expect(moved).toMatchObject({ companyId: fabrikam.id, companies: [fabrikam.id] });
    expect(await prisma.room.findUnique({ where: { id: r.id } })).toMatchObject({ companyId: fabrikam.id });
  });

  it('the audit log says what changed in plain words', async () => {
    const hq = await rooms.saveBuilding(admin, { companies: [contoso.id], name: 'HQ' });
    await rooms.saveBuilding(admin, { id: hq.id, companies: [contoso.id], name: 'HQ', timeZone: 'Asia/Dubai' });
    await rooms.saveBuilding(admin, { id: hq.id, companies: 'all', name: 'HQ' });
    expect(audits).toEqual([
      expect.objectContaining({ action: 'building.create', newValue: { building: 'HQ', companies: contoso.name } }),
      expect.objectContaining({ action: 'building.companies', oldValue: { building: 'HQ', companies: contoso.name }, newValue: { building: 'HQ', companies: 'All companies' } }),
    ]);
  });
});
