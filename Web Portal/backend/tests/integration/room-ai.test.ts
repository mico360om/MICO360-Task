import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Company } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createRooms, type AdminRoomFull, type RoomViewer } from '../../src/modules/rooms/rooms';
import { createRoomAi, type RoomAiModel, type RoomAiNotice } from '../../src/modules/rooms/room-ai';
import { ForbiddenError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Room AI (owner, 16 Dec 2026): find a room by typing (the AI only reads; the server matches), the right-size hint,
// "Still need the room?" reminders and answers, repeat no-shows (Managers: their companies' buildings), insights.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RAI');
const companiesOf = new Map<string, string[] | null>();
// Wednesday 16 Dec 2026, 09:20 in Muscat.
let clock = new Date('2026-12-16T05:20:00Z');
const rooms = createRooms({ prisma, timeZone: 'Asia/Muscat', companyIdsOf: async (userId) => companiesOf.get(userId) ?? [], now: () => clock });
const notices: RoomAiNotice[] = [];
const emails: RoomAiNotice[] = [];
let aiAnswer: Record<string, unknown> | Error = {};
let aiSentences: string[] | Error = [];
const ai: RoomAiModel = {
  ready: async () => true,
  readRoomRequest: async () => {
    if (aiAnswer instanceof Error) throw aiAnswer;
    return aiAnswer;
  },
  writeRoomInsights: async () => {
    if (aiSentences instanceof Error) throw aiSentences;
    return aiSentences;
  },
};
const roomAi = createRoomAi({
  prisma,
  rooms,
  timeZone: 'Asia/Muscat',
  companyIdsOf: async (userId) => companiesOf.get(userId) ?? [],
  ai,
  notify: async (n) => void notices.push(n),
  email: async (n) => void emails.push(n),
  now: () => clock,
});

let contoso: Company;
let fabrikam: Company;
let admin: RoomViewer;
let manager: RoomViewer;
let omar: RoomViewer;
let hall: AdminRoomFull;
let small: AdminRoomFull;
let pod: AdminRoomFull;
let other: AdminRoomFull;
const muscat = (day: string, hhmm: string) => new Date(new Date(`${day}T${hhmm}:00Z`).getTime() - 4 * 3600_000);

async function cleanAll() {
  await prisma.roomAiMark.deleteMany({});
  await prisma.roomInsightSummary.deleteMany({});
  await prisma.roomBooking.deleteMany({ where: { room: { company: { code: { startsWith: 'RAI' } } } } });
  await prisma.meeting.deleteMany({ where: { title: { startsWith: 'RAI ' } } });
  await prisma.roomTablet.deleteMany({ where: { room: { company: { code: { startsWith: 'RAI' } } } } });
  await prisma.room.deleteMany({ where: { company: { code: { startsWith: 'RAI' } } } });
  await prisma.building.deleteMany({ where: { company: { code: { startsWith: 'RAI' } } } });
  await prisma.company.deleteMany({ where: { code: { startsWith: 'RAI' } } });
  await w.clean();
}
beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  clock = new Date('2026-12-16T05:20:00Z');
  notices.length = 0;
  emails.length = 0;
  const n = Date.now().toString(36).slice(-4).toUpperCase();
  contoso = await prisma.company.create({ data: { name: `Contoso ${n}`, code: `RAIC${n}` } });
  fabrikam = await prisma.company.create({ data: { name: `Fabrikam ${n}`, code: `RAIF${n}` } });
  const a = await w.user(true);
  const m = await w.user();
  await prisma.userRole.deleteMany({ where: { userId: m.id } });
  await prisma.userRole.create({ data: { userId: m.id, roleId: 'role_builtin_manager' } });
  const o = await w.user();
  admin = { id: a.id, roles: ['ADMIN'] };
  manager = { id: m.id, roles: ['MANAGER'] };
  omar = { id: o.id, roles: ['EMPLOYEE'] };
  companiesOf.clear();
  companiesOf.set(a.id, null).set(m.id, [contoso.id]).set(o.id, [contoso.id]);
  const hq = await rooms.saveBuilding(admin, { companyId: contoso.id, name: `Head Office ${n}`, timeZone: 'Asia/Muscat' });
  const away = await rooms.saveBuilding(admin, { companyId: fabrikam.id, name: `Annex ${n}`, timeZone: 'Asia/Muscat' });
  hall = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Big Hall', capacity: 12, equipment: ['LCD / TV screen'], doorCheckIn: true });
  small = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Meeting Room 2', capacity: 4, equipment: [] });
  pod = await rooms.saveRoom(admin, { buildingId: hq.id, name: 'Room 8', capacity: 8, equipment: ['TV'], openFrom: 8 * 60, openUntil: 18 * 60 });
  other = await rooms.saveRoom(admin, { buildingId: away.id, name: 'Fabrikam Hall', capacity: 10, equipment: ['TV'] });
});

