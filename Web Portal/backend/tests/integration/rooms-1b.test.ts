import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type RoomNotice, type RoomViewer } from '../../src/modules/rooms/rooms';
import { ONLINE_WITHIN_MS, RELEASE_WITHIN_MS, createDoor, forgetRoomPin } from '../../src/modules/rooms/room-door';
import { ForbiddenError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.28 Meeting rooms stage 1b: room rules, approvals, the door (PINs, screens, actions, QR) and the sweep.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RMB');
const notices: RoomNotice[] = [];
const emails: RoomNotice[] = [];
const history: Array<{ meetingId: string; action: string; actorId: string | null }> = [];
const changedRooms: string[] = [];
const companiesOf = new Map<string, string[] | null>();
// 2027-01-12 is a Tuesday. 06:00 UTC = 10:00 AM Muscat.
let clock = new Date('2027-01-12T05:00:00Z');
const rooms = createRooms({
  prisma,
  timeZone: 'Asia/Muscat',
  companyIdsOf: async (userId) => companiesOf.get(userId) ?? [],
  notify: async (n) => void notices.push(n),
  email: async (n) => void emails.push(n),
  history: async (e) => void history.push(e),
  onRoomChanged: (ids) => void changedRooms.push(...ids),
  now: () => clock,
});
const closedScreens: string[] = [];
const door = createDoor({ prisma, rooms, pinKey: 'test-pin-key', appUrl: 'http://localhost:4812', notify: async (n) => void notices.push(n), history: async (e) => void history.push(e), onTabletRevoked: (id) => void closedScreens.push(id), now: () => clock });

let contoso: Company;
let admin: RoomViewer;
let omar: RoomViewer;
let sara: RoomViewer;
const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);

async function cleanAll() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RMB' } } } } });
  const people = (await prisma.user.findMany({ where: { email: { endsWith: '@rmb.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.roomPin.deleteMany({ where: { userId: { in: people } } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: people } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RMB' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RMB' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RMB' } } });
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
  emails.length = 0;
  history.length = 0;
  changedRooms.length = 0;
  closedScreens.length = 0;
  clock = new Date('2027-01-12T05:00:00Z');
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RMBC${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  const s = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  sara = { id: s.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  companiesOf.set(a.id, null).set(o.id, [contoso.id]).set(s.id, [contoso.id]);
});

async function room(extra: Record<string, unknown> = {}, name = 'Room 1') {
  const hq = (await prisma.building.findFirst({ where: { companyId: contoso.id } })) ?? (await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'HQ', timeZone: 'Asia/Muscat' }));
  return rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name, ...extra });
}
async function meeting(by: RoomViewer, roomId: string | null, start: string, end: string, day = '2027-01-12', extra: Record<string, unknown> = {}) {
  return prisma.meeting.create({ data: { title: `Site review ${start}`, organizerId: by.id, createdById: by.id, status: 'SCHEDULED', startAt: at(start, day), endAt: at(end, day), roomId, ...extra } });
}

describe('room rules', () => {
  it('an administrator saves the rules and door settings; unknown companies are refused', async () => {
    const r = await room({ openFrom: 480, openUntil: 1080, openDays: [0, 1, 2, 3, 4], minLength: 15, maxLength: 120, bookAheadDays: 30, whoMayBook: 'people', bookerIds: [omar.id], needsApproval: true, doorCheckIn: true, doorIdentify: 'QR', checkInGrace: 5, privateAllowed: false });
    expect(r).toMatchObject({ openFrom: 480, openUntil: 1080, openDays: [0, 1, 2, 3, 4], bookAheadDays: 30, whoMayBook: 'people', bookerIds: [omar.id], needsApproval: true, doorCheckIn: true, doorIdentify: 'QR', checkInGrace: 5, privateAllowed: false, doorBookNow: false });
    await expect(room({ limitTo: ['no-such-company'] }, 'Room 2')).rejects.toThrow('A room can only be limited to its building’s companies.');
    await expect(room({ openFrom: 600, openUntil: 540 }, 'Room 3')).rejects.toThrow('The room’s hours must end after they start.');
  });

  it('a partial save keeps what it doesn’t send (sharing, bookable, equipment, lengths, floor, seats, colour)', async () => {
    const r = await room({ floor: '3', capacity: 8, colour: '#1F6F8B', equipment: ['Screen'], bookable: false, defaultLength: 30, bufferMinutes: 10, limitTo: [contoso.id] });
    const again = await rooms.saveRoom(admin, { id: r.id, companyId: contoso.id, buildingId: r.buildingId, name: 'Room 1 renamed' });
    expect(again).toMatchObject({ name: 'Room 1 renamed', floor: '3', capacity: 8, colour: '#1F6F8B', equipment: ['Screen'], bookable: false, defaultLength: 30, bufferMinutes: 10, limitTo: [contoso.id] });
    // Sent values (nulls included) still change them.
    const cleared = await rooms.saveRoom(admin, { id: r.id, companyId: contoso.id, buildingId: r.buildingId, name: 'Room 1', floor: null, capacity: null, colour: null, limitTo: null, equipment: [] });
    expect(cleared).toMatchObject({ floor: null, capacity: null, colour: null, limitTo: null, equipment: [], bookable: false, defaultLength: 30 });
  });

  it('who may book: chosen people only — others don’t see the room', async () => {
    const r = await room({ whoMayBook: 'people', bookerIds: [omar.id] });
    expect((await rooms.bookableRooms(omar)).map((x) => x.id)).toContain(r.id);
    expect((await rooms.bookableRooms(sara)).map((x) => x.id)).not.toContain(r.id);
    await expect(rooms.book(sara, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up' })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('hours, length and book-ahead are enforced for room-only bookings and meeting holds', async () => {
    const r = await room({ openFrom: 480, openUntil: 1080, maxLength: 60, bookAheadDays: 7 });
    await expect(rooms.book(omar, { roomId: r.id, startAt: at('03:00', '2027-01-13'), endAt: at('04:00', '2027-01-13'), title: 'Early' })).rejects.toThrow('Room 1 can be booked from 8:00 AM to 6:00 PM.');
    await expect(rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('08:00'), title: 'Long' })).rejects.toThrow('Room 1 can be booked for up to 1 hour.');
    await expect(rooms.holdForMeeting(omar, r.id, at('06:00', '2027-01-25'), at('07:00', '2027-01-25'), {})).rejects.toThrow('Room 1 can be booked up to 7 days ahead.');
    expect((await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Fine' })).status).toBe('CONFIRMED');
    expect(changedRooms).toContain(r.id);
  });

  it('reconcile: a date beyond book-ahead gets no booking yet (booked later); a closed day is "No room"', async () => {
    const r = await room({ bookAheadDays: 7, openDays: [0, 1, 2, 3, 4] });
    const far = await meeting(omar, r.id, '06:00', '07:00', '2027-01-26');
    const friday = await meeting(omar, r.id, '06:00', '07:00', '2027-01-15');
    const { clashes } = await rooms.reconcile([far.id, friday.id]);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: far.id } })).toBeNull();
    expect((await prisma.meeting.findUnique({ where: { id: far.id } }))!.roomId).toBe(r.id);
    expect(clashes.map((c) => c.meetingId)).toEqual([friday.id]);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: friday.id } })).toMatchObject({ status: 'CLASH', clashNote: 'Room 1 can’t be booked on Friday.' });
    // The daily job, once the date is within 7 days.
    clock = new Date('2027-01-20T05:00:00Z');
    await rooms.reconcile([far.id]);
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: far.id } }))?.status).toBe('CONFIRMED');
  });

  it('the clash bell uses the building’s time zone and skips the organizer who made the save', async () => {
    const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, name: 'London office', timeZone: 'Europe/London' });
    const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Room 9' });
    await rooms.book(sara, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Taken' });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id], { actorId: omar.id });
    expect(notices.filter((n) => n.title === 'Some meetings have no room')).toEqual([]);
    const m2 = await meeting(omar, r.id, '06:15', '07:00');
    await rooms.reconcile([m2.id]);
    const bell = notices.find((n) => n.title === 'Some meetings have no room')!;
    expect(bell.body).toContain('6:15 am'); // London time, not Muscat's 10:15
  });
});

