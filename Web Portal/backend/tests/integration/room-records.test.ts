import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { createRoomReports } from '../../src/modules/rooms/room-reports';
import { ConflictError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Owner, 4 Dec 2026: "make sure to maintain a complete room booking record with complete report" — every booking is
// kept (a room or person with bookings can't be removed; a meeting removed for good leaves its booking), who
// cancelled a booking and when, and the full "Room bookings" record (its filters and its totals).
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RRC');
// 2027-01-12 is a Tuesday. 05:00 UTC = 9:00 AM Muscat.
let clock = new Date('2027-01-12T05:00:00Z');
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async () => null, now: () => clock });
const reports = createRoomReports({ prisma, timeZone: 'Asia/Muscat', now: () => clock });

let contoso: Company;
let admin: RoomViewer;
let omar: RoomViewer;
let sara: RoomViewer;
let names: Record<string, string>;
const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RRC' } } } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rrc.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.roomBooking.deleteMany({ where: { OR: [{ organizerId: { in: people } }, { createdById: { in: people } }] } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RRC' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RRC' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RRC' } } });
  await w.clean();
}
beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  clock = new Date('2027-01-12T05:00:00Z');
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RRCC${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  const s = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  sara = { id: s.id, roles: ['EMPLOYEE'] };
  names = Object.fromEntries([a, o, s].map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
});

async function room(name = 'Room 1', extra: Record<string, unknown> = {}) {
  const hq = (await prisma.building.findFirst({ where: { companyId: contoso.id } })) ?? (await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' }));
  return rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name, ...extra });
}
async function meeting(by: RoomViewer, roomId: string | null, start: string, end: string, day = '2027-01-12', extra: Record<string, unknown> = {}) {
  return prisma.meeting.create({ data: { title: `Site review ${start}`, organizerId: by.id, createdById: by.id, status: 'SCHEDULED', startAt: at(start, day), endAt: at(end, day), roomId, ...extra } });
}

describe('who cancelled a booking, and when', () => {
  it('a person cancelling their own booking is kept with the time', async () => {
    const r = await room();
    const b = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up' });
    clock = new Date('2027-01-12T05:10:00Z');
    await rooms.cancelBooking(omar, b.id);
    expect(await prisma.roomBooking.findUnique({ where: { id: b.id } })).toMatchObject({ status: 'CANCELLED', cancelledById: omar.id, cancelledAt: clock });
  });

  it('a meeting cancelled by someone frees its room in their name; booked again, the cancel is cleared', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
    await rooms.reconcile([m.id], { actorId: sara.id });
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ status: 'CANCELLED', cancelledById: sara.id, cancelledAt: clock });
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'SCHEDULED' } });
    await rooms.reconcile([m.id], { actorId: omar.id });
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ status: 'CONFIRMED', cancelledById: null, cancelledAt: null });
  });

  it('the system freeing a left-behind booking has no person; a dropped hold names who let it go', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.meeting.update({ where: { id: m.id }, data: { deletedAt: clock } });
    expect(await rooms.releaseOrphans()).toBe(1);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ status: 'CANCELLED', cancelledById: null, cancelledAt: clock });
  });

  it('owner, 4 Dec 2026: a hold let go because the meeting save failed never became a booking — it leaves no row', async () => {
    const r = await room();
    const hold = await rooms.holdForMeeting(omar, r.id, at('08:00'), at('09:00'), {});
    await rooms.dropHold(hold.bookingId!);
    expect(await prisma.roomBooking.findUnique({ where: { id: hold.bookingId! } })).toBeNull();
    const report = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' });
    expect(report.rows).toHaveLength(0);
    expect(report.summary?.[0]).toEqual({ label: 'Bookings', value: '0' });
    // A hold the meeting already took over is the meeting's booking: dropHold leaves it alone.
    const m = await meeting(omar, null, '10:00', '11:00');
    const kept = await rooms.holdForMeeting(omar, r.id, at('10:00'), at('11:00'), { meetingId: m.id });
    await rooms.attachHold(kept.bookingId!, m.id, { actorId: omar.id });
    await rooms.dropHold(kept.bookingId!);
    expect(await prisma.roomBooking.findUnique({ where: { id: kept.bookingId! } })).toMatchObject({ status: 'CONFIRMED', meetingId: m.id });
  });

  it('owner, 4 Dec 2026: a booking cancelled before this update shows "Not recorded" as who cancelled it; a later system cancel shows "The system"', async () => {
    const r = await room();
    // Cancelled long ago: the migration gave it the time it was last changed, and nobody.
    await prisma.roomBooking.create({ data: { roomId: r.id, title: 'Old cancel', organizerId: omar.id, createdById: omar.id, startAt: at('06:00'), endAt: at('07:00'), status: 'CANCELLED', cancelledAt: new Date('2026-11-20T08:00:00Z') } });
    await prisma.roomBooking.create({ data: { roomId: r.id, title: 'System cancel', organizerId: omar.id, createdById: omar.id, startAt: at('07:00'), endAt: at('08:00'), status: 'CANCELLED', cancelledAt: at('04:00') } });
    await prisma.roomBooking.create({ data: { roomId: r.id, title: 'Person cancel', organizerId: omar.id, createdById: omar.id, startAt: at('08:00'), endAt: at('09:00'), status: 'CANCELLED', cancelledAt: new Date('2026-11-20T08:00:00Z'), cancelledById: sara.id } });
    const rows = (await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' })).rows;
    expect(rows.map((x) => [x.title, x.cancelledBy])).toEqual([
      ['Old cancel', 'Not recorded'],
      ['System cancel', 'The system'],
      ['Person cancel', names[sara.id]],
    ]);
  });

  it('a meeting moved to another time: its old booking gives way in the name of who moved it', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const old = await prisma.roomBooking.findUniqueOrThrow({ where: { meetingId: m.id } });
    const hold = await rooms.holdForMeeting(omar, r.id, at('08:00'), at('09:00'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: sara.id });
    expect(await prisma.roomBooking.findUnique({ where: { id: old.id } })).toMatchObject({ status: 'CANCELLED', cancelledById: sara.id, meetingId: null });
  });
});