describe('find a room by typing', () => {
  it('the simple reading: free rooms that fit, best first, only the person’s own bookable rooms', async () => {
    const r = await roomAi.find(omar, { text: 'Room for 8 people tomorrow afternoon with a screen' });
    expect(r.source).toBe('simple');
    expect(r.criteria).toMatchObject({ date: '2026-12-17', people: 8, equipment: ['screen'] });
    expect(r.matches.map((m) => m.room.name)).toEqual(['Room 8', 'Big Hall']);
    expect(r.matches[0]!.startAt).toBe(muscat('2026-12-17', '12:00').toISOString());
    // Fabrikam's room is not one Omar may book.
    expect(r.matches.some((m) => m.roomId === other.id)).toBe(false);
  });

  it('a booking in the way moves the room to its first free time; the AI reading is used when it answers', async () => {
    await rooms.book(admin, { roomId: pod.id, startAt: muscat('2026-12-17', '12:00'), endAt: muscat('2026-12-17', '15:00'), title: 'Taken' });
    aiAnswer = { date: '2026-12-17', start: null, end: null, minutes: 60, window: 'afternoon', people: 8, equipment: ['screen'], building: null, seatingStyle: null };
    const r = await roomAi.find(omar, { text: 'eight of us tmrw pm, need a telly', ai: true });
    expect(r.source).toBe('ai');
    expect(r.matches.find((m) => m.roomId === pod.id)?.startAt).toBe(muscat('2026-12-17', '15:00').toISOString());
  });

  it('the AI failing keeps the simple reading, with a plain note; edited chips are matched as they are', async () => {
    aiAnswer = Object.assign(new Error('The AI took too long to answer'), { name: 'AiTimeoutError' });
    const r = await roomAi.find(omar, { text: 'room for 3 tomorrow at 10', ai: true });
    expect(r.source).toBe('simple');
    expect(r.note).toMatch(/didn’t answer in time/);
    const e = await roomAi.find(omar, { criteria: { ...r.criteria, people: 10 } });
    expect(e.source).toBe('edited');
    expect(e.matches.map((m) => m.room.name)).toEqual(['Big Hall']);
  });
});

describe('right-size hint', () => {
  it('2 people in a 12-seat room: the smallest free room in the same building that seats them', async () => {
    const q = { roomId: hall.id, startAt: muscat('2026-12-17', '10:00'), endAt: muscat('2026-12-17', '11:00'), people: 2 };
    expect((await roomAi.rightSize(omar, q)).suggestion?.name).toBe('Meeting Room 2');
    await rooms.book(admin, { roomId: small.id, startAt: q.startAt, endAt: q.endAt, title: 'Taken' });
    expect((await roomAi.rightSize(omar, q)).suggestion?.name).toBe('Room 8');
    expect((await roomAi.rightSize(omar, { ...q, people: 6 })).suggestion).toBeNull();
  });
});

