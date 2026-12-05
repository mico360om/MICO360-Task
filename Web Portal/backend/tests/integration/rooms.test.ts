import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld, outcome } from './batch4a-helpers';
import { createRooms, type RoomViewer } from '../../src/modules/rooms/rooms';
import { ConflictError, ForbiddenError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.28 Meeting rooms (stage 1a): administrators set up buildings and rooms; staff see the rooms they may book,
// whether each is free, and book one on its own — and two people can never hold the same room at once.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RMS');

// Which companies a person works in (as the server's company access): set per test.
const companiesOf = new Map<string, string[] | null>();
// Owner, 5 Dec 2026: the projects each person may open (as the server's project access): set per test.
const projectsOf = new Map<string, Set<string>>();
const rooms = createRooms({
  prisma,
  timeZone: 'Asia/Muscat',
  companyIdsOf: async (userId) => companiesOf.get(userId) ?? [],
  canViewProject: async (userId, roles, projectId) => roles.includes('ADMIN') || !!projectsOf.get(userId)?.has(projectId),
});

let contoso: Company;
let fabrikam: Company;
let admin: RoomViewer;
let omar: RoomViewer;
let sara: RoomViewer;

async function cleanRooms() {
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RMS' } } } } });
  await prisma.projectCompany.deleteMany({ where: { company: { code: { startsWith: 'RMS' } } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RMS' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RMS' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RMS' } } });
}

beforeAll(async () => {
  await cleanRooms();
  await w.clean();
});
afterAll(async () => {
  await cleanRooms();
  await w.clean();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanRooms();
  await w.clean();
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RMSC${n}` } });
  fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RMSF${n}` } });
  const a = await w.user(true);
  const o = await w.user();
  const s = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  sara = { id: s.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  projectsOf.clear();
  companiesOf.set(a.id, null).set(o.id, [contoso.id]).set(s.id, [fabrikam.id]);
});

const at = (hhmm: string, day = '2027-01-12') => new Date(`${day}T${hhmm}:00Z`);

async function setUp() {
  // 1.29: HQ is in both companies; Room 1 is limited to Contoso, Room 2 follows the building.
  const hq = await rooms.saveBuilding(admin, { companies: [contoso.id, fabrikam.id], name: 'HQ', timeZone: 'Asia/Muscat' });
  const r1 = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 1', capacity: 8, equipment: ['Screen'], limitTo: [contoso.id] });
  const r2 = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 2' });
  const off = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Store room', bookable: false });
  return { hq, r1, r2, off };
}

describe('setting up rooms (administrators only)', () => {
  it('an administrator adds a building and rooms; an employee can’t', async () => {
    const { hq, r1 } = await setUp();
    expect(r1).toMatchObject({ name: 'Room 1', capacity: 8, equipment: ['Screen'], defaultLength: 60, bufferMinutes: 0, buildingId: hq.id });
    await expect(rooms.saveRoom(omar, { companyId: contoso.id, buildingId: hq.id, name: 'Room 9' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rooms.saveBuilding(omar, { companyId: contoso.id, name: 'Annex' })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await rooms.listRooms(admin, {})).map((r) => r.name)).toEqual(['Room 1', 'Room 2', 'Store room']);
  });

  it('a building with rooms can’t be deleted', async () => {
    const { hq } = await setUp();
    await expect(rooms.deleteBuilding(admin, hq.id)).rejects.toThrow('Move or remove this building’s rooms first.');
  });

  it('an archived room is left out of the list unless asked for', async () => {
    const { r1 } = await setUp();
    await rooms.archiveRoom(admin, r1.id, true);
    expect((await rooms.listRooms(admin, {})).map((r) => r.name)).not.toContain('Room 1');
    expect((await rooms.listRooms(admin, { includeArchived: true })).map((r) => r.name)).toContain('Room 1');
  });
});

describe('which rooms a person may book', () => {
  it('their company’s bookable rooms and rooms shared with them — never a switched-off one', async () => {
    await setUp();
    expect((await rooms.bookableRooms(omar)).map((r) => r.name)).toEqual(['Room 1', 'Room 2']);
    expect((await rooms.bookableRooms(sara)).map((r) => r.name)).toEqual(['Room 2']);
    const [r] = await rooms.bookableRooms(omar);
    expect(r).toMatchObject({ label: 'Room 1 · HQ', buildingName: 'HQ', timeZone: 'Asia/Muscat' });
  });

  it('someone outside the room’s companies can’t book it', async () => {
    const { r1 } = await setUp();
    await expect(rooms.book(sara, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Design review' })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('booking a room on its own', () => {
  it('a booked room shows busy at an overlapping time, with the time but not the title', async () => {
    const { r1, r2 } = await setUp();
    await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Design review' });
    const list = await rooms.availability(omar, { startAt: at('06:30'), endAt: at('07:30') });
    const one = list.find((r) => r.id === r1.id)!;
    expect(one.free).toBe(false);
    // 06:00–07:00 UTC is 10:00–11:00 AM in Muscat.
    expect(one.busyWith).toBe('Booked 10:00 AM–11:00 AM');
    expect(list.find((r) => r.id === r2.id)!.free).toBe(true);
  });

  it('two people booking the same room at the same moment: exactly one gets it', async () => {
    const { r2 } = await setUp();
    const results = await Promise.allSettled([
      rooms.book(omar, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'A' }),
      rooms.book(sara, { roomId: r2.id, startAt: at('06:30'), endAt: at('07:30'), title: 'B' }),
    ]);
    expect(results.map(outcome).sort()).toEqual(['ROOM_TAKEN', 'ok']);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictError);
    expect(rejected.reason.message).toBe('Room 2 · HQ was just booked by someone else — pick another time or room.');
    expect(await prisma.roomBooking.count({ where: { roomId: r2.id, status: 'CONFIRMED' } })).toBe(1);
  });

  it('the room’s buffer keeps a gap between bookings', async () => {
    const { hq } = await setUp();
    const r = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Board room', bufferMinutes: 15 });
    await rooms.book(omar, { roomId: r.id, startAt: at('06:00'), endAt: at('06:50'), title: 'A' });
    await expect(rooms.book(omar, { roomId: r.id, startAt: at('07:00'), endAt: at('08:00'), title: 'B' })).rejects.toMatchObject({ code: 'ROOM_TAKEN' });
    await expect(rooms.book(omar, { roomId: r.id, startAt: at('07:05'), endAt: at('08:00'), title: 'C' })).resolves.toBeTruthy();
  });

  it('only the person who booked (or an administrator) cancels; cancelling frees the room', async () => {
    const { r1 } = await setUp();
    const b = await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Design review' });
    companiesOf.set(sara.id, [contoso.id]);
    await expect(rooms.cancelBooking(sara, b.id)).rejects.toBeInstanceOf(ForbiddenError);
    await rooms.cancelBooking(omar, b.id);
    expect((await prisma.roomBooking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('CANCELLED');
    await expect(rooms.book(sara, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Mine now' })).resolves.toBeTruthy();
  });

  it('my bookings: upcoming ones that still hold a room', async () => {
    const { r1, r2 } = await setUp();
    await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'One' });
    const b = await rooms.book(omar, { roomId: r2.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Two' });
    await rooms.cancelBooking(omar, b.id);
    expect((await rooms.mine(omar)).map((x) => x.title)).toEqual(['One']);
  });

  it('QA: my bookings name the room and its time zone — even a room I can no longer book', async () => {
    const { r1 } = await setUp();
    await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'One' });
    await rooms.saveRoom(admin, { id: r1.id, companyId: contoso.id, buildingId: r1.buildingId, name: 'Room 1', bookable: false });
    const [b] = await rooms.mine(omar);
    expect(b).toMatchObject({ title: 'One', roomLabel: 'Room 1 · HQ', timeZone: 'Asia/Muscat' });
  });

  it('QA: booking a time I already hold says it is mine, not “someone else”', async () => {
    const { r1 } = await setUp();
    await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'One' });
    await expect(rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'One' })).rejects.toMatchObject({
      code: 'ROOM_TAKEN',
      message: 'You already have this room booked at this time.',
    });
  });

  it('the day view: every room’s bookings that day, a stranger’s title hidden as “Booked”', async () => {
    const { r1 } = await setUp();
    await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Design review' });
    companiesOf.set(sara.id, [contoso.id]);
    const mineView = await rooms.day(omar, { date: '2027-01-12' });
    expect(mineView.rooms.map((r) => r.name)).toEqual(['Room 1', 'Room 2']);
    expect(mineView.bookings).toHaveLength(1);
    expect(mineView.bookings[0]).toMatchObject({ roomId: r1.id, title: 'Design review', mine: true });
    expect((await rooms.day(sara, { date: '2027-01-12' })).bookings[0]).toMatchObject({ title: null, mine: false });
    expect((await rooms.day(omar, { date: '2027-01-13' })).bookings).toHaveLength(0);
  });
});

// Owner, 5 Dec 2026: "User not able to edit the Room booking — give option to edit it, depends on the room
// availability". Answer: a new room or time on an approval room needs approval again; title/Private keep it.
describe('editing a booking', () => {
  it('the person who booked moves it to another free time and room, and renames it', async () => {
    const { r1, r2 } = await setUp();
    companiesOf.set(omar.id, [contoso.id]);
    const b = await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Design review' });
    const e = await rooms.editBooking(omar, b.id, { roomId: r2.id, startAt: at('08:00'), endAt: at('09:30'), title: 'Design review (long)', private: false });
    expect(e).toMatchObject({ id: b.id, title: 'Design review (long)', status: 'CONFIRMED' });
    const row = await prisma.roomBooking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ roomId: r2.id, startAt: at('08:00'), endAt: at('09:30') });
    // The old time and room are free again.
    await expect(rooms.book(sara, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Old slot' })).resolves.toBeTruthy();
  });

  it('refuses a time someone else holds; moving within its own time is fine', async () => {
    const { r2 } = await setUp();
    const mine = await rooms.book(omar, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Mine' });
    await rooms.book(sara, { roomId: r2.id, startAt: at('07:00'), endAt: at('08:00'), title: 'Theirs' });
    await expect(rooms.editBooking(omar, mine.id, { roomId: r2.id, startAt: at('06:30'), endAt: at('07:30'), title: 'Mine' })).rejects.toMatchObject({ code: 'ROOM_TAKEN' });
    await expect(rooms.editBooking(omar, mine.id, { roomId: r2.id, startAt: at('05:30'), endAt: at('06:30'), title: 'Mine' })).resolves.toBeTruthy();
  });

  it('only the person who booked or an administrator edits; not a meeting’s booking, not one that started', async () => {
    const { r1, r2 } = await setUp();
    companiesOf.set(sara.id, [contoso.id]);
    const b = await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'A' });
    await expect(rooms.editBooking(sara, b.id, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Hijack' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rooms.editBooking(admin, b.id, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'By admin' })).resolves.toMatchObject({ title: 'By admin' });
    await prisma.roomBooking.update({ where: { id: b.id }, data: { startAt: new Date(Date.now() - 600_000), endAt: new Date(Date.now() + 3_000_000) } });
    await expect(rooms.editBooking(omar, b.id, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Late' })).rejects.toThrow('This booking has already started');
    const m = await rooms.book(omar, { roomId: r2.id, startAt: at('10:00'), endAt: at('11:00'), title: 'M' });
    const meeting = await prisma.meeting.create({ data: { title: 'Linked', organizerId: omar.id, createdById: omar.id, status: 'SCHEDULED', startAt: at('10:00'), endAt: at('11:00'), roomId: r2.id } });
    await prisma.roomBooking.update({ where: { id: m.id }, data: { meetingId: meeting.id } });
    await expect(rooms.editBooking(omar, m.id, { roomId: r2.id, startAt: at('10:00'), endAt: at('11:00'), title: 'M' })).rejects.toThrow('change the room in the meeting');
    await prisma.roomBooking.update({ where: { id: m.id }, data: { meetingId: null } });
    await prisma.meeting.delete({ where: { id: meeting.id } });
  });

  it('an approval room: a new time needs approval again; a new title keeps it approved', async () => {
    const { hq } = await setUp();
    const board = await rooms.saveRoom(admin, { companyId: contoso.id, buildingId: hq.id, name: 'Board room', needsApproval: true });
    const b = await rooms.book(omar, { roomId: board.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review' });
    expect(b.status).toBe('PENDING');
    await rooms.decide(admin, { ids: [b.id], decision: 'approve' });
    await expect(rooms.editBooking(omar, b.id, { roomId: board.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Quarterly review', private: true })).resolves.toMatchObject({ status: 'CONFIRMED', title: 'Quarterly review' });
    await expect(rooms.editBooking(omar, b.id, { roomId: board.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Quarterly review' })).resolves.toMatchObject({ status: 'PENDING' });
    const row = await prisma.roomBooking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ decidedAt: null, decidedById: null });
    // An administrator's own change doesn't need approval.
    await expect(rooms.editBooking(admin, b.id, { roomId: board.id, startAt: at('10:00'), endAt: at('11:00'), title: 'Quarterly review' })).resolves.toMatchObject({ status: 'CONFIRMED' });
  });

  it('a declined or cancelled booking can’t be edited', async () => {
    const { r1 } = await setUp();
    const b = await rooms.book(omar, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'A' });
    await rooms.cancelBooking(omar, b.id);
    await expect(rooms.editBooking(omar, b.id, { roomId: r1.id, startAt: at('06:00'), endAt: at('07:00'), title: 'A' })).rejects.toThrow('That booking no longer exists.');
  });
});

describe('who a booking is for: a company and, optionally, a project (owner, 5 Dec 2026)', () => {
  /** A project in these companies (the first its main company) that only `viewers` may open. */
  async function projectIn(companyIds: string[], viewers: RoomViewer[], status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE') {
    const { p: made } = await w.project(admin.id);
    const p = await prisma.project.update({ where: { id: made.id }, data: { status, mainCompanyId: companyIds[0], companies: { create: companyIds.map((companyId) => ({ companyId })) } } });
    for (const v of viewers) projectsOf.set(v.id, new Set([...(projectsOf.get(v.id) ?? []), p.id]));
    return p;
  }

  it('each room offers the companies the person may book it for: theirs that the room serves', async () => {
    const { r1, r2 } = await setUp();
    companiesOf.set(omar.id, [contoso.id, fabrikam.id]);
    const list = await rooms.bookableRooms(omar);
    const names = (id: string) => list.find((r) => r.id === id)!.companies.map((c) => c.name);
    // Room 1 is Contoso's only; Room 2 follows the building (both companies), A–Z.
    expect(names(r1.id)).toEqual([contoso.name]);
    expect(names(r2.id)).toEqual([contoso.name, fabrikam.name].sort((a, b) => a.localeCompare(b)));
    // An administrator may book for any of the room's companies.
    expect((await rooms.bookableRooms(admin)).find((r) => r.id === r1.id)!.companies.map((c) => c.id)).toEqual([contoso.id]);
  });

  it('books for a company and a project; the booking and My bookings carry them', async () => {
    const { r2 } = await setUp();
    companiesOf.set(omar.id, [contoso.id, fabrikam.id]);
    const p = await projectIn([fabrikam.id], [omar]);
    const b = await rooms.book(omar, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Site review', companyId: fabrikam.id, projectId: p.id });
    expect(b).toMatchObject({ companyId: fabrikam.id, companyName: fabrikam.name, projectId: p.id, projectName: p.name });
    expect(await prisma.roomBooking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ companyId: fabrikam.id, projectId: p.id });
    const [mine] = await rooms.mine(omar);
    expect(mine).toMatchObject({ companyId: fabrikam.id, projectId: p.id, projectName: p.name });
  });

  it('a project alone books for its main company; no company and no project leaves both empty', async () => {
    const { r2 } = await setUp();
    companiesOf.set(omar.id, [contoso.id, fabrikam.id]);
    const p = await projectIn([contoso.id, fabrikam.id], [omar]);
    const b = await rooms.book(omar, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Kick-off', projectId: p.id });
    expect(b).toMatchObject({ companyId: contoso.id, projectId: p.id });
    const plain = await rooms.book(omar, { roomId: r2.id, startAt: at('08:00'), endAt: at('09:00'), title: 'Catch-up' });
    expect(plain).toMatchObject({ companyId: null, projectId: null, projectName: null });
  });

  it('refuses a company that isn’t theirs or that the room doesn’t serve, and a project they can’t open or in another company', async () => {
    const { r1, r2 } = await setUp();
    const slot = { startAt: at('06:00'), endAt: at('07:00'), title: 'Review' };
    // Omar works only in Contoso.
    await expect(rooms.book(omar, { roomId: r2.id, ...slot, companyId: fabrikam.id })).rejects.toThrow('You can’t book this room for that company.');
    // Room 1 serves only Contoso — not even an administrator books it for Fabrikam.
    await expect(rooms.book(admin, { roomId: r1.id, ...slot, companyId: fabrikam.id })).rejects.toThrow('You can’t book this room for that company.');
    const hidden = await projectIn([contoso.id], []);
    await expect(rooms.book(omar, { roomId: r2.id, ...slot, companyId: contoso.id, projectId: hidden.id })).rejects.toThrow('That project isn’t one you can book for.');
    const other = await projectIn([fabrikam.id], [omar]);
    await expect(rooms.book(omar, { roomId: r2.id, ...slot, companyId: contoso.id, projectId: other.id })).rejects.toThrow('That project isn’t in the company picked.');
    const archived = await projectIn([contoso.id], [omar], 'ARCHIVED');
    await expect(rooms.book(omar, { roomId: r2.id, ...slot, companyId: contoso.id, projectId: archived.id })).rejects.toThrow('That project isn’t one you can book for.');
    expect(await prisma.roomBooking.count({ where: { roomId: { in: [r1.id, r2.id] } } })).toBe(0);
  });

  it('editing changes the company and project (or clears the project); leaving them out keeps them', async () => {
    const { r2 } = await setUp();
    companiesOf.set(omar.id, [contoso.id, fabrikam.id]);
    const p = await projectIn([contoso.id], [omar]);
    const b = await rooms.book(omar, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review', companyId: contoso.id, projectId: p.id });
    const kept = await rooms.editBooking(omar, b.id, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review 2' });
    expect(kept).toMatchObject({ companyId: contoso.id, projectId: p.id });
    const moved = await rooms.editBooking(omar, b.id, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review 2', companyId: fabrikam.id, projectId: null });
    expect(moved).toMatchObject({ companyId: fabrikam.id, projectId: null, status: 'CONFIRMED' });
  });

  it('the project’s name is hidden from people who may not see the booking’s title', async () => {
    const { r2 } = await setUp();
    companiesOf.set(omar.id, [contoso.id]).set(sara.id, [contoso.id]);
    const p = await projectIn([contoso.id], [omar]);
    await rooms.book(omar, { roomId: r2.id, startAt: at('06:00'), endAt: at('07:00'), title: 'Review', companyId: contoso.id, projectId: p.id, private: true });
    const { bookings } = await rooms.day(sara, { date: '2027-01-12' });
    expect(bookings[0]).toMatchObject({ title: null, projectName: null });
  });
});
