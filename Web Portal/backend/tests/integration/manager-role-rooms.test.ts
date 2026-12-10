import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { ForbiddenError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied (the MANAGER role row included).
// Manager role (owner, approved 10 Dec 2026), spec item 6: a company Manager approves or declines room bookings for
// rooms in their companies' buildings — never another company's; employees never. A Manager also counts as an
// employee for a room limited to "Employees".
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RMG');
const companiesOf = new Map<string, string[] | null>();
// 2027-01-12 is a Tuesday. 06:00 UTC = 10:00 AM Muscat.
const clock = new Date('2027-01-12T05:00:00Z');
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async (userId) => companiesOf.get(userId) ?? [], now: () => clock });

let contoso: Company;
let fabrikam: Company;
let admin: RoomViewer;
let manager: RoomViewer;
let omar: RoomViewer;
let ben: RoomViewer;
const at = (hhmm: string) => new Date(`2027-01-12T${hhmm}:00Z`);

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RMG' } } } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RMG' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RMG' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RMG' } } });
  await w.clean();
}
beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RMGC${n}` } });
  fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RMGF${n}` } });
  const a = await w.user(true);
  const m = await w.user();
  await prisma.userRole.deleteMany({ where: { userId: m.id } });
  await prisma.userRole.create({ data: { userId: m.id, roleId: 'role_builtin_manager' } });
  const o = await w.user();
  const b = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  manager = { id: m.id, roles: ['MANAGER'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  ben = { id: b.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  companiesOf.set(a.id, null).set(m.id, [contoso.id]).set(o.id, [contoso.id]).set(b.id, [fabrikam.id]);
});

async function approvalRoom(company: Company, extra: Record<string, unknown> = {}) {
  const building = await rooms.saveBuilding(admin, { companyId: company.id, name: `HQ ${company.code}`, timeZone: 'Asia/Muscat' });
  return rooms.saveRoom(admin, { companyId: company.id, buildingId: building.id, name: `Room ${company.code}`, needsApproval: true, ...extra });
}

describe('Manager role — room approvals for their companies’ buildings', () => {
  it('lists and decides their companies’ waiting bookings only; another company’s is refused (nothing decided)', async () => {
    const mine = await approvalRoom(contoso);
    const theirs = await approvalRoom(fabrikam);
    const a = await rooms.book(omar, { roomId: mine.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Contoso review' });
    const b = await rooms.book(ben, { roomId: theirs.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Fabrikam review' });
    expect([a.status, b.status]).toEqual(['PENDING', 'PENDING']);

    expect((await rooms.approvals(manager)).map((p) => p.id)).toEqual([a.id]);
    expect((await rooms.approvals(admin)).map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
    await expect(rooms.approvals(omar)).rejects.toBeInstanceOf(ForbiddenError);

    await expect(rooms.decide(manager, { ids: [b.id], decision: 'approve' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rooms.decide(manager, { ids: [a.id, b.id], decision: 'approve' })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await prisma.roomBooking.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('PENDING');
    expect((await prisma.roomBooking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('PENDING');

    expect(await rooms.decide(manager, { ids: [a.id], decision: 'decline', reason: 'Room needed for an audit' })).toEqual({ decided: 1 });
    expect((await prisma.roomBooking.findUniqueOrThrow({ where: { id: a.id } }))).toMatchObject({ status: 'DECLINED', decidedById: manager.id });
    await expect(rooms.decide(omar, { ids: [b.id], decision: 'approve' })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a building for every company counts as theirs', async () => {
    const building = await rooms.saveBuilding(admin, { companyId: fabrikam.id, name: 'Shared HQ', timeZone: 'Asia/Muscat', companies: 'all' });
    const shared = await rooms.saveRoom(admin, { companyId: fabrikam.id, buildingId: building.id, name: 'Shared room', needsApproval: true });
    const b = await rooms.book(ben, { roomId: shared.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Shared' });
    expect((await rooms.approvals(manager)).map((p) => p.id)).toEqual([b.id]);
  });

  it('a room limited to Employees: a Manager may book it too', async () => {
    const building = await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'Annex', timeZone: 'Asia/Muscat' });
    const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: building.id, name: 'Staff room', whoMayBook: 'roles', bookerRoles: ['EMPLOYEE'] });
    expect((await rooms.bookableRooms(manager)).map((x) => x.id)).toContain(r.id);
    expect((await rooms.book(manager, { roomId: r.id, startAt: at('10:00'), endAt: at('11:00'), title: 'Team catch-up' })).status).toBe('CONFIRMED');
  });
});
