import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomNotice, type RoomViewer } from '../../src/modules/rooms/rooms';
import { ForbiddenError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.28 Meeting rooms: a meeting's booking follows the meeting (moved, room changed or removed, cancelled,
// deleted, repeats made later by the daily job) and a taken room never silently disappears.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RMM');
const notices: RoomNotice[] = [];
const companiesOf = new Map<string, string[] | null>();
const rooms = createRooms({
  prisma,
  timeZone: 'Asia/Muscat',
  companyIdsOf: async (userId) => companiesOf.get(userId) ?? [],
  notify: async (n) => {
    notices.push(n);
  },
});

let contoso: Company;
let admin: RoomViewer;
let omar: RoomViewer;
let sara: RoomViewer;

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RMM' } } } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rmm.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RMM' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RMM' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RMM' } } });
  await w.clean();
}

beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  notices.length = 0;
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RMMC${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  const s = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  sara = { id: s.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  companiesOf.set(a.id, null).set(o.id, [contoso.id]).set(s.id, [contoso.id]);
});

const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);

async function room(name = 'Room 1') {
  const hq = (await prisma.building.findFirst({ where: { companyId: contoso.id } })) ?? (await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ' }));
  return rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name });
}

async function meeting(by: RoomViewer, roomId: string | null, start: string, end: string | null, day = '2027-01-12') {
  return prisma.meeting.create({
    data: { title: `Weekly sync ${start}`, organizerId: by.id, createdById: by.id, status: 'SCHEDULED', startAt: at(start, day), endAt: end ? at(end, day) : null, roomId },
  });
}

const bookingOf = (meetingId: string) => prisma.roomBooking.findUnique({ where: { meetingId } });

describe('a meeting’s booking follows the meeting', () => {
  it('a meeting in a room gets a confirmed booking for its time', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    expect((await rooms.reconcile([m.id])).clashes).toEqual([]);
    expect(await bookingOf(m.id)).toMatchObject({ roomId: r.id, status: 'CONFIRMED', organizerId: omar.id, startAt: at('06:00'), endAt: at('07:00') });
  });

  it('a meeting without an end time books the room’s default length', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', null);
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))!.endAt).toEqual(at('07:00'));
  });

  it('moving the meeting moves its booking; removing the room or cancelling frees it', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.meeting.update({ where: { id: m.id }, data: { startAt: at('08:00'), endAt: at('09:00') } });
    await rooms.reconcile([m.id]);
    expect(await bookingOf(m.id)).toMatchObject({ startAt: at('08:00'), endAt: at('09:00'), status: 'CONFIRMED' });
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))!.status).toBe('CANCELLED');
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'SCHEDULED' } });
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))!.status).toBe('CONFIRMED');
    await prisma.meeting.update({ where: { id: m.id }, data: { roomId: null } });
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))!.status).toBe('CANCELLED');
  });

  it('a deleted meeting (kept for the Recycle Bin) frees its room', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.meeting.update({ where: { id: m.id }, data: { deletedAt: new Date() } });
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))!.status).toBe('CANCELLED');
  });

  it('a room taken at a repeat’s time: that meeting is kept with “no room”, and its organizer is told once about all such dates', async () => {
    const r = await room();
    const first = await meeting(sara, r.id, '06:00', '07:00', '2027-01-12');
    const second = await meeting(sara, r.id, '06:00', '07:00', '2027-01-19');
    await rooms.reconcile([first.id, second.id]);
    const a = await meeting(omar, r.id, '06:30', '07:30', '2027-01-12');
    const b = await meeting(omar, r.id, '06:30', '07:30', '2027-01-19');
    const c = await meeting(omar, r.id, '09:00', '10:00', '2027-01-26');
    const { clashes } = await rooms.reconcile([a.id, b.id, c.id]);
    expect(clashes.map((x) => x.meetingId).sort()).toEqual([a.id, b.id].sort());
    expect(await bookingOf(a.id)).toMatchObject({ status: 'CLASH', clashNote: 'Room 1 · HQ was booked by someone else for this time.' });
    // Owner, 3 Dec: the meeting no longer names the room as its place (invitations would send people there),
    // and it doesn't hold or wait for the room.
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ roomId: null, location: 'No room booked' });
    expect((await rooms.meetingRooms([a.id])).get(a.id)).toEqual({ room: null, roomBooking: { status: 'CLASH', clashNote: 'Room 1 · HQ was booked by someone else for this time.', declineReason: null, private: false } });
    expect((await bookingOf(c.id))!.status).toBe('CONFIRMED');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ userId: omar.id, title: 'Some meetings have no room' });
    expect(notices[0]!.body).toContain('Room 1 · HQ');
    // Nothing new to say the next time round (the daily job): no second notice.
    await rooms.reconcile([a.id, b.id]);
    expect(notices).toHaveLength(1);
    // Owner, 3 Dec: no take-back — the other meeting is cancelled, the clashing one still says "No room" until
    // its organizer picks a room.
    await prisma.meeting.update({ where: { id: first.id }, data: { status: 'CANCELLED' } });
    await rooms.reconcile([first.id, a.id]);
    await rooms.reconcileUpcomingWithRooms();
    expect((await bookingOf(a.id))!.status).toBe('CLASH');
    // The organizer picks the room again (it is free now): booked.
    await prisma.meeting.update({ where: { id: a.id }, data: { roomId: r.id } });
    await rooms.reconcile([a.id]);
    expect((await bookingOf(a.id))!.status).toBe('CONFIRMED');
    // Cancelling a "No room" meeting clears its notice.
    await prisma.meeting.update({ where: { id: b.id }, data: { status: 'CANCELLED' } });
    await rooms.reconcile([b.id]);
    expect((await bookingOf(b.id))!.status).toBe('CANCELLED');
  });

  it('the daily job books every upcoming meeting in a room that has no booking yet', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcileUpcomingWithRooms();
    expect((await bookingOf(m.id))!.status).toBe('CONFIRMED');
  });

  it('a meeting already over is left as it was', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00', '2026-01-05');
    await rooms.reconcile([m.id]);
    expect(await bookingOf(m.id)).toBeNull();
  });
});