describe('the record is kept for good', () => {
  it('a room with booking history can’t be deleted (archive it instead); one with none can', async () => {
    const used = await room('Room 1');
    const b = await rooms.book(omar, { roomId: used.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up' });
    await rooms.cancelBooking(omar, b.id);
    const err = await rooms.deleteRoom(admin, used.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toBe('This room has booking history. Archive it instead to keep the record.');
    expect(await prisma.room.count({ where: { id: used.id } })).toBe(1);
    const listed = await rooms.listRooms(admin, {});
    expect(listed.find((x) => x.id === used.id)?.hasHistory).toBe(true);
    const spare = await room('Room 2');
    expect((await rooms.listRooms(admin, {})).find((x) => x.id === spare.id)?.hasHistory).toBe(false);
    await prisma.roomPhoto.create({ data: { roomId: spare.id, url: '/api/v1/files/public/x/room-pictures/a.webp' } });
    const gone = await rooms.deleteRoom(admin, spare.id);
    expect(gone.pictureUrls).toEqual(['/api/v1/files/public/x/room-pictures/a.webp']);
    expect(await prisma.room.count({ where: { id: spare.id } })).toBe(0);
    await expect(rooms.deleteRoom(omar, used.id)).rejects.toThrow();
  });

  it('owner, 4 Dec 2026: a room with door screens paired to it can’t be deleted, even with no history; unpaired, it can', async () => {
    const r = await room();
    const screen = await prisma.roomTablet.create({ data: { roomId: r.id, name: 'Door 1', createdById: admin.id, pairedAt: clock, tokenHash: `t-${r.id}` } });
    expect((await rooms.listRooms(admin, {})).find((x) => x.id === r.id)).toMatchObject({ hasHistory: false, pairedScreens: 1 });
    const err = await rooms.deleteRoom(admin, r.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toBe('This room has door screens paired to it. Unpair them first (Door screens on the room’s card).');
    expect(await prisma.room.count({ where: { id: r.id } })).toBe(1);
    // A screen waiting for its code doesn't count; an unpaired (revoked) one neither.
    await prisma.roomTablet.create({ data: { roomId: r.id, name: 'Door 2', createdById: admin.id } });
    await prisma.roomTablet.update({ where: { id: screen.id }, data: { revokedAt: clock } });
    expect((await rooms.listRooms(admin, {})).find((x) => x.id === r.id)?.pairedScreens).toBe(0);
    await rooms.deleteRoom(admin, r.id);
    expect(await prisma.room.count({ where: { id: r.id } })).toBe(0);
  });

  it('a room a meeting is planned in can’t be deleted either', async () => {
    const r = await room();
    await meeting(omar, r.id, '06:00', '07:00', '2027-03-01');
    await expect(rooms.deleteRoom(admin, r.id)).rejects.toThrow('This room has booking history. Archive it instead to keep the record.');
  });

  it('the database itself refuses to drop a room or a person with bookings; a meeting removed for good leaves its booking', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const b = await prisma.roomBooking.findUniqueOrThrow({ where: { meetingId: m.id } });
    await expect(prisma.room.delete({ where: { id: r.id } })).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.user.delete({ where: { id: omar.id } })).rejects.toMatchObject({ code: 'P2003' });
    await prisma.meeting.delete({ where: { id: m.id } });
    expect(await prisma.roomBooking.findUnique({ where: { id: b.id } })).toMatchObject({ meetingId: null, roomId: r.id, organizerId: omar.id });
  });
});

describe('the "Room bookings" record', () => {
  async function world() {
    const r1 = await room('Room 1');
    const r2 = await room('Room 2', { needsApproval: true });
    // Website, used in full (booked the day before, 9:05 AM Muscat).
    const web = await prisma.roomBooking.create({
      data: { roomId: r1.id, title: 'Catch-up', organizerId: omar.id, createdById: omar.id, startAt: at('05:00'), endAt: at('06:00'), status: 'CHECKED_IN', checkedInAt: at('05:03'), createdAt: at('05:05', '2027-01-11') },
    });
    // Door screen, ended early.
    await prisma.roomBooking.create({ data: { roomId: r1.id, organizerId: sara.id, createdById: sara.id, startAt: at('07:00'), endAt: at('08:00'), status: 'ENDED_EARLY', atDoor: true, freedAt: at('07:20') } });
    // A private meeting with three people, booked by the admin for Omar.
    const m = await meeting(omar, r2.id, '09:00', '10:30', '2027-01-12', { roomPrivate: true, title: 'Budget' });
    for (const userId of [omar.id, sara.id, admin.id]) await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId } });
    await prisma.roomBooking.create({ data: { roomId: r2.id, meetingId: m.id, organizerId: omar.id, createdById: admin.id, startAt: at('09:00'), endAt: at('10:30'), status: 'CONFIRMED', private: true, decidedById: admin.id, decidedAt: at('04:00') } });
    // Declined, and cancelled.
    await prisma.roomBooking.create({ data: { roomId: r2.id, title: 'Training', organizerId: sara.id, createdById: sara.id, startAt: at('11:00'), endAt: at('12:00'), status: 'DECLINED', decidedById: admin.id, decidedAt: at('04:30'), declineReason: 'Room is closed for cleaning' } });
    await prisma.roomBooking.create({ data: { roomId: r1.id, title: 'Interview', organizerId: sara.id, createdById: omar.id, startAt: at('12:00'), endAt: at('12:30'), status: 'CANCELLED', cancelledById: omar.id, cancelledAt: at('04:45') } });
    // A no-show, released.
    await prisma.roomBooking.create({ data: { roomId: r1.id, title: 'Stand-up', organizerId: omar.id, createdById: omar.id, startAt: at('04:00'), endAt: at('04:30'), status: 'RELEASED', freedAt: at('04:10') } });
    return { r1, r2, web, m };
  }

  it('one row per booking, sorted by start, with every fact', async () => {
    await world();
    clock = new Date('2027-01-12T13:00:00Z');
    const r = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' });
    expect(r.columns.map((c) => c.header)).toEqual([
      'Date', 'Start', 'End', 'Planned length (min)', 'Actual end', 'Used minutes', 'Building', 'Room', 'Meeting or booking', 'Company', 'Project', 'Organizer', 'Booked by', 'Booked on',
      'Source', 'People invited', 'Status', 'Meeting status', 'Checked in at', 'Decided by', 'Decided on', 'Decline reason', 'Cancelled by', 'Cancelled on', 'Notes',
    ]);
    expect(r.rows.map((x) => x.title)).toEqual(['Stand-up', 'Catch-up', 'Room booking', 'Budget (Private)', 'Training', 'Interview']);
    const [standUp, web, door, budget, training, interview] = r.rows;
    expect(web).toMatchObject({ day: '12 Jan 2027', start: '9:00 AM', end: '10:00 AM', planned: 60, actualEnd: '10:00 AM', used: 60, building: 'HQ', room: 'Room 1', organizer: names[omar.id], bookedBy: names[omar.id], bookedOn: '11 Jan 2027, 9:05 AM', source: 'Website', invited: null, status: 'Checked in', checkedIn: '9:03 AM' });
    expect(door).toMatchObject({ source: 'Door screen', status: 'Ended early', actualEnd: '11:20 AM', used: 20, planned: 60 });
    expect(standUp).toMatchObject({ status: 'Released (no check-in)', actualEnd: '8:10 AM', used: 0 });
    expect(budget).toMatchObject({ source: 'Meeting', invited: 3, room: 'Room 2', organizer: names[omar.id], bookedBy: names[admin.id], planned: 90, decidedBy: names[admin.id], decidedOn: '12 Jan 2027, 8:00 AM', status: 'Booked' });
    expect(training).toMatchObject({ status: 'Declined', decidedBy: names[admin.id], declineReason: 'Room is closed for cleaning', used: null, actualEnd: null });
    expect(interview).toMatchObject({ status: 'Cancelled', organizer: names[sara.id], bookedBy: names[omar.id], cancelledBy: names[omar.id], cancelledOn: '12 Jan 2027, 8:45 AM', used: null });
    // Owner, 4 Dec 2026: the meeting's own status for a meeting's booking; nothing for a room booked on its own.
    expect(budget!.meetingStatus).toBe('Scheduled');
    for (const x of [standUp, web, door, training, interview]) expect(x!.meetingStatus).toBeNull();
  });

  it('owner, 4 Dec 2026: meeting status in plain words — "Deleted" for a meeting in the Recycle Bin', async () => {
    const { m } = await world();
    clock = new Date('2027-01-12T13:00:00Z');
    const statusOf = async () => (await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' })).rows.find((x) => x.title === 'Budget (Private)')!.meetingStatus;
    for (const [status, word] of [['DRAFT', 'Draft'], ['IN_PROGRESS', 'In progress'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']] as const) {
      await prisma.meeting.update({ where: { id: m.id }, data: { status } });
      expect(await statusOf(), status).toBe(word);
    }
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'SCHEDULED', deletedAt: clock } });
    expect(await statusOf()).toBe('Deleted');
  });

  it('totals at the top: by status, hours booked and used, no-shows', async () => {
    await world();
    clock = new Date('2027-01-12T13:00:00Z');
    const r = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' });
    expect(r.summary).toEqual([
      { label: 'Bookings', value: '6' },
      { label: 'By status', value: 'Booked 1 · Checked in 1 · Released (no check-in) 1 · Ended early 1 · Cancelled 1 · Declined 1' },
      // Held bookings only (booked, checked in, ended early, released): 0.5 + 1 + 1 + 1.5 hours.
      { label: 'Hours booked', value: '4' },
      { label: 'Hours used', value: '2.8' },
      { label: 'No-shows', value: '1' },
    ]);
  });

  it('filters: a room, a person (organizer or booker) and a status; blank means all', async () => {
    const { r2 } = await world();
    clock = new Date('2027-01-12T13:00:00Z');
    const f = { from: '2027-01-12', to: '2027-01-12' };
    expect((await reports.report('bookings', { ...f, roomId: r2.id })).rows.map((x) => x.title)).toEqual(['Budget (Private)', 'Training']);
    // Omar organized three, and booked the interview for Sara.
    expect((await reports.report('bookings', { ...f, personId: omar.id })).rows.map((x) => x.title)).toEqual(['Stand-up', 'Catch-up', 'Budget (Private)', 'Interview']);
    expect((await reports.report('bookings', { ...f, status: 'CANCELLED' })).rows.map((x) => x.title)).toEqual(['Interview']);
    expect((await reports.report('bookings', { ...f, roomId: null, personId: null, status: null })).rows).toHaveLength(6);
  });

  it('a booking whose meeting was removed for good is still in the record', async () => {
    const { m } = await world();
    clock = new Date('2027-01-12T13:00:00Z');
    await prisma.meeting.delete({ where: { id: m.id } });
    const r = await reports.report('bookings', { from: '2027-01-12', to: '2027-01-12' });
    expect(r.rows).toHaveLength(6);
  });
});