describe('no-show warnings', () => {
  async function screen() {
    await prisma.roomTablet.create({ data: { roomId: hall.id, name: 'Door', createdById: admin.id, tokenHash: `t-${hall.id}`.slice(0, 64), pairedAt: clock } });
  }
  async function series() {
    const parent = await prisma.meeting.create({ data: { title: 'RAI Weekly sync', organizerId: omar.id, createdById: omar.id, startAt: muscat('2026-11-18', '10:00'), endAt: muscat('2026-11-18', '11:00'), status: 'SCHEDULED', roomId: hall.id, recurrenceRule: { freq: 'WEEKLY', interval: 1 } } });
    const dates = ['2026-11-18', '2026-11-25', '2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23'];
    const ids: string[] = [];
    for (const [i, d] of dates.entries()) {
      const m = i === 0 ? parent : await prisma.meeting.create({ data: { title: 'RAI Weekly sync', organizerId: omar.id, createdById: omar.id, startAt: muscat(d, '10:00'), endAt: muscat(d, '11:00'), status: 'SCHEDULED', roomId: hall.id, recurrenceParentId: parent.id, recurrenceStart: muscat(d, '10:00') } });
      const past = d < '2026-12-16';
      const b = await prisma.roomBooking.create({
        data: {
          roomId: hall.id, meetingId: m.id, organizerId: omar.id, createdById: omar.id, startAt: muscat(d, '10:00'), endAt: muscat(d, '11:00'),
          status: past ? (i === 3 ? 'CHECKED_IN' : 'RELEASED') : 'CONFIRMED', checkedInAt: past && i === 3 ? muscat(d, '10:01') : null, freedAt: past && i !== 3 ? muscat(d, '10:10') : null,
        },
      });
      ids.push(b.id);
    }
    return ids;
  }

  it('a risky booking 10–60 minutes away gets one reminder; Keep it stops the asking', async () => {
    await screen();
    const ids = await series();
    expect(await roomAi.sweepReminders()).toBe(1);
    expect(await roomAi.sweepReminders()).toBe(0);
    expect(notices[0]).toMatchObject({ userId: omar.id, title: 'Still need Big Hall at 10:00 AM?', entityType: 'room-check', entityId: ids[4] });
    expect(notices[0]!.body).toContain('3 of the last 4 times');
    expect((await roomAi.checks(omar)).map((c) => c.bookingId)).toEqual([ids[4]]);
    await expect(roomAi.answer(manager, ids[4]!, 'keep')).rejects.toBeInstanceOf(ForbiddenError);
    await roomAi.answer(omar, ids[4]!, 'keep');
    expect(await roomAi.checks(omar)).toEqual([]);
  });

  it('Release it frees a meeting’s room (the meeting stays); a room on its own is cancelled', async () => {
    await screen();
    const ids = await series();
    expect(await roomAi.answer(omar, ids[4]!, 'release')).toEqual({ status: 'RELEASED' });
    expect((await prisma.roomBooking.findUniqueOrThrow({ where: { id: ids[4] } })).status).toBe('RELEASED');
    const own = await rooms.book(omar, { roomId: small.id, startAt: muscat('2026-12-17', '10:00'), endAt: muscat('2026-12-17', '11:00'), title: 'Solo' });
    expect(await roomAi.answer(omar, own.id, 'release')).toEqual({ status: 'CANCELLED' });
  });

  it('repeat no-shows: listed for the admin and the Contoso Manager, not for a Fabrikam-only Manager; releasing future dates asks first on the page and tells the organiser', async () => {
    const ids = await series();
    const list = await roomAi.noShowSeries(admin);
    expect(list).toEqual([expect.objectContaining({ title: 'RAI Weekly sync', samples: 4, noShows: 3, percent: 75, upcoming: 2, roomName: 'Big Hall' })]);
    expect((await roomAi.noShowSeries(manager)).length).toBe(1);
    companiesOf.set(manager.id, [fabrikam.id]);
    expect(await roomAi.noShowSeries(manager)).toEqual([]);
    await expect(roomAi.noShowSeries(omar)).rejects.toBeInstanceOf(ForbiddenError);
    const seriesKey = list[0]!.seriesKey;
    await expect(roomAi.releaseSeries(manager, seriesKey)).rejects.toThrow(/no future dates/);
    expect(await roomAi.releaseSeries(admin, seriesKey)).toEqual({ released: 2 });
    expect((await prisma.roomBooking.findMany({ where: { id: { in: ids.slice(4) } } })).map((b) => b.status)).toEqual(['RELEASED', 'RELEASED']);
    expect(notices.at(-1)).toMatchObject({ userId: omar.id, title: 'Room released for future dates' });
  });

  it('the weekly list goes once on Sunday morning', async () => {
    await series();
    clock = new Date('2026-12-20T05:00:00Z'); // Sunday 9 AM
    expect(await roomAi.weeklyList()).toBeGreaterThanOrEqual(2);
    expect(await roomAi.weeklyList()).toBe(0);
    expect(notices.map((n) => n.userId)).toEqual(expect.arrayContaining([admin.id, manager.id]));
  });
});