describe('approvals', () => {
  it('a booking in an approval room waits (and holds the room); admins are told; approve tells the organizer by bell and email', async () => {
    const r = await room({ needsApproval: true });
    const b = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Board prep' });
    expect(b.status).toBe('PENDING');
    expect(notices.some((n) => n.userId === admin.id && n.title === 'Room bookings waiting for approval' && n.entityType === 'room-approvals')).toBe(true);
    await expect(rooms.book(sara, { roomId: r.id, startAt: at('06:30'), endAt: at('07:30'), title: 'Clash' })).rejects.toThrow(/booked/);
    expect((await rooms.approvals(admin)).map((p) => p.id)).toEqual([b.id]);
    await expect(rooms.approvals(omar)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rooms.decide(admin, { ids: [b.id], decision: 'approve' })).toEqual({ decided: 1 });
    expect((await prisma.roomBooking.findUnique({ where: { id: b.id } }))?.status).toBe('CONFIRMED');
    expect(notices.some((n) => n.userId === omar.id && n.title === 'Room booking approved')).toBe(true);
    expect(emails.some((n) => n.userId === omar.id && n.title === 'Room booking approved')).toBe(true);
  });

  it('the day view keeps finished bookings: ended early and released ones show until they were freed; cancelled ones don’t', async () => {
    const r = await room();
    const ended = await rooms.book(omar, { roomId: r.id, startAt: at('05:00'), endAt: at('06:00'), title: 'Ended early' });
    const freed = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Nobody came' });
    const gone = await rooms.book(omar, { roomId: r.id, startAt: at('07:00'), endAt: at('08:00'), title: 'Cancelled' });
    await prisma.roomBooking.update({ where: { id: ended.id }, data: { status: 'ENDED_EARLY', freedAt: at('05:40') } });
    await prisma.roomBooking.update({ where: { id: freed.id }, data: { status: 'RELEASED', freedAt: at('06:10') } });
    await prisma.roomBooking.update({ where: { id: gone.id }, data: { status: 'CANCELLED' } });
    const { bookings } = await rooms.day(omar, { date: '2027-01-12' });
    expect(bookings.find((b) => b.id === ended.id)).toMatchObject({ status: 'ENDED_EARLY', startAt: at('05:00').toISOString(), endAt: at('05:40').toISOString() });
    expect(bookings.find((b) => b.id === freed.id)).toMatchObject({ status: 'RELEASED', endAt: at('06:10').toISOString() });
    expect(bookings.some((b) => b.id === gone.id)).toBe(false);
    // The freed time is free again.
    expect((await rooms.book(sara, { roomId: r.id, startAt: at('06:15'), endAt: at('06:45'), title: 'Took the free room' })).status).toBe('CONFIRMED');
  });

  it('Room approvals carry the room’s details, when it was asked for, the organizer’s job title and how many are invited', async () => {
    const r = await room({ needsApproval: true, floor: '3', capacity: 6, equipment: ['Screen', 'Video call'], seatingStyle: 'BOARDROOM' });
    await prisma.user.update({ where: { id: omar.id }, data: { jobTitle: 'Site engineer' } });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await prisma.meetingAttendee.createMany({ data: [{ meetingId: m.id, userId: sara.id }, { meetingId: m.id, externalName: 'Guest', externalEmail: 'guest@acme.test' }] });
    await rooms.reconcile([m.id]);
    const b = await rooms.book(omar, { roomId: r.id, startAt: at('08:00'), endAt: at('08:30'), title: 'Quick chat', private: true });
    const list = await rooms.approvals(admin);
    const forMeeting = list.find((p) => p.meetingId === m.id)!;
    expect(forMeeting.room).toMatchObject({ id: r.id, floor: '3', capacity: 6, equipment: ['Screen', 'Video call'], seatingStyle: 'BOARDROOM', coverUrl: null });
    expect(forMeeting).toMatchObject({ organizerJobTitle: 'Site engineer', invited: 2, private: false });
    expect(Date.parse(forMeeting.requestedAt)).not.toBeNaN();
    expect(list.find((p) => p.id === b.id)).toMatchObject({ invited: null, private: true, title: 'Quick chat' });
  });

  it('declining needs a reason; a declined meeting shows "No room booked" and the reason; History records it', async () => {
    const r = await room({ needsApproval: true });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const b = (await prisma.roomBooking.findUnique({ where: { meetingId: m.id } }))!;
    expect(b.status).toBe('PENDING');
    await expect(rooms.decide(admin, { ids: [b.id], decision: 'decline' })).rejects.toThrow('Say why the booking is declined.');
    await rooms.decide(admin, { ids: [b.id], decision: 'decline', reason: 'The board meets then.' });
    expect(await prisma.meeting.findUnique({ where: { id: m.id } })).toMatchObject({ roomId: null, location: 'No room booked' });
    expect((await rooms.meetingRooms([m.id])).get(m.id)?.roomBooking).toMatchObject({ status: 'DECLINED', declineReason: 'The board meets then.' });
    expect(emails.find((n) => n.title === 'Room booking declined')?.body).toContain('Reason: The board meets then.');
    expect(history.some((h) => h.meetingId === m.id && h.action === 'room.declined')).toBe(true);
    // A re-save doesn't lose the notice.
    await rooms.reconcile([m.id]);
    expect((await prisma.roomBooking.findUnique({ where: { id: b.id } }))?.status).toBe('DECLINED');
  });

  it('administrators’ own bookings don’t wait; still undecided at the start → declined by the sweep', async () => {
    const r = await room({ needsApproval: true });
    expect((await rooms.book(admin, { roomId: r.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Admin' })).status).toBe('CONFIRMED');
    const b = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Late' });
    clock = at('06:00');
    expect((await door.sweep()).declined).toBe(1);
    expect(await prisma.roomBooking.findUnique({ where: { id: b.id } })).toMatchObject({ status: 'DECLINED', declineReason: 'No administrator decided before the start time.' });
  });
});

describe('the door', () => {
  async function paired(extra: Record<string, unknown> = {}) {
    const r = await room({ doorBookNow: true, doorCheckIn: true, doorEndEarly: true, doorExtend: true, ...extra });
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door 1' });
    const { token, tablet } = await door.pair(code.toLowerCase());
    return { r, token, tablet };
  }

  it('pairing: a one-time code (15 minutes) gives a token; employees can’t add screens; a revoked token stops working', async () => {
    const r = await room();
    await expect(door.createTablet(omar, { roomId: r.id, name: 'Door' })).rejects.toBeInstanceOf(ForbiddenError);
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    clock = new Date(clock.getTime() + 16 * 60_000);
    await expect(door.pair(code)).rejects.toThrow(/didn’t work/);
    const { tablet } = await door.createTablet(admin, { roomId: r.id, name: 'Door 2' });
    const again = await door.newPairingCode(admin, tablet.id);
    const { token } = await door.pair(again.code);
    await expect(door.pair(again.code)).rejects.toThrow(/didn’t work/);
    expect((await door.authenticate(token))?.roomId).toBe(r.id);
    expect((await prisma.roomTablet.findUnique({ where: { id: tablet.id } }))?.tokenHash).not.toContain(token.slice(4));
    await door.revokeTablet(admin, tablet.id);
    expect(await door.authenticate(token)).toBeNull();
  });

  it('pairing again closes the old device’s live connection (its token stops working)', async () => {
    const r = await room();
    const { code, tablet } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const first = await door.pair(code);
    expect(closedScreens).toEqual([]);
    const again = await door.newPairingCode(admin, tablet.id);
    await door.pair(again.code);
    expect(closedScreens).toEqual([tablet.id]);
    expect(await door.authenticate(first.token)).toBeNull();
  });

  it('an administrator’s code: unlock checks it without pairing anything; unpair at the door needs this screen’s code and raises no offline alert', async () => {
    const r = await room();
    // Leave kiosk mode on an unpaired tablet: the code is checked and used up — no screen becomes paired.
    const { code: waitingCode, tablet: waiting } = await door.createTablet(admin, { roomId: r.id, name: 'Spare' });
    await expect(door.checkAdminCode('ZZZZ-ZZZZ', null)).rejects.toThrow(/didn’t work/);
    await door.checkAdminCode(waitingCode, null);
    const spare = await prisma.roomTablet.findUnique({ where: { id: waiting.id } });
    expect(spare).toMatchObject({ pairedAt: null, tokenHash: null, pairingCodeHash: null });
    await expect(door.checkAdminCode(waitingCode, null)).rejects.toThrow(/didn’t work/);
    // Unpair at the door: a passer-by can't; another screen's code isn't enough; this screen's code is.
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const { token, tablet } = await door.pair(code);
    await expect(door.unpairSelf(tablet, '')).rejects.toThrow(/didn’t work/);
    const other = await door.createTablet(admin, { roomId: r.id, name: 'Other' });
    await expect(door.unpairSelf(tablet, other.code)).rejects.toThrow(/didn’t work/);
    expect(await door.authenticate(token)).not.toBeNull();
    const mine = await door.newPairingCode(admin, tablet.id);
    await door.unpairSelf(tablet, mine.code);
    expect(await door.authenticate(token)).toBeNull();
    clock = new Date(clock.getTime() + 60 * 60_000);
    expect((await door.sweep()).offline).toBe(0);
    expect((await door.listTablets(admin, r.id)).find((x) => x.id === tablet.id)?.state).toBe('WAITING');
  });

  it('status: busy with the current meeting, the rest of today, private ones as "Booked"', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '05:00', '06:00');
    const secret = await meeting(sara, r.id, '07:00', '08:00', '2027-01-12', { roomPrivate: true });
    await rooms.reconcile([m.id, secret.id]);
    clock = at('05:20');
    const s = await door.status(tablet);
    expect(s.state).toBe('BUSY');
    expect(s.current?.title).toBe('Site review 05:00');
    expect(s.today.map((b) => b.title)).toEqual(['Site review 05:00', 'Booked']);
    expect(s.today[1]!.organizerName).toBeNull();
    expect(s.extend).toEqual([15, 30]);
    expect((await prisma.roomTablet.findUnique({ where: { id: tablet.id } }))?.lastSeenAt).toEqual(clock);
  });

  it('stage 2: a new meeting’s hold tells the door again once the meeting has it (its title, not "Booked"); the status carries the room’s hours', async () => {
    const { r, tablet } = await paired();
    await prisma.room.update({ where: { id: r.id }, data: { openFrom: 480, openUntil: 1080, openDays: [0, 1, 2, 3, 4] } });
    const hold = await rooms.holdForMeeting(omar, r.id, at('07:00'), at('08:00'), {});
    changedRooms.length = 0;
    const m = await meeting(omar, r.id, '07:00', '08:00');
    await rooms.attachHold(hold.bookingId!, m.id);
    expect(changedRooms).toEqual([r.id]);
    const s = await door.status(tablet);
    expect(s.today.map((b) => b.title)).toEqual(['Site review 07:00']);
    expect(s.hours).toEqual({ openFrom: 480, openUntil: 1080, openDays: [0, 1, 2, 3, 4] });
  });

  it('PIN: everyone starts with 1234; each person chooses 4–6 digits (not unique, kept hashed); Back to 1234', async () => {
    expect(await door.pinStatus(omar.id)).toMatchObject({ isDefault: true });
    await expect(door.setPin(omar.id, '123')).rejects.toThrow('Your room PIN must be 4 to 6 digits.');
    await expect(door.setPin(omar.id, '1234567')).rejects.toThrow('Your room PIN must be 4 to 6 digits.');
    await expect(door.setPin(omar.id, '12a4')).rejects.toThrow('Your room PIN must be 4 to 6 digits.');
    await door.setPin(omar.id, '4321');
    await door.setPin(sara.id, '4321'); // two people may choose the same PIN
    expect(await door.pinStatus(omar.id)).toMatchObject({ isDefault: false });
    const rows = await prisma.roomPin.findMany({ where: { userId: { in: [omar.id, sara.id] } } });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.pinHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.pinHash).not.toBe(rows[1]!.pinHash); // keyed per person
    // Choosing 1234 again, or Back to 1234, is the starting PIN.
    await door.setPin(sara.id, '1234');
    expect(await door.pinStatus(sara.id)).toMatchObject({ isDefault: true });
    await door.resetPin(omar.id);
    expect(await door.pinStatus(omar.id)).toMatchObject({ isDefault: true });
  });

  it('the door lists the booking’s people (organizer + invited, not declined); a private booking shows only the organizer’s first name', async () => {
    const { r, tablet } = await paired({ privateAllowed: true });
    const m = await meeting(omar, r.id, '05:05', '06:00');
    const stranger = await w.user();
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: sara.id } });
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: stranger.id, response: 'DECLINED' } });
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, externalName: 'Visitor', externalEmail: 'v@example.com' } });
    await rooms.reconcile([m.id]);
    clock = at('05:10');
    const name = async (id: string) => {
      const u = (await prisma.user.findUnique({ where: { id } }))!;
      return { first: u.firstName, full: `${u.firstName} ${u.lastName}`.trim() };
    };
    const s = await door.status(tablet);
    expect(s.current!.people).toEqual([
      { id: omar.id, name: (await name(omar.id)).full },
      { id: sara.id, name: (await name(sara.id)).full },
    ]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { private: true } });
    const p = await door.status(tablet);
    expect(p.current!.people).toEqual([{ id: omar.id, name: (await name(omar.id)).first }]);
    // A room-only booking: its booker.
    await rooms.book(sara, { roomId: r.id, startAt: at('06:30'), endAt: at('07:00'), title: 'Catch-up' });
    expect((await door.status(tablet)).next!.people).toEqual([{ id: sara.id, name: (await name(sara.id)).full }]);
    // The rest of the day carries no names.
    expect((await door.status(tablet)).today.every((x) => x.people.length === 0)).toBe(true);
  });

  it('door design: each booking carries the booker’s company (project → meeting → organizer); none when private or booked at the door', async () => {
    const { r, tablet } = await paired({ privateAllowed: true });
    await prisma.company.update({ where: { id: contoso.id }, data: { logoUrl: '/uploads/company-logos/contoso.png' } });
    const fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${contoso.code}`, code: `RMBF${contoso.code.slice(-4)}` } });
    await prisma.user.update({ where: { id: omar.id }, data: { primaryCompanyId: contoso.id } });
    await prisma.companyMember.create({ data: { companyId: contoso.id, userId: sara.id } });
    const { p } = await w.project(omar.id);
    await prisma.project.update({ where: { id: p.id }, data: { mainCompanyId: fabrikam.id } });
    const inProject = await meeting(omar, r.id, '05:00', '06:00', '2027-01-12', { projectId: p.id });
    const own = await meeting(omar, r.id, '06:30', '07:00');
    const secret = await meeting(omar, r.id, '07:30', '08:00', '2027-01-12', { roomPrivate: true });
    await rooms.reconcile([inProject.id, own.id, secret.id]);
    await rooms.book(sara, { roomId: r.id, startAt: at('08:30'), endAt: at('09:00'), title: 'Catch-up' });
    clock = at('05:10');
    const s = await door.status(tablet);
    expect(s.current!.company).toEqual({ id: fabrikam.id, name: fabrikam.name, logoUrl: null });
    expect(s.next!.company).toEqual({ id: contoso.id, name: contoso.name, logoUrl: '/uploads/company-logos/contoso.png' });
    expect(s.today.map((b) => b.company?.id ?? null)).toEqual([fabrikam.id, contoso.id, null, contoso.id]);
    // Booked at the door: the screen's administrator's booking, so no company.
    clock = at('06:05');
    await door.act(tablet, { action: 'BOOK_NOW', minutes: 15 });
    expect((await door.status(tablet)).current).toMatchObject({ title: 'Booked at the door', organizerName: null, company: null });
  });

  it('Book now needs no PIN: the booking is the administrator’s who added the screen', async () => {
    const { tablet } = await paired();
    const done = await door.act(tablet, { action: 'BOOK_NOW', minutes: 30 });
    expect(done.message).toBe('Booked until 9:30 AM.');
    expect(await prisma.roomBooking.findFirst({ where: { roomId: tablet.roomId, atDoor: true } })).toMatchObject({ organizerId: admin.id, title: 'Booked at the door', status: 'CHECKED_IN' });
  });

  it('owner 4 Dec: a booking made at the door — any active staff member who may book the room acts with their own PIN (logged); not a client, not a stopped account', async () => {
    const { r, tablet } = await paired();
    await prisma.companyMember.createMany({ data: [{ companyId: contoso.id, userId: omar.id }, { companyId: contoso.id, userId: sara.id }] });
    const clientRole = await prisma.role.upsert({ where: { name: 'CLIENT' }, update: {}, create: { name: 'CLIENT' } });
    const client = await w.user();
    await prisma.userRole.create({ data: { userId: client.id, roleId: clientRole.id } });
    await prisma.companyMember.create({ data: { companyId: contoso.id, userId: client.id } });
    companiesOf.set(client.id, [contoso.id]);
    const gone = await w.user();
    await prisma.user.update({ where: { id: gone.id }, data: { status: 'SUSPENDED' } });
    await prisma.companyMember.create({ data: { companyId: contoso.id, userId: gone.id } });
    companiesOf.set(gone.id, [contoso.id]);
    await door.act(tablet, { action: 'BOOK_NOW', minutes: 30 });
    const s = await door.status(tablet);
    expect(s.current).toMatchObject({ atDoor: true, title: 'Booked at the door' });

    // The list: staff who may book the room (search by name), never a client or a stopped account.
    const list = await door.staffList(tablet, {});
    const ids = list.people.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([omar.id, sara.id]));
    expect(ids).not.toContain(client.id);
    expect(ids).not.toContain(gone.id);
    const sName = (await prisma.user.findUnique({ where: { id: sara.id } }))!.lastName;
    expect((await door.staffList(tablet, { q: `Test ${sName}` })).people.map((p) => p.id)).toEqual([sara.id]);

    // Sara was not on the booking: her PIN works for a door booking; a wrong PIN, a client or a stopped account don't.
    await expect(door.act(tablet, { action: 'EXTEND', minutes: 15, userId: sara.id, pin: '0000' })).rejects.toThrow('That PIN didn’t work here.');
    await expect(door.act(tablet, { action: 'EXTEND', minutes: 15, userId: client.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    await expect(door.act(tablet, { action: 'EXTEND', minutes: 15, userId: gone.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    const done = await door.act(tablet, { action: 'END_EARLY', userId: sara.id, pin: '1234' });
    expect(done.message).toBe('The room is free again. Thank you.');
    const b = await prisma.roomBooking.findFirst({ where: { roomId: r.id, atDoor: true } });
    expect(b?.status).toBe('ENDED_EARLY');
    expect(await prisma.auditLog.findFirst({ where: { module: 'rooms', entityId: b!.id, action: 'room.ended_early' } })).toMatchObject({ userId: sara.id });
    await prisma.auditLog.deleteMany({ where: { module: 'rooms', entityId: b!.id } });
  });

  it('1.28.1: a door booking in a building of several companies — staff of its second company are listed and act; others are not', async () => {
    const n = Date.now().toString(36).slice(-4).toUpperCase();
    const fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RMBF${n}` } });
    const northwind = await prisma.company.create({ data: { name: `Northwind ${n}`, code: `RMBN${n}` } });
    const { r, tablet } = await paired();
    await rooms.saveBuilding(admin, { id: r.buildingId, companyId: contoso.id, companies: [contoso.id, fabrikam.id], name: 'HQ', timeZone: 'Asia/Muscat' });
    const lina = await w.user(); // Fabrikam (the building's second company)
    const noor = await w.user(); // Northwind (not one of the building's companies)
    await prisma.companyMember.createMany({ data: [{ companyId: fabrikam.id, userId: lina.id }, { companyId: northwind.id, userId: noor.id }] });
    companiesOf.set(lina.id, [fabrikam.id]).set(noor.id, [northwind.id]);
    await door.act(tablet, { action: 'BOOK_NOW', minutes: 30 });

    const ids = (await door.staffList(tablet, {})).people.map((p) => p.id);
    expect(ids).toContain(lina.id);
    expect(ids).not.toContain(noor.id);
    await expect(door.act(tablet, { action: 'EXTEND', minutes: 15, userId: noor.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    expect((await door.act(tablet, { action: 'END_EARLY', userId: lina.id, pin: '1234' })).message).toBe('The room is free again. Thank you.');

    // The room limited to Contoso: Fabrikam staff drop off the list too.
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: r.name, limitTo: [contoso.id] });
    await door.act(tablet, { action: 'BOOK_NOW', minutes: 30 }); // the list is only for a booking made at the door
    expect((await door.staffList(tablet, {})).people.map((p) => p.id)).not.toContain(lina.id);
    await prisma.auditLog.deleteMany({ where: { module: 'rooms', userId: lina.id } });
    await prisma.companyMember.deleteMany({ where: { userId: { in: [lina.id, noor.id] } } });
  });

  it('1.28.1 review: the "Who are you?" list answers only for a PIN room whose booking now was made at the door — never writes the screen’s last-seen', async () => {
    const { r, tablet } = await paired();
    await prisma.companyMember.createMany({ data: [{ companyId: contoso.id, userId: omar.id }, { companyId: contoso.id, userId: sara.id }] });
    // Nothing booked, or a booking made on the website: no list.
    await expect(door.staffList(tablet, {})).rejects.toThrow('The list of names is only for a booking made at the door.');
    const m = await meeting(omar, r.id, '05:00', '06:00');
    await rooms.reconcile([m.id]);
    await expect(door.staffList(tablet, {})).rejects.toThrow('The list of names is only for a booking made at the door.');
    await prisma.meeting.delete({ where: { id: m.id } });
    await prisma.roomBooking.deleteMany({ where: { roomId: r.id } });
    // Booked at the door: the list.
    await door.act(tablet, { action: 'BOOK_NOW', minutes: 30 });
    const old = new Date('2027-01-01T00:00:00Z');
    await prisma.roomTablet.update({ where: { id: tablet.id }, data: { lastSeenAt: old } });
    expect((await door.staffList(tablet, {})).people.map((p) => p.id)).toEqual(expect.arrayContaining([omar.id, sara.id]));
    expect((await prisma.roomTablet.findUnique({ where: { id: tablet.id } }))?.lastSeenAt).toEqual(old);
    // Owner decision (Dec 2026): each name carries the person's job title (shown small under it; null when none),
    // never their username; typing the job title finds them, typing the username doesn't.
    const handle = `sara${Date.now().toString(36)}`;
    const title = `Surveyor ${Date.now().toString(36)}`;
    await prisma.user.update({ where: { id: sara.id }, data: { username: handle, jobTitle: title } });
    await prisma.user.update({ where: { id: omar.id }, data: { jobTitle: null } });
    const all = await door.staffList(tablet, {});
    const saraRow = all.people.find((p) => p.id === sara.id)!;
    expect(Object.keys(saraRow).sort()).toEqual(['avatarUrl', 'id', 'jobTitle', 'name']);
    expect(saraRow).toMatchObject({ jobTitle: title });
    expect(all.people.find((p) => p.id === omar.id)).toMatchObject({ jobTitle: null });
    expect((await door.staffList(tablet, { q: title })).people).toEqual([expect.objectContaining({ id: sara.id, jobTitle: title })]);
    expect((await door.staffList(tablet, { q: handle })).people).toEqual([]);
    // A room that doesn't ask for a PIN: no list either.
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: r.name, doorIdentify: 'ANYONE' });
    await expect(door.staffList(tablet, {})).rejects.toThrow('The list of names is only for a booking made at the door.');
  });

  it('1.28.1 review: the door list is exactly the people rooms.mayBook allows (companies, limit, chosen people, roles)', async () => {
    const n = Date.now().toString(36).slice(-4).toUpperCase();
    const fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RMBF${n}` } });
    const northwind = await prisma.company.create({ data: { name: `Northwind ${n}`, code: `RMBN${n}` } });
    const { r, tablet } = await paired();
    await rooms.saveBuilding(admin, { id: r.buildingId, companyId: contoso.id, companies: [contoso.id, fabrikam.id], name: 'HQ', timeZone: 'Asia/Muscat' });
    const lina = await w.user();
    const noor = await w.user();
    const boss = await w.user(true);
    const nobody = await w.user(); // no company at all
    await prisma.companyMember.createMany({ data: [{ companyId: contoso.id, userId: omar.id }, { companyId: contoso.id, userId: sara.id }, { companyId: fabrikam.id, userId: lina.id }, { companyId: northwind.id, userId: noor.id }] });
    companiesOf.set(lina.id, [fabrikam.id]).set(noor.id, [northwind.id]).set(boss.id, null);
    await door.act(tablet, { action: 'BOOK_NOW', minutes: 30 });
    const people = [omar.id, sara.id, lina.id, noor.id, boss.id, nobody.id, admin.id];
    const compare = async (label: string) => {
      const room = await rooms.loadRoom(r.id);
      for (const id of people) {
        const u = (await prisma.user.findUnique({ where: { id } }))!;
        const listed = (await door.staffList(tablet, { q: u.lastName })).people.some((p) => p.id === id);
        const roles = (await prisma.userRole.findMany({ where: { userId: id }, select: { role: { select: { name: true } } } })).map((x) => x.role.name);
        expect({ label, id, listed }).toEqual({ label, id, listed: await rooms.mayBook({ id, roles }, room) });
      }
    };
    await compare('everyone in the building');
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: r.name, limitTo: [fabrikam.id] });
    await compare('limited to Fabrikam');
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: r.name, limitTo: null, whoMayBook: 'people', bookerIds: [sara.id, noor.id] });
    await compare('chosen people');
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: r.name, whoMayBook: 'roles', bookerRoles: ['EMPLOYEE'] });
    await compare('employees');
    await rooms.saveBuilding(admin, { id: r.buildingId, companyId: contoso.id, companies: 'all', name: 'HQ', timeZone: 'Asia/Muscat' });
    await compare('every company');
    // 1.28.1 e2e: every company AND everyone may book — no restriction at all (an empty filter inside the OR was
    // dropped by Prisma, so only administrators were listed).
    await rooms.saveRoom(admin, { id: r.id, buildingId: r.buildingId, name: r.name, whoMayBook: 'everyone' });
    await compare('every company, everyone');
    expect((await door.staffList(tablet, { q: (await prisma.user.findUnique({ where: { id: nobody.id } }))!.lastName })).people.map((p) => p.id)).toEqual([nobody.id]);
    await prisma.companyMember.deleteMany({ where: { userId: { in: [lina.id, noor.id] } } });
  });

  it('owner 4 Dec: a booking made on the website still takes only its own people at the door', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '05:00', '06:00');
    await rooms.reconcile([m.id]);
    clock = at('05:10');
    expect((await door.status(tablet)).current).toMatchObject({ atDoor: false });
    await expect(door.act(tablet, { action: 'END_EARLY', userId: sara.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    expect((await door.act(tablet, { action: 'END_EARLY', userId: omar.id, pin: '1234' })).message).toBe('The room is free again. Thank you.');
  });

  it('security review: an administrator not on a website booking can’t act on it at the door by PIN', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '05:00', '06:00');
    await rooms.reconcile([m.id]);
    clock = at('05:10');
    await expect(door.act(tablet, { action: 'END_EARLY', userId: admin.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: m.id } })).toMatchObject({ status: 'CONFIRMED' });
  });

  it('security review: wrong PINs are counted atomically (parallel guesses lock) and per person (another’s correct PIN clears nothing)', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '05:00', '06:00');
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: sara.id } });
    await rooms.reconcile([m.id]);
    clock = at('05:10');
    for (let i = 0; i < 4; i++) await expect(door.act(tablet, { action: 'EXTEND', minutes: 15, userId: sara.id, pin: '0000' })).rejects.toThrow('That PIN didn’t work here.');
    await door.act(tablet, { action: 'EXTEND', minutes: 15, userId: omar.id, pin: '1234' });
    await expect(door.act(tablet, { action: 'EXTEND', minutes: 15, userId: sara.id, pin: '0001' })).rejects.toThrow('Too many wrong PINs. Try again in 5 minutes.');
    clock = new Date(clock.getTime() + 5 * 60_000 + 1000);
    const tries = await Promise.allSettled(Array.from({ length: 8 }, () => door.act(tablet, { action: 'END_EARLY', userId: omar.id, pin: '0000' })));
    const codes = tries.map((x) => (x.status === 'rejected' ? (x.reason as { code?: string }).code : 'OK'));
    expect(codes.filter((c) => c === 'WRONG_PIN').length).toBeLessThan(5);
    expect(codes).toContain('PIN_LOCKED');
    await expect(door.act(tablet, { action: 'END_EARLY', userId: omar.id, pin: '1234' })).rejects.toThrow(/Too many wrong PINs/);
  });

  it('security review: turning "private allowed" off keeps existing private bookings private (door and day view), refuses new ones', async () => {
    const { r, tablet } = await paired({ privateAllowed: true });
    const secret = await meeting(omar, r.id, '05:00', '06:00', '2027-01-12', { roomPrivate: true });
    await prisma.meetingAttendee.create({ data: { meetingId: secret.id, userId: sara.id } });
    await rooms.reconcile([secret.id]);
    await prisma.room.update({ where: { id: r.id }, data: { privateAllowed: false } });
    await prisma.meeting.update({ where: { id: secret.id }, data: { title: 'Secret renamed' } });
    await rooms.reconcile([secret.id]);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: secret.id } })).toMatchObject({ private: true });
    clock = at('05:10');
    const s = await door.status(tablet);
    expect(s.current).toMatchObject({ title: 'Booked', organizerName: null, private: true });
    // The day view: others don't see a private booking's title.
    const day = await rooms.day(sara, { date: '2027-01-12' });
    expect(day.bookings.find((b) => b.meetingId === secret.id)).toMatchObject({ title: null, private: true });
    // A new private meeting in this room is not private.
    const later = await meeting(omar, r.id, '07:00', '08:00', '2027-01-12', { roomPrivate: true });
    await rooms.reconcile([later.id]);
    expect(await prisma.roomBooking.findUnique({ where: { meetingId: later.id } })).toMatchObject({ private: false });
  });

  it('security review: a screen that unpairs itself has its live connection closed', async () => {
    const { tablet } = await paired();
    const { code } = await door.newPairingCode(admin, tablet.id);
    await door.unpairSelf(tablet, code);
    expect(closedScreens).toEqual([tablet.id]);
  });

  it('PIN: the person taps their name, then their PIN; 5 wrong tries lock that screen for 5 minutes', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '05:05', '06:00');
    await rooms.reconcile([m.id]);
    await expect(door.act(tablet, { action: 'CHECK_IN', pin: '1234' })).rejects.toThrow('Tap your name first.');
    for (let i = 0; i < 4; i++) await expect(door.act(tablet, { action: 'CHECK_IN', userId: omar.id, pin: '0000' })).rejects.toThrow('That PIN didn’t work here.');
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: omar.id, pin: '0000' })).rejects.toThrow('Too many wrong PINs. Try again in 5 minutes.');
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: omar.id, pin: '1234' })).rejects.toThrow(/Too many wrong PINs/);
    clock = new Date(clock.getTime() + 5 * 60_000 + 1000);
    const done = await door.act(tablet, { action: 'CHECK_IN', userId: omar.id, pin: '1234' });
    expect(done.message).toBe('Checked in. Have a good meeting.');
  });

  it('a suspended or deleted account’s PIN and phone stop working at the door; stopping an account puts its PIN back to 1234 but it still can’t act', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '05:05', '06:00');
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: sara.id } });
    await rooms.reconcile([m.id]);
    await door.setPin(omar.id, '5555');
    clock = at('05:10');
    await prisma.user.update({ where: { id: omar.id }, data: { status: 'SUSPENDED' } });
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: omar.id, pin: '5555' })).rejects.toThrow('That PIN didn’t work here.');
    await prisma.user.update({ where: { id: sara.id }, data: { deletedAt: new Date() } });
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: sara.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    // Neither is offered at the door any more.
    expect((await door.status(tablet)).current!.people).toEqual([]);
    // The account hook: a stopped account's chosen PIN goes (back to the starting 1234) — and 1234 doesn't work for it either.
    await forgetRoomPin(prisma, omar.id);
    expect(await door.pinStatus(omar.id)).toMatchObject({ isDefault: true });
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: omar.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    // The QR path: a phone still signed in as a stopped account.
    const qrRoom = await room({ doorCheckIn: true, doorIdentify: 'QR' }, 'Room QR');
    const { code } = await door.createTablet(admin, { roomId: qrRoom.id, name: 'QR door' });
    const qrTablet = (await door.pair(code)).tablet;
    const m2 = await meeting(omar, qrRoom.id, '05:05', '06:00');
    await rooms.reconcile([m2.id]);
    const q = await door.qrRequest(qrTablet, { action: 'CHECK_IN' });
    await expect(door.confirmQr(omar, q.token)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: m2.id } }))?.status).toBe('CONFIRMED');
  });

  it('Book now stops at the next booking; not offered in an approval room', async () => {
    const { r, tablet } = await paired({ doorIdentify: 'ANYONE' });
    await rooms.book(sara, { roomId: r.id, startAt: at('05:20'), endAt: at('06:00'), title: 'Next' });
    const s = await door.status(tablet);
    // QA 1.28 #6: only lengths that fit before the next booking (never one silently cut short).
    expect(s.bookNow).toEqual([15]);
    expect(s.bookNowUntil).toBeNull();
    await expect(door.act(tablet, { action: 'BOOK_NOW', minutes: 60 })).rejects.toThrow('can’t be booked for that long');
    const done = await door.act(tablet, { action: 'BOOK_NOW', minutes: 15 });
    expect(done.message).toBe('Booked until 9:15 AM.');
    expect(await prisma.roomBooking.findFirst({ where: { roomId: r.id, atDoor: true } })).toMatchObject({ organizerId: admin.id, title: 'Booked at the door' });
    const ap = await room({ needsApproval: true, doorBookNow: true, doorIdentify: 'ANYONE' }, 'Boardroom');
    const { code } = await door.createTablet(admin, { roomId: ap.id, name: 'Board door' });
    const s2 = await door.status((await door.pair(code)).tablet);
    expect(s2.door.bookNow).toBe(false);
    expect(s2.bookNow).toEqual([]);
  });

  it('QA 1.28 #6: less than 15 minutes free → “Book until <time>” with the real end; under the shortest booking → nothing', async () => {
    const { r, tablet } = await paired({ doorIdentify: 'ANYONE' });
    await rooms.book(sara, { roomId: r.id, startAt: at('05:07'), endAt: at('06:00'), title: 'Next' });
    const s = await door.status(tablet);
    expect(s.bookNow).toEqual([]);
    expect(s.bookNowUntil).toBe(at('05:07').toISOString());
    await expect(door.act(tablet, { action: 'BOOK_NOW', minutes: 15 })).rejects.toThrow('can’t be booked for that long');
    expect((await door.act(tablet, { action: 'BOOK_NOW', minutes: null })).message).toBe('Booked until 9:07 AM.');
    // A room whose shortest booking is 10 minutes offers nothing in a 7-minute gap.
    const short = await room({ doorBookNow: true, doorIdentify: 'ANYONE', minLength: 10 }, 'Huddle');
    await rooms.book(sara, { roomId: short.id, startAt: at('05:07'), endAt: at('06:00'), title: 'Next' });
    const { code } = await door.createTablet(admin, { roomId: short.id, name: 'Huddle door' });
    const s2 = await door.status((await door.pair(code)).tablet);
    expect(s2.bookNow).toEqual([]);
    expect(s2.bookNowUntil).toBeNull();
  });

  it('QA 1.28 #6: Book now stops at the room’s closing time, its longest booking and the gap before the next booking', async () => {
    // Open until 9:40 AM Muscat (05:40 UTC); the clock is 9:00 AM.
    const { tablet } = await paired({ doorIdentify: 'ANYONE', openUntil: 9 * 60 + 40 });
    expect((await door.status(tablet)).bookNow).toEqual([15, 30]);
    const r2 = await room({ doorBookNow: true, doorIdentify: 'ANYONE', maxLength: 20 }, 'Pod');
    const { code } = await door.createTablet(admin, { roomId: r2.id, name: 'Pod door' });
    const pod = (await door.pair(code)).tablet;
    expect((await door.status(pod)).bookNow).toEqual([15]);
    const r3 = await room({ doorBookNow: true, doorIdentify: 'ANYONE', bufferMinutes: 10 }, 'Lab');
    await rooms.book(sara, { roomId: r3.id, startAt: at('05:20'), endAt: at('06:00'), title: 'Next' });
    const c3 = await door.createTablet(admin, { roomId: r3.id, name: 'Lab door' });
    const s3 = await door.status((await door.pair(c3.code)).tablet);
    expect(s3.bookNow).toEqual([]);
    expect(s3.bookNowUntil).toBe(at('05:10').toISOString());
  });

  it('check in (10 minutes before until the grace time), marks the meeting In progress; end early frees the room; extend moves both ends', async () => {
    const { r, tablet } = await paired();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: sara.id } });
    await rooms.reconcile([m.id]);
    await door.setPin(sara.id, '777777');
    clock = at('05:45');
    expect((await door.status(tablet)).checkInId).toBeNull();
    clock = at('05:52');
    expect((await door.status(tablet)).checkInId).not.toBeNull();
    // Someone not in the meeting, even with the right PIN (1234), can’t; Sara’s old 1234 no longer works.
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: (await w.user()).id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    await expect(door.act(tablet, { action: 'CHECK_IN', userId: sara.id, pin: '1234' })).rejects.toThrow('That PIN didn’t work here.');
    expect((await door.act(tablet, { action: 'CHECK_IN', userId: sara.id, pin: '777777' })).message).toBe('Checked in. Have a good meeting.');
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.status).toBe('IN_PROGRESS');
    clock = at('06:30');
    const ext = await door.act(tablet, { action: 'EXTEND', minutes: 15, userId: sara.id, pin: '777777' });
    expect(ext.message).toBe('Extended until 11:15 AM.');
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.endAt).toEqual(at('07:15'));
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: m.id } }))?.endAt).toEqual(at('07:15'));
    clock = at('06:40');
    await door.act(tablet, { action: 'END_EARLY', userId: omar.id, pin: '1234' });
    const b = await prisma.roomBooking.findUnique({ where: { meetingId: m.id } });
    expect(b).toMatchObject({ status: 'ENDED_EARLY', freedAt: at('06:40') });
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.endAt).toEqual(at('07:15')); // the meeting's times unchanged
    expect((await door.status(tablet)).state).toBe('FREE');
    expect(history.map((h) => h.action)).toEqual(['room.checked_in', 'room.extended', 'room.ended_early']);
    // A re-save of the meeting doesn't take the room back.
    await rooms.reconcile([m.id]);
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: m.id } }))?.status).toBe('ENDED_EARLY');
  });

  it('QR: the screen shows a code; a signed-in person confirms it on their phone', async () => {
    const { r, tablet } = await paired({ doorIdentify: 'QR' });
    const m = await meeting(omar, r.id, '05:05', '06:00');
    await rooms.reconcile([m.id]);
    await expect(door.act(tablet, { action: 'CHECK_IN' })).rejects.toThrow('Scan the QR code with your phone to do this.');
    const q = await door.qrRequest(tablet, { action: 'CHECK_IN' });
    expect(q.url).toBe(`http://localhost:4812/door/confirm/${q.token}`);
    expect((await door.describeQr(omar, q.token)).actionWords).toBe('Check in');
    await expect(door.confirmQr(sara, q.token)).rejects.toThrow('Only the meeting’s people can do this.');
    expect((await door.confirmQr(omar, q.token)).message).toBe('Checked in. Have a good meeting.');
    expect(await door.qrState(tablet, q.token)).toMatchObject({ done: true, result: 'Checked in. Have a good meeting.' });
    await expect(door.confirmQr(omar, q.token)).rejects.toThrow('This was done already.');
  });
});

