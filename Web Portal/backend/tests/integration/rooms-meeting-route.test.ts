import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { buildPeopleApp } from './company-people-app';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.34.1 second review (8 Dec 2026, R2-9): a meeting whose room is in use, changed through the real
// PUT /meetings/:id route (hold → save → attach → reconcile), keeps its one checked-in booking.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RMR');
// 2027-01-12 is a Tuesday. 06:00 UTC = 10:00 AM Muscat.
let clock = new Date('2027-01-12T05:00:00Z');
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async () => null, now: () => clock });
let h: Awaited<ReturnType<typeof buildPeopleApp>>;
let contoso: Company;
let admin: RoomViewer;
const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RMR' } } } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rmr.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { userId: { in: people } } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RMR' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RMR' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RMR' } } });
  await w.clean();
}
beforeAll(async () => {
  await cleanAll();
  h = await buildPeopleApp(prisma, { rooms });
});
afterAll(async () => {
  await h?.close();
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  clock = new Date('2027-01-12T05:00:00Z');
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RMRC${n}` } });
  admin = { id: (await w.user(true)).id, roles: ['ADMIN'] };
});

async function checkedInMeeting(extra: Record<string, unknown> = {}) {
  const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' });
  const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 1', doorCheckIn: true, checkInGrace: 10, ...extra });
  const m = await prisma.meeting.create({
    data: { title: 'Site review', organizerId: admin.id, createdById: admin.id, companyId: contoso.id, status: 'IN_PROGRESS', startAt: at('06:00'), endAt: at('07:00'), roomId: r.id, location: 'Room 1 · HQ' },
  });
  await rooms.reconcile([m.id]);
  const checkedInAt = at('05:55');
  const booking = await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CHECKED_IN', checkedInAt } });
  return { r, m, booking, checkedInAt };
}

describe('PUT /meetings/:id while the meeting’s room is in use (1.34.1)', () => {
  it('made longer: 200, the same booking, still checked in, no cancelled row', async () => {
    const { r, m, booking, checkedInAt } = await checkedInMeeting();
    clock = at('06:40');
    const res = await h.put(admin, `/meetings/${m.id}`, { endAt: at('07:30').toISOString() });
    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ id: booking.id, status: 'CHECKED_IN', checkedInAt, endAt: at('07:30') });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
  });

  it('an approval room: start moved later the same day — still checked in, never waiting for approval', async () => {
    const { r, m, booking, checkedInAt } = await checkedInMeeting({ needsApproval: true });
    clock = at('06:20');
    const res = await h.put(admin, `/meetings/${m.id}`, { startAt: at('06:45').toISOString(), endAt: at('07:30').toISOString() });
    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ id: booking.id, status: 'CHECKED_IN', checkedInAt, startAt: at('06:45') });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
    // 1.34.1 (final review, 10 Dec 2026): its room is still checked in — the meeting stays In progress.
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.status).toBe('IN_PROGRESS');
  });

  it('moved to another day: a fresh booking for that day (not checked in); the old one gives way', async () => {
    const { m } = await checkedInMeeting();
    clock = at('06:20');
    const res = await h.put(admin, `/meetings/${m.id}`, { startAt: at('06:00', '2027-01-13').toISOString(), endAt: at('07:00', '2027-01-13').toISOString() });
    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ status: 'CONFIRMED', checkedInAt: null, startAt: at('06:00', '2027-01-13') });
    // Row 39: no longer "In progress" — scheduled again, so its reminders go out for the new day.
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.status).toBe('SCHEDULED');
  });
});

// 1.34.1 (final review, 10 Dec 2026): "Make it a meeting" from a room-only booking whose room is in use — the booking
// becomes the meeting's own (its check-in and approval kept), instead of a fresh hold plus a cancelled original
// (the sweep would then release an occupied room: "Nobody checked in").
describe('POST /meetings "Make it a meeting" while the booking’s room is in use (1.34.1)', () => {
  async function checkedInBooking() {
    const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' });
    const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 1', doorCheckIn: true, checkInGrace: 10 });
    const b = await rooms.book(admin, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up' });
    const checkedInAt = at('05:55');
    await prisma.roomBooking.update({ where: { id: b.id }, data: { status: 'CHECKED_IN', checkedInAt, decidedAt: at('05:30'), decidedById: admin.id } });
    return { r, b, checkedInAt };
  }

  it('same room and time: the booking itself becomes the meeting’s, still checked in; nothing cancelled', async () => {
    const { r, b, checkedInAt } = await checkedInBooking();
    clock = at('06:20');
    const res = await h.post(admin, '/meetings', { title: 'Catch-up', companyId: contoso.id, startAt: at('06:00').toISOString(), endAt: at('07:00').toISOString(), roomId: r.id, fromBookingId: b.id });
    expect(res.status, JSON.stringify(res.error)).toBe(201);
    const id = (res.data as { id: string }).id;
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: id } })).toMatchObject({ id: b.id, status: 'CHECKED_IN', checkedInAt, decidedById: admin.id, title: null });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
    expect(await prisma.roomBooking.count({ where: { roomId: r.id, status: 'CANCELLED' } })).toBe(0);
  });

  it('a booking not started yet: as before — a fresh booking for the meeting, the original closed', async () => {
    const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' });
    const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 1' });
    const b = await rooms.book(admin, { roomId: r.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Later' });
    const res = await h.post(admin, '/meetings', { title: 'Later', companyId: contoso.id, startAt: at('08:00').toISOString(), endAt: at('09:00').toISOString(), roomId: r.id, fromBookingId: b.id });
    expect(res.status, JSON.stringify(res.error)).toBe(201);
    const id = (res.data as { id: string }).id;
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: id } }))?.id).not.toBe(b.id);
    expect((await prisma.roomBooking.findUnique({ where: { id: b.id } }))?.status).toBe('CANCELLED');
  });
});