describe('review fixes: room-only bookings, left-behind bookings, saves at the same moment', () => {
  it('a meeting can’t take a room someone booked on its own (save check, booking, free/busy)', async () => {
    const r = await room();
    await rooms.book(sara, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Sara’s own' });
    const m = await meeting(omar, r.id, '08:00', '09:00');
    await rooms.reconcile([m.id]);
    await expect(rooms.checkMeetingSlot({ id: m.id, roomId: r.id }, at('06:00'), at('07:00'))).rejects.toMatchObject({ code: 'ROOM_TAKEN' });
    expect((await rooms.availability(omar, { startAt: at('06:00'), endAt: at('07:00'), excludeMeetingId: m.id })).find((x) => x.id === r.id)!.free).toBe(false);
    await prisma.meeting.update({ where: { id: m.id }, data: { startAt: at('06:00'), endAt: at('07:00') } });
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))!.status).toBe('CLASH');
  });

  it('a booking whose meeting went away without a save (a series cut short) is freed by the clean-up', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    // As a series change does: soft-deleted and taken out of its family, with no reconcile of its own.
    await prisma.meeting.update({ where: { id: m.id }, data: { deletedAt: new Date(), recurrenceParentId: null } });
    expect(await rooms.releaseOrphans()).toBe(1);
    expect((await bookingOf(m.id))!.status).toBe('CANCELLED');
    await rooms.reconcileUpcomingWithRooms();
    expect((await bookingOf(m.id))!.status).toBe('CANCELLED');
  });

  it('two meeting saves for one room at the same moment: one holds it, the other is refused before saving', async () => {
    const r = await room();
    const results = await Promise.allSettled([
      rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:00'), {}),
      rooms.holdForMeeting(sara, r.id, at('06:30'), at('07:30'), {}),
    ]);
    expect(results.map((x) => (x.status === 'fulfilled' ? 'ok' : (x.reason as { code?: string }).code)).sort()).toEqual(['ROOM_TAKEN', 'ok']);
    const won = (results.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<{ bookingId: string }>).value;
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.attachHold(won.bookingId, m.id);
    await rooms.reconcile([m.id]);
    expect(await prisma.roomBooking.count({ where: { roomId: r.id, status: { in: ['CONFIRMED', 'PENDING', 'CHECKED_IN'] } } })).toBe(1);
    expect((await bookingOf(m.id))!.id).toBe(won.bookingId);
  });

  it('moving a meeting: the new time is held first, then the meeting’s old booking gives way', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const old = (await bookingOf(m.id))!;
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:30'), at('07:30'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id);
    expect((await bookingOf(m.id))!.id).toBe(hold.bookingId);
    expect((await prisma.roomBooking.findUniqueOrThrow({ where: { id: old.id } })).status).toBe('CANCELLED');
    // A save that failed lets its hold go (owner, 4 Dec 2026: it never became a booking, so no row is kept).
    const lost = await rooms.holdForMeeting(omar, r.id, at('09:00'), at('10:00'), {});
    await rooms.dropHold(lost.bookingId!);
    expect(await prisma.roomBooking.findUnique({ where: { id: lost.bookingId! } })).toBeNull();
  });

  it('only the person who booked it may make a booking a meeting (checked before anything is saved)', async () => {
    const r = await room();
    const own = await rooms.book(sara, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Sara’s own' });
    await expect(rooms.checkOwnBooking(omar, own.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rooms.checkOwnBooking(sara, own.id)).resolves.toMatchObject({ id: own.id });
  });

  it('a building’s time zone must be a real one', async () => {
    await expect(rooms.saveBuilding(admin, { companyId: contoso.id, name: 'Muscat office', timeZone: 'Muscat' })).rejects.toThrow('Pick a time zone from the list (for example Asia/Muscat).');
    await expect(rooms.saveBuilding(admin, { companyId: contoso.id, name: 'Dubai office', timeZone: 'Asia/Dubai' })).resolves.toMatchObject({ timeZone: 'Asia/Dubai' });
  });
});