describe('room usage insights', () => {
  async function november() {
    for (const d of ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-08', '2026-11-09', '2026-11-10']) {
      await prisma.roomBooking.create({ data: { roomId: hall.id, organizerId: omar.id, createdById: omar.id, title: 'Board', startAt: muscat(d, '08:00'), endAt: muscat(d, '12:00'), status: 'CHECKED_IN', checkedInAt: muscat(d, '08:00'), peopleCount: 2 } });
    }
  }

  it('standard sentences at once; Write with AI keeps checked sentences, refuses invented numbers', async () => {
    await november();
    const first = await roomAi.insights(admin, { month: '2026-11' });
    expect(first.source).toBe('template');
    expect(first.sentences[0]).toMatch(/^In November 2026, the \d+ meeting rooms had 6 bookings/);
    expect(first.emailOn).toBe(false);

    aiSentences = ['Big Hall carries the month with 6 bookings.', 'Meeting Room 2 is under-used.', 'Bookings average 2 people.'];
    await roomAi.write(admin, { month: '2026-11' });
    await roomAi.waitForWriting();
    const done = await roomAi.insights(admin, { month: '2026-11' });
    expect(done.source).toBe('ai');
    expect(done.sentences).toEqual(aiSentences);

    aiSentences = ['Big Hall is 85% booked.', 'Meeting Room 2 is under-used.', 'Fine.'];
    await roomAi.write(manager, { month: '2026-11' });
    await roomAi.waitForWriting();
    const checked = await roomAi.insights(manager, { month: '2026-11' });
    expect(checked.source).toBe('template');
    expect(checked.note).toMatch(/figures that aren’t in the data/);
    expect(checked.emailOn).toBeNull();
    await expect(roomAi.insights(omar, {})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('an Arabic reader gets Arabic sentences; the monthly email goes once to each, in their language', async () => {
    await november();
    await prisma.user.update({ where: { id: manager.id }, data: { locale: 'ar' } });
    const ar = await roomAi.insights(manager, { month: '2026-11' });
    expect(ar.sentences[0]).toMatch(/[؀-ۿ]/);
    await expect(roomAi.setEmail(manager, true)).rejects.toBeInstanceOf(ForbiddenError);
    await roomAi.setEmail(admin, true);
    clock = new Date('2026-12-02T05:00:00Z');
    aiSentences = new Error('provider down');
    expect(await roomAi.monthlyEmail()).toBeGreaterThanOrEqual(2);
    expect(await roomAi.monthlyEmail()).toBe(0);
    const toManager = emails.find((e) => e.userId === manager.id)!;
    expect(toManager.title).toMatch(/[؀-ۿ]/);
    expect(emails.find((e) => e.userId === admin.id)!.body).toMatch(/^In November 2026/);
    await prisma.systemSetting.deleteMany({ where: { key: 'rooms.insightsEmail' } });
  });
});