describe('the sweep', () => {
  it('releases a room nobody checked in to (with a paired screen) and tells the organizer; the meeting is not cancelled', async () => {
    const r = await room({ doorCheckIn: true, checkInGrace: 10 });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    clock = at('06:11');
    expect((await door.sweep()).released).toBe(0); // no screen yet: nobody could check in
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    await door.pair(code);
    expect((await door.sweep()).released).toBe(1);
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: m.id } }))?.status).toBe('RELEASED');
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.status).toBe('SCHEDULED');
    expect(notices.find((n) => n.title === 'Room released')?.body).toContain('by 10:10 AM');
  });

  it('reminds a draft holding a room once; reports a quiet screen to administrators once', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '20:00', '21:00', '2027-01-12', { status: 'DRAFT' });
    await rooms.reconcile([m.id]);
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Lobby door' });
    await door.pair(code);
    clock = new Date(clock.getTime() + 11 * 60_000);
    const first = await door.sweep();
    expect(first).toMatchObject({ reminded: 1, offline: 1 });
    expect(notices.some((n) => n.userId === admin.id && n.title === 'Door screen offline' && n.body.startsWith('Lobby door'))).toBe(true);
    expect(await door.sweep()).toMatchObject({ reminded: 0, offline: 0 });
    const rows = await door.listTablets(admin, r.id);
    expect(rows[0]).toMatchObject({ name: 'Lobby door', state: 'OFFLINE' });
  });

  // 1.34.1 (review 7 Dec 2026, row 2): check-in happens only at the door screen, so a screen that was out of touch
  // when the check-in time ended can't have a booking released for "nobody checked in".
  it('does not release a booking when the room’s screen was out of touch at the end of the check-in time — nor later, once it is back', async () => {
    const r = await room({ doorCheckIn: true, checkInGrace: 10 });
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const { tablet } = await door.pair(code); // last in touch 05:00 — then its battery dies
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    clock = at('06:11');
    expect((await door.sweep()).released).toBe(0);
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: m.id } }))?.status).toBe('CONFIRMED');
    expect(notices.some((n) => n.title === 'Room released')).toBe(false);
    // Back at 06:30: the check-in time is long over (nobody could check in), so the booking stays.
    clock = at('06:30');
    await door.status(tablet);
    expect((await door.sweep()).released).toBe(0);
    expect((await prisma.roomBooking.findUnique({ where: { meetingId: m.id } }))?.status).toBe('CONFIRMED');
  });

  it('still releases when the screen was in touch as the check-in time ended', async () => {
    const r = await room({ doorCheckIn: true, checkInGrace: 10 });
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const { tablet } = await door.pair(code);
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    clock = at('06:09');
    await door.status(tablet);
    clock = at('06:10');
    expect((await door.sweep()).released).toBe(1);
  });
});