describe('“Make it a meeting”: a room booked on its own becomes a meeting’s booking', () => {
  it('the meeting takes the booking over (the room is held all along); only the booker may', async () => {
    const r = await room();
    const own = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Design review' });
    // Its own booking is not in the way of the meeting being made from it.
    await expect(rooms.checkMeetingSlot({ id: '', roomId: r.id }, at('06:00'), at('07:00'), own.id)).resolves.toBeUndefined();
    await expect(rooms.checkMeetingSlot({ id: '', roomId: r.id }, at('06:00'), at('07:00'))).rejects.toMatchObject({ code: 'ROOM_TAKEN' });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await expect(rooms.adoptBooking(sara, own.id, m.id)).rejects.toBeInstanceOf(ForbiddenError);
    await rooms.adoptBooking(omar, own.id, m.id);
    await rooms.reconcile([m.id]);
    const after = await prisma.roomBooking.findMany({ where: { roomId: r.id } });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: own.id, meetingId: m.id, title: null, status: 'CONFIRMED' });
  });
});

describe('checking a meeting’s new time and room before saving', () => {
  it('a time the room is taken is refused; the meeting’s own time is fine', async () => {
    const r = await room();
    const other = await meeting(sara, r.id, '08:00', '09:00');
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([other.id, m.id]);
    await expect(rooms.checkMeetingSlot({ id: m.id, roomId: r.id }, at('08:30'), at('09:30'))).rejects.toMatchObject({
      code: 'ROOM_TAKEN',
      message: 'Room 1 · HQ is booked at that time — pick another time or room.',
    });
    await expect(rooms.checkMeetingSlot({ id: m.id, roomId: r.id }, at('06:15'), at('07:00'))).resolves.toBeUndefined();
    await expect(rooms.checkMeetingSlot({ id: m.id, roomId: null }, at('08:30'), at('09:30'))).resolves.toBeUndefined();
  });

  it('picking a room fills the place and the end time; someone outside the room’s company can’t pick it', async () => {
    const r = await room();
    expect(await rooms.applyRoomToMeeting(omar, r.id, at('06:00'), null)).toEqual({ roomId: r.id, location: 'Room 1 · HQ', endAt: at('07:00') });
    expect(await rooms.applyRoomToMeeting(omar, null, at('06:00'), null)).toEqual({ roomId: null, endAt: null });
    companiesOf.set(sara.id, []);
    await expect(rooms.applyRoomToMeeting(sara, r.id, at('06:00'), at('07:00'))).rejects.toBeInstanceOf(ForbiddenError);
    // Keeping the room a meeting already has is fine (a co-organizer from another company edits it).
    await expect(rooms.applyRoomToMeeting(sara, r.id, at('06:00'), at('07:00'), r.id)).resolves.toMatchObject({ roomId: r.id });
  });
});
