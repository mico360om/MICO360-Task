import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { memoryMeetings } from './meeting-memory.fixture';
import { RoomTakenError, type Rooms } from '../rooms/rooms';
import { ForbiddenError } from '../../lib/http-errors';
import { createMemoryAuditRepository } from '../audit/audit-repository';
import { createMeetingHistory } from './meeting-history';

// 1.28 Meeting rooms: the meeting routes keep a meeting's room — organizers pick it, a picked room fills the
// place and an end time, a taken time is refused before anything is saved, and every save brings the booking
// in line (rooms.reconcile; its own rules have DB tests in tests/integration/rooms-meetings.test.ts).
const tokenService = createTokenService({
  accessSecret: 'mr-access',
  refreshSecret: 'mr-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const as = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const HOUR = 3600_000;

async function makeApp(opts: { taken?: boolean; clash?: boolean; attachFails?: boolean; seriesFails?: boolean } = {}) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const meetings = memoryMeetings();
  const people = new Map<string, { attendeeUserIds: string[]; coOrganizerIds: string[]; activeAttendeeUserIds: string[] }>();
  const meetingAccess = createMeetingAccess({
    meetings: {
      async accessCore(id: string) {
        const core = await meetings.accessCore(id);
        return core ? { ...core, ...(people.get(id) ?? {}) } : null;
      },
    },
    memberships: async (userId, ids) =>
      new Map(ids.flatMap((id) => {
        const p = people.get(id);
        return p?.attendeeUserIds.includes(userId) ? [[id, { coOrganizer: p.coOrganizerIds.includes(userId), invited: p.activeAttendeeUserIds.includes(userId) }] as const] : [];
      })),
  });
  const meetingService = createMeetingService({ meetings, access: meetingAccess });
  const calls: Array<[string, ...unknown[]]> = [];
  const rooms = {
    async applyRoomToMeeting(v: { id: string }, roomId: string | null, startAt: Date, endAt: Date | null, current?: string | null) {
      calls.push(['apply', v.id, roomId, current ?? null]);
      if (roomId === 'locked') throw new ForbiddenError('You can’t book this room.');
      if (!roomId) return { roomId: null, endAt };
      return { roomId, location: `${roomId === 'r1' ? 'Room 1' : 'Room 2'} · HQ`, endAt: endAt ?? new Date(startAt.getTime() + HOUR) };
    },
    async checkMeetingSlot(m: { id: string; roomId: string | null }, startAt: Date, _end: Date | null, ignoreBookingId?: string | null) {
      calls.push(['check', m.id, m.roomId, startAt.toISOString(), ...(ignoreBookingId ? [ignoreBookingId] : [])]);
      if (opts.taken && m.roomId) throw new RoomTakenError('Room 1 · HQ', false);
    },
    async reconcile(ids: string[]) {
      calls.push(['reconcile', ...ids]);
      return { clashes: opts.clash ? ids.map((meetingId) => ({ meetingId, startAt: new Date('2026-12-17T06:00:00Z'), roomLabel: 'Room 1 · HQ' })) : [] };
    },
    async holdForMeeting(v: { id: string }, roomId: string, startAt: Date, endAt: Date | null, ignore: { meetingId?: string | null; bookingId?: string | null }) {
      calls.push(['hold', v.id, roomId, startAt.toISOString(), ignore.meetingId ?? null, ignore.bookingId ?? null]);
      if (opts.taken) throw new RoomTakenError('Room 1 · HQ', false);
      return { bookingId: 'hold1', endAt: endAt ?? new Date(startAt.getTime() + HOUR) };
    },
    async attachHold(bookingId: string, meetingId: string) {
      calls.push(['attach', bookingId, meetingId]);
      if (opts.attachFails) throw new Error('lost the database');
    },
    async dropHold(bookingId: string) {
      calls.push(['drop', bookingId]);
    },
    async checkOwnBooking(v: { id: string }, bookingId: string) {
      calls.push(['own', v.id, bookingId]);
      if (bookingId === 'theirs') throw new ForbiddenError('Only the person who booked the room can make it a meeting.');
      return { id: bookingId, roomId: 'r1' };
    },
    async cancelBooking(v: { id: string }, bookingId: string) {
      calls.push(['cancelOwn', v.id, bookingId]);
    },
    async releaseOrphans() {
      calls.push(['orphans']);
      return 0;
    },
    async reconcileSeriesOf(id: string) {
      calls.push(['reconcileSeries', id]);
      return { clashes: [] };
    },
    async mayViewRoom(v: { id: string }) {
      return v.id !== 'inv';
    },
    async meetingRooms(ids: string[]) {
      return new Map(ids.map((id) => {
        const roomId = meetings.rows.get(id)?.roomId ?? null;
        return [id, { room: roomId ? { id: roomId, label: 'Room 1 · HQ' } : null, roomBooking: roomId ? { status: 'CONFIRMED', clashNote: null } : null }] as const;
      }));
    },
  } as unknown as Rooms;
  const audit = createMemoryAuditRepository();
  const meetingHistory = createMeetingHistory({ audit });
  const meetingSeriesService = opts.seriesFails
    ? ({ async start() { throw new Error('lost the database'); }, async describe() { return null; } } as never)
    : undefined;
  const app = await buildApp({ authService, tokenService, meetingService, meetingAccess, rooms, meetingHistory, ...(meetingSeriesService ? { meetingSeriesService } : {}) });
  const m = await meetingService.createMeeting({ title: 'Site review', organizerId: 'boss', createdById: 'boss', startAt: new Date('2026-12-10T06:00:00Z'), endAt: new Date('2026-12-10T07:00:00Z'), roomId: 'r1', location: 'Room 1 · HQ' });
  people.set(m.id, { attendeeUserIds: ['inv'], coOrganizerIds: [], activeAttendeeUserIds: ['inv'] });
  calls.length = 0;
  return { app, id: m.id, meetings, calls, audit };
}

describe('meeting routes keep the meeting’s room (1.28)', () => {
  it('a new meeting with a room and no end: the room fills the place and an end time, the time is checked, then it is booked', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'Design review', startAt: '2026-12-11T06:00:00Z', roomId: 'r1' } });
    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ roomId: 'r1', location: 'Room 1 · HQ', endAt: '2026-12-11T07:00:00.000Z', room: { id: 'r1', label: 'Room 1 · HQ' } });
    expect(calls.map((c) => c[0])).toEqual(['apply', 'hold', 'attach', 'reconcile']);
    expect(calls[2]).toEqual(['attach', 'hold1', res.json().data.id]);
  });

  it('a new meeting whose hold can’t be handed over: the hold is let go (no booking left without a meeting)', async () => {
    const { app, calls } = await makeApp({ attachFails: true });
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'Design review', startAt: '2026-12-11T06:00:00Z', roomId: 'r1' } });
    expect(res.statusCode).toBe(500);
    expect(calls.map((c) => c[0])).toEqual(['apply', 'hold', 'attach', 'drop']);
    expect(calls.at(-1)).toEqual(['drop', 'hold1']);
  });

  it('a new repeating meeting whose repeats can’t be made: the hold is let go too', async () => {
    const { app, calls } = await makeApp({ seriesFails: true });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/meetings',
      headers: await as('boss'),
      payload: { title: 'Weekly review', startAt: '2026-12-10T06:00:00Z', roomId: 'r1', recurrenceRule: { freq: 'WEEKLY', interval: 1, byDay: ['TH'], count: 4 } },
    });
    expect(res.statusCode).toBe(500);
    expect(calls.map((c) => c[0])).toEqual(['apply', 'hold', 'drop']);
  });

  it('“Make it a meeting”: its own room-only booking isn’t in the way, and the meeting takes it over', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'Design review', startAt: '2026-12-11T06:00:00Z', endAt: '2026-12-11T07:00:00Z', roomId: 'r1', fromBookingId: 'bk1' } });
    expect(res.statusCode).toBe(201);
    const id = res.json().data.id;
    expect(calls.map((c) => c[0])).toEqual(['apply', 'own', 'hold', 'attach', 'cancelOwn', 'reconcile']);
    expect(calls[2]).toEqual(['hold', 'boss', 'r1', '2026-12-11T06:00:00.000Z', null, 'bk1']);
    expect(calls[3]).toEqual(['attach', 'hold1', id]);
    expect(calls[4]).toEqual(['cancelOwn', 'boss', 'bk1']);
  });

  it('“Make it a meeting” with someone else’s booking: refused before anything is saved', async () => {
    const { app, meetings, calls } = await makeApp();
    const count = meetings.rows.size;
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'X', startAt: '2026-12-11T06:00:00Z', endAt: '2026-12-11T07:00:00Z', roomId: 'r1', fromBookingId: 'theirs' } });
    expect(res.statusCode).toBe(403);
    expect(meetings.rows.size).toBe(count);
    expect(calls.some((c) => c[0] === 'hold')).toBe(false);
  });

  it('a new meeting without a room keeps no end time and books nothing', async () => {
    const { app, calls } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'Call', startAt: '2026-12-11T06:00:00Z' } });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ endAt: null, room: null });
    expect(calls.filter((c) => c[0] === 'check')).toEqual([]);
  });

  it('a room the person may not book is refused (nothing saved)', async () => {
    const { app, meetings } = await makeApp();
    const count = meetings.rows.size;
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'X', startAt: '2026-12-11T06:00:00Z', roomId: 'locked' } });
    expect(res.statusCode).toBe(403);
    expect(meetings.rows.size).toBe(count);
  });

  it('a new meeting at a time its room is taken: 409 ROOM_TAKEN, nothing saved', async () => {
    const { app, meetings } = await makeApp({ taken: true });
    const count = meetings.rows.size;
    const res = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await as('boss'), payload: { title: 'X', startAt: '2026-12-11T06:00:00Z', roomId: 'r1' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: 'ROOM_TAKEN', message: 'Room 1 · HQ is booked at that time — pick another time or room.' });
    expect(meetings.rows.size).toBe(count);
  });

  it('an invited editor moves the meeting to a time its room is taken: refused, the meeting unchanged', async () => {
    const { app, id, meetings } = await makeApp({ taken: true });
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { startAt: '2026-12-10T09:00:00Z', endAt: '2026-12-10T10:00:00Z' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ROOM_TAKEN');
    expect(meetings.rows.get(id)!.startAt.toISOString()).toBe('2026-12-10T06:00:00.000Z');
  });

  it('an invited editor moves it to a free time: saved and its booking moved', async () => {
    const { app, id, calls } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { startAt: '2026-12-10T09:00:00Z', endAt: '2026-12-10T10:00:00Z' } });
    expect(res.statusCode).toBe(200);
    // The new time is held (its own booking not in the way) before the save, then handed to the meeting.
    expect(calls.map((c) => c[0])).toEqual(['apply', 'hold', 'attach', 'reconcile']);
    expect(calls[1]).toEqual(['hold', 'inv', 'r1', '2026-12-10T09:00:00.000Z', id, null]);
  });

  it('an invited editor can’t change the room (organizers only); sending the same room is fine', async () => {
    const { app, id, meetings } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { roomId: 'r2' } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toMatch(/room/);
    expect(meetings.rows.get(id)!.roomId).toBe('r1');
    expect((await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { roomId: 'r1', title: 'Same room' } })).statusCode).toBe(200);
  });

  it('the organizer changes the room: the place follows, the old room is the one kept without asking', async () => {
    const { app, id, calls } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('boss'), payload: { roomId: 'r2' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ roomId: 'r2', location: 'Room 2 · HQ' });
    expect(calls[0]).toEqual(['apply', 'boss', 'r2', 'r1']);
  });

  it('History keeps a room change by name (old → new)', async () => {
    const { app, id, audit } = await makeApp();
    await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('boss'), payload: { roomId: 'r2' } });
    const rows = await audit.list({ module: 'meetings', entityId: id } as never);
    const changed = rows.find((r) => r.action === 'meeting.updated')!;
    expect(changed.oldValue).toMatchObject({ room: 'Room 1 · HQ' });
    expect(changed.newValue).toMatchObject({ room: 'Room 2 · HQ' });
  });

  it('removing the room keeps the place text and frees the booking', async () => {
    const { app, id, calls } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('boss'), payload: { roomId: null } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ roomId: null, location: 'Room 1 · HQ', room: null });
    expect(calls).toContainEqual(['reconcile', id]);
  });

  it('dates whose room is taken come back with the save', async () => {
    const { app, id } = await makeApp({ clash: true });
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('boss'), payload: { title: 'Renamed' } });
    expect(res.json().data.roomClashes).toEqual([{ meetingId: id, startAt: '2026-12-17T06:00:00.000Z', roomLabel: 'Room 1 · HQ' }]);
  });

  it('cancelling or deleting the meeting frees its room', async () => {
    const { app, id, calls } = await makeApp();
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/cancel`, headers: await as('boss'), payload: {} })).statusCode).toBe(200);
    expect(calls).toContainEqual(['reconcile', id]);
    calls.length = 0;
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/meetings/${id}`, headers: await as('boss') })).statusCode).toBe(204);
    expect(calls).toContainEqual(['reconcile', id]);
  });

  it('the meeting page shows its room and booking', async () => {
    const { app, id } = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}`, headers: await as('boss') });
    expect(res.json().data).toMatchObject({ room: { id: 'r1', label: 'Room 1 · HQ' }, roomBooking: { status: 'CONFIRMED', clashNote: null } });
  });

  it('1.28.1 review: the meeting answer says whether this person may open the room’s details', async () => {
    const { app, id } = await makeApp();
    const boss = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}`, headers: await as('boss') });
    expect(boss.json().data.room).toMatchObject({ id: 'r1', canViewDetails: true });
    const inv = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}`, headers: await as('inv') });
    expect(inv.statusCode).toBe(200);
    expect(inv.json().data.room).toMatchObject({ id: 'r1', canViewDetails: false });
  });
});