// 1.34.1 (review 7 Dec 2026, row 1): changing the time of a meeting whose room is in use.
describe('a meeting changed while its room is in use', () => {
  async function screen(extra: Record<string, unknown> = {}) {
    const r = await room({ doorCheckIn: true, checkInGrace: 10, ...extra });
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const { tablet } = await door.pair(code);
    return { r, tablet };
  }
  const bookingOf = (meetingId: string) => prisma.roomBooking.findUnique({ where: { meetingId } });

  it('checked in, then made longer: the booking stays checked in — not released, no "Nobody checked in"', async () => {
    const { r, tablet } = await screen();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const checkedInAt = at('05:55');
    const before = await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CHECKED_IN', checkedInAt } });
    clock = at('06:40');
    await door.status(tablet);
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:30'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    // Second review (R2-7): the meeting keeps its one booking, its time changed in place — no "Cancelled" row.
    expect(await bookingOf(m.id)).toMatchObject({ id: before.id, status: 'CHECKED_IN', checkedInAt, endAt: at('07:30') });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
    clock = at('06:41');
    await door.status(tablet);
    expect(await door.sweep()).toMatchObject({ released: 0, declined: 0 });
    expect((await bookingOf(m.id))?.status).toBe('CHECKED_IN');
    expect(notices.some((n) => n.title === 'Room released')).toBe(false);
  });

  it('an approval room: a started, approved booking changed by an employee does not wait again — the meeting keeps its room', async () => {
    const r = await room({ needsApproval: true });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CONFIRMED' } }); // approved
    clock = at('06:20');
    notices.length = 0;
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:30'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    expect((await bookingOf(m.id))?.status).toBe('CONFIRMED');
    expect(notices.some((n) => n.title.includes('waiting') || n.title.includes('approval'))).toBe(false);
    expect((await door.sweep()).declined).toBe(0);
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.roomId).toBe(r.id);
  });

  it('checked in, then moved to another day: the new day’s booking starts fresh (not checked in)', async () => {
    const { r } = await screen();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CHECKED_IN', checkedInAt: at('05:55') } });
    clock = at('06:20');
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00', '2027-01-13'), at('07:00', '2027-01-13'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    expect(await bookingOf(m.id)).toMatchObject({ status: 'CONFIRMED', checkedInAt: null });
  });

  it('an approval room: an approved booking moved to a later day by an employee waits for approval as before', async () => {
    const r = await room({ needsApproval: true });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CONFIRMED' } });
    clock = at('06:20');
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00', '2027-01-13'), at('07:00', '2027-01-13'), { meetingId: m.id });
    expect((await prisma.roomBooking.findUnique({ where: { id: hold.bookingId! } }))?.status).toBe('PENDING');
  });

  // 1.34.1 second review (8 Dec 2026).
  it('a checked-in meeting that has finished, moved to a time starting now in the same room, starts fresh (not checked in)', async () => {
    const { r } = await screen();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CHECKED_IN', checkedInAt: at('05:55') } });
    clock = at('09:55');
    const hold = await rooms.holdForMeeting(omar, r.id, at('10:00'), at('11:00'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    expect(await bookingOf(m.id)).toMatchObject({ status: 'CONFIRMED', checkedInAt: null });
  });

  it('an approval room: a finished, approved meeting moved to a time already started waits for approval (nothing carried over)', async () => {
    const r = await room({ needsApproval: true });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CONFIRMED' } });
    clock = at('10:05');
    const hold = await rooms.holdForMeeting(omar, r.id, at('10:00'), at('11:00'), { meetingId: m.id });
    expect((await prisma.roomBooking.findUnique({ where: { id: hold.bookingId! } }))?.status).toBe('PENDING');
  });

  it('an approval room: checked in and running, start moved more than 10 minutes later the same day — still checked in, never waiting, not declined', async () => {
    const r = await room({ needsApproval: true, doorCheckIn: true, checkInGrace: 10 });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const checkedInAt = at('05:55');
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CHECKED_IN', checkedInAt } });
    clock = at('06:20');
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:45'), at('07:30'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    expect(await bookingOf(m.id)).toMatchObject({ status: 'CHECKED_IN', checkedInAt });
    clock = at('06:46');
    expect(await door.sweep()).toMatchObject({ declined: 0, released: 0 });
    expect((await prisma.meeting.findUnique({ where: { id: m.id } }))?.roomId).toBe(r.id);
  });

  it('released for no check-in: a time change that has already started is refused (the room isn’t taken back); a later time books it fresh', async () => {
    const { r } = await screen();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'RELEASED', freedAt: at('06:11') } });
    clock = at('06:20');
    await expect(rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:30'), { meetingId: m.id })).rejects.toThrow(
      'Room 1 · HQ was released because nobody checked in. Pick a time that hasn’t started yet, or remove the room from the meeting.',
    );
    expect((await bookingOf(m.id))?.status).toBe('RELEASED');
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
    const later = await rooms.holdForMeeting(omar, r.id, at('08:00'), at('09:00'), { meetingId: m.id });
    expect((await prisma.roomBooking.findUnique({ where: { id: later.bookingId! } }))?.status).toBe('CONFIRMED');
  });
});


// 1.34.1 (review 7 Dec 2026): the room fixes of the full review (rows 4, 33, 34, 36, 40, 41, 42, 66) and the second
// review of the in-use fix (R2-4, R2-7, R2-8, R2-9).
describe('1.34.1 review fixes', () => {
  async function screen(extra: Record<string, unknown> = {}) {
    const r = await room({ doorCheckIn: true, checkInGrace: 10, ...extra });
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const { tablet } = await door.pair(code);
    return { r, tablet };
  }
  const bookingOf = (meetingId: string) => prisma.roomBooking.findUnique({ where: { meetingId } });

  it('row 4: a booking made after its start time gets the whole check-in time from when it was made', async () => {
    const { r, tablet } = await screen();
    clock = at('06:12');
    const b = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Late start' });
    clock = at('06:13');
    expect((await door.status(tablet)).checkInId).toBe(b.id);
    expect((await door.sweep()).released).toBe(0);
    clock = at('06:21');
    await door.status(tablet);
    expect((await door.sweep()).released).toBe(0);
    clock = at('06:22');
    await door.status(tablet);
    expect((await door.sweep()).released).toBe(1);
  });

  it('row 33: a finished booking can’t be cancelled (a no-show stays a no-show; an ended one stays as it was)', async () => {
    const r = await room();
    const noShow = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'No-show' });
    const done = await rooms.book(omar, { roomId: r.id, startAt: at('07:00'), endAt: at('08:00'), title: 'Held' });
    await prisma.roomBooking.update({ where: { id: noShow.id }, data: { status: 'RELEASED', freedAt: at('06:11') } });
    clock = at('06:30');
    await expect(rooms.cancelBooking(omar, noShow.id)).rejects.toThrow('That booking no longer exists.');
    clock = at('08:30');
    await expect(rooms.cancelBooking(omar, done.id)).rejects.toThrow('This booking has already ended — it can’t be cancelled.');
    expect((await prisma.roomBooking.findUnique({ where: { id: noShow.id } }))?.status).toBe('RELEASED');
    expect((await prisma.roomBooking.findUnique({ where: { id: done.id } }))?.status).toBe('CONFIRMED');
  });

  it('row 34: moving a booking checks the right to book again (room switched off, person no longer allowed); a new title alone is fine', async () => {
    const r = await room();
    const b = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Catch-up' });
    await rooms.saveRoom(admin, { id: r.id, companyId: contoso.id, buildingId: r.buildingId, name: 'Room 1', bookable: false });
    await expect(rooms.editBooking(omar, b.id, { roomId: r.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Catch-up' })).rejects.toBeInstanceOf(ForbiddenError);
    await rooms.editBooking(omar, b.id, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Renamed' });
    expect(await prisma.roomBooking.findUnique({ where: { id: b.id } })).toMatchObject({ title: 'Renamed', startAt: at('06:00') });
    await rooms.saveRoom(admin, { id: r.id, companyId: contoso.id, buildingId: r.buildingId, name: 'Room 1', bookable: true, whoMayBook: 'people', bookerIds: [sara.id] });
    await expect(rooms.editBooking(omar, b.id, { roomId: r.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Renamed' })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('row 40: a change and a cancel at the same moment — the cancel wins, the booking doesn’t come back', async () => {
    const r = await room();
    for (let i = 0; i < 5; i++) {
      const b = await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('07:00'), title: `Try ${i}` });
      await Promise.allSettled([rooms.editBooking(omar, b.id, { roomId: r.id, startAt: at('08:00'), endAt: at('09:00'), title: `Try ${i}` }), rooms.cancelBooking(omar, b.id)]);
      expect((await prisma.roomBooking.findUnique({ where: { id: b.id } }))?.status).toBe('CANCELLED');
    }
  });

  it('row 36: a meeting in a room, far beyond the book-ahead limit, can have its time changed (booked when it comes within the limit)', async () => {
    const r = await room({ bookAheadDays: 7, maxLength: 60 });
    const m = await meeting(omar, r.id, '06:00', '07:00', '2027-01-26');
    const hold = await rooms.holdForMeeting(omar, r.id, at('08:00', '2027-01-26'), at('09:00', '2027-01-26'), { meetingId: m.id });
    expect(hold).toEqual({ bookingId: null, endAt: at('09:00', '2027-01-26') });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(0);
    // Its other rules still count, and a new meeting (or another room) that far ahead is still refused.
    await expect(rooms.holdForMeeting(omar, r.id, at('06:00', '2027-01-26'), at('08:00', '2027-01-26'), { meetingId: m.id })).rejects.toThrow('Room 1 can be booked for up to 1 hour.');
    await expect(rooms.holdForMeeting(omar, r.id, at('08:00', '2027-01-26'), at('09:00', '2027-01-26'), {})).rejects.toThrow('Room 1 can be booked up to 7 days ahead.');
  });

  it('row 41: one pairing code typed on two screens at the same moment pairs one of them — whose token works', async () => {
    const r = await room();
    const { code } = await door.createTablet(admin, { roomId: r.id, name: 'Door' });
    const results = await Promise.allSettled([door.pair(code), door.pair(code), door.pair(code)]);
    const paired = results.filter((x): x is PromiseFulfilledResult<Awaited<ReturnType<typeof door.pair>>> => x.status === 'fulfilled');
    expect(paired).toHaveLength(1);
    expect(await door.authenticate(paired[0]!.value.token)).toMatchObject({ roomId: r.id });
  });

  it('row 42: a hold left behind by a stopped server is let go after 10 minutes — the meeting then gets its room', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:00'), { meetingId: m.id });
    // The server stops here: no attachHold, no dropHold.
    clock = at('05:09');
    expect((await door.sweep()).holds).toBe(0);
    expect(await prisma.roomBooking.findUnique({ where: { id: hold.bookingId! } })).not.toBeNull();
    clock = at('05:11');
    expect((await door.sweep()).holds).toBe(1);
    expect(await prisma.roomBooking.findUnique({ where: { id: hold.bookingId! } })).toBeNull();
    // A room-only booking and a meeting's booking are never touched.
    const own = await rooms.book(omar, { roomId: r.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Catch-up' });
    expect((await rooms.reconcile([m.id])).clashes).toEqual([]);
    clock = at('06:00');
    await door.sweep();
    expect((await bookingOf(m.id))?.status).toBe('CONFIRMED');
    expect((await prisma.roomBooking.findUnique({ where: { id: own.id } }))?.status).toBe('CONFIRMED');
  });

  it('row 66: the sweep declines a meeting’s undecided booking at the start — the meeting shows "No room booked"', async () => {
    const r = await room({ needsApproval: true });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    expect((await bookingOf(m.id))?.status).toBe('PENDING');
    clock = at('06:00');
    expect((await door.sweep()).declined).toBe(1);
    expect((await bookingOf(m.id))?.status).toBe('DECLINED');
    expect(await prisma.meeting.findUnique({ where: { id: m.id } })).toMatchObject({ roomId: null, location: 'No room booked' });
  });

  it('R2-4: a check-in at the door between the hold and the meeting taking it over is kept', async () => {
    const { r } = await screen();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const before = (await bookingOf(m.id))!;
    clock = at('05:52');
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:30'), { meetingId: m.id });
    expect((await prisma.roomBooking.findUnique({ where: { id: hold.bookingId! } }))?.status).toBe('CONFIRMED');
    // Checked in at the door while the meeting is being saved.
    await prisma.roomBooking.update({ where: { id: before.id }, data: { status: 'CHECKED_IN', checkedInAt: at('05:53') } });
    clock = at('05:54');
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    expect(await bookingOf(m.id)).toMatchObject({ id: before.id, status: 'CHECKED_IN', checkedInAt: at('05:53'), startAt: at('06:00'), endAt: at('07:30') });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
    clock = at('06:11');
    expect((await door.sweep()).released).toBe(0);
  });

  it('R2-7: an approved, started booking changed in place keeps its approver; the record shows no cancelled booking', async () => {
    const r = await room({ needsApproval: true });
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    await rooms.decide(admin, { ids: [(await bookingOf(m.id))!.id], decision: 'approve' });
    const approved = (await bookingOf(m.id))!;
    expect(approved).toMatchObject({ status: 'CONFIRMED', decidedById: admin.id });
    clock = at('06:20');
    const hold = await rooms.holdForMeeting(omar, r.id, at('06:00'), at('07:30'), { meetingId: m.id });
    await rooms.attachHold(hold.bookingId!, m.id, { actorId: omar.id });
    expect(await bookingOf(m.id)).toMatchObject({ id: approved.id, status: 'CONFIRMED', decidedById: admin.id, decidedAt: approved.decidedAt, endAt: at('07:30') });
    expect(await prisma.roomBooking.count({ where: { roomId: r.id, status: 'CANCELLED' } })).toBe(0);
    expect(await prisma.roomBooking.count({ where: { roomId: r.id } })).toBe(1);
  });

  it('R2-8: a series change of a checked-in draft keeps its check-in (made longer); moved to another day it starts fresh', async () => {
    const { r } = await screen();
    const m = await meeting(omar, r.id, '06:00', '07:00', '2027-01-12', { status: 'DRAFT' });
    await rooms.reconcile([m.id]);
    const checkedInAt = at('05:55');
    await prisma.roomBooking.update({ where: { meetingId: m.id }, data: { status: 'CHECKED_IN', checkedInAt, decidedAt: at('05:00'), decidedById: admin.id } });
    clock = at('06:20');
    await prisma.meeting.update({ where: { id: m.id }, data: { endAt: at('07:30') } }); // what a series change writes
    await rooms.reconcile([m.id]);
    expect(await bookingOf(m.id)).toMatchObject({ status: 'CHECKED_IN', checkedInAt, endAt: at('07:30'), decidedById: admin.id });
    await prisma.meeting.update({ where: { id: m.id }, data: { startAt: at('06:00', '2027-01-13'), endAt: at('07:00', '2027-01-13') } });
    await rooms.reconcile([m.id]);
    expect(await bookingOf(m.id)).toMatchObject({ status: 'CONFIRMED', checkedInAt: null, decidedById: null, startAt: at('06:00', '2027-01-13') });
  });

  // 1.34.1 (final review, 10 Dec 2026): as holdForMeeting's ROOM_RELEASED rule — a series change doesn't take back a
  // room released because nobody checked in, at a time that has already started (it could never be released again).
  it('a series change of a meeting whose room was released, to a time already started: no room (the released booking stays)', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:00', '07:00');
    await rooms.reconcile([m.id]);
    const released = (await bookingOf(m.id))!;
    await prisma.roomBooking.update({ where: { id: released.id }, data: { status: 'RELEASED', freedAt: at('06:11') } });
    clock = at('06:20');
    await prisma.meeting.update({ where: { id: m.id }, data: { endAt: at('07:30') } }); // what a series change writes
    const { clashes } = await rooms.reconcile([m.id]);
    expect(clashes.map((c) => c.meetingId)).toEqual([m.id]);
    expect(await bookingOf(m.id)).toMatchObject({ id: released.id, status: 'RELEASED', endAt: at('07:00') });
    expect(await prisma.meeting.findUnique({ where: { id: m.id } })).toMatchObject({ roomId: null, location: 'No room booked' });
    // Moved to a time still to come, it may take the room again (as a single meeting's change may).
    const m2 = await meeting(omar, r.id, '08:00', '09:00');
    await rooms.reconcile([m2.id]);
    await prisma.roomBooking.update({ where: { meetingId: m2.id }, data: { status: 'RELEASED' } });
    await prisma.meeting.update({ where: { id: m2.id }, data: { startAt: at('10:00'), endAt: at('11:00') } });
    expect((await rooms.reconcile([m2.id])).clashes).toEqual([]);
    expect(await bookingOf(m2.id)).toMatchObject({ status: 'CONFIRMED', startAt: at('10:00') });
  });

  it('a series change to a time already started, room not in use: the booking counts its check-in time from now', async () => {
    const r = await room();
    const m = await meeting(omar, r.id, '06:30', '07:30');
    await rooms.reconcile([m.id]);
    // Its own time not started yet (nothing in use): moved earlier, to a time already started.
    clock = at('06:20');
    await prisma.meeting.update({ where: { id: m.id }, data: { startAt: at('06:15'), endAt: at('07:15') } });
    await rooms.reconcile([m.id]);
    expect(await bookingOf(m.id)).toMatchObject({ status: 'CONFIRMED', startAt: at('06:15'), createdAt: at('06:20') });
  });

  describe('R2-9: the release rule at its edges', () => {
    // Check-in time 06:00–06:10 (10 minutes' grace): closes at 06:10.
    const closes = () => at('06:10');
    async function unchecked(extraTablets = 0) {
      const { r, tablet } = await screen();
      const tablets = [tablet];
      for (let i = 0; i < extraTablets; i++) {
        const { code } = await door.createTablet(admin, { roomId: r.id, name: `Door ${i + 2}` });
        tablets.push((await door.pair(code)).tablet);
      }
      const m = await meeting(omar, r.id, '06:00', '07:00');
      await rooms.reconcile([m.id]);
      return { r, m, tablets };
    }
    const seenAt = (tabletId: string, t: Date) => prisma.roomTablet.update({ where: { id: tabletId }, data: { lastSeenAt: t } });

    it(`released exactly ${RELEASE_WITHIN_MS / 60_000} minutes after the check-in time ended; not a moment later`, async () => {
      const a = await unchecked();
      await seenAt(a.tablets[0]!.id, closes());
      clock = new Date(closes().getTime() + RELEASE_WITHIN_MS + 1);
      expect((await door.sweep()).released).toBe(0);
      expect((await bookingOf(a.m.id))?.status).toBe('CONFIRMED');
      clock = new Date(closes().getTime() + RELEASE_WITHIN_MS);
      expect((await door.sweep()).released).toBe(1);
    });

    it(`a screen last in touch exactly ${ONLINE_WITHIN_MS / 60_000} minutes before the check-in time ended counts; a moment earlier doesn’t`, async () => {
      const a = await unchecked();
      await seenAt(a.tablets[0]!.id, new Date(closes().getTime() - ONLINE_WITHIN_MS - 1));
      clock = closes();
      expect((await door.sweep()).released).toBe(0);
      await seenAt(a.tablets[0]!.id, new Date(closes().getTime() - ONLINE_WITHIN_MS));
      expect((await door.sweep()).released).toBe(1);
    });

    it('a room with two screens: released when either was in touch; kept when both were out of touch', async () => {
      const a = await unchecked(1);
      await seenAt(a.tablets[0]!.id, at('05:00'));
      await seenAt(a.tablets[1]!.id, at('05:00'));
      clock = closes();
      expect((await door.sweep()).released).toBe(0);
      await seenAt(a.tablets[1]!.id, at('06:09'));
      expect((await door.sweep()).released).toBe(1);
      expect((await bookingOf(a.m.id))?.status).toBe('RELEASED');
    });
  });
});
