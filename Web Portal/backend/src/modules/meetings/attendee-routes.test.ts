import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createAttendeeService } from './attendee-service';
import type { MeetingRepository, MeetingRecord, CreateMeetingData } from './meeting-repository';
import type { AttendeeRepository, AttendeeRecord, CreateAttendeeData, UpdateAttendeeData } from './attendee-repository';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { PersonOptions } from '../companies/person-options';

function meetingRepo(attendeesOf: Record<string, string[]> = {}): MeetingRepository {
  const rows = new Map<string, MeetingRecord>();
  let seq = 0;
  return {
    async create(d: CreateMeetingData) {
      const now = new Date();
      const rec: MeetingRecord = {
        id: `m${seq++}`, title: d.title, description: null, category: null, status: d.status ?? 'DRAFT',
        projectId: d.projectId ?? null, organizerId: d.organizerId, location: null, onlineLink: null,
        startAt: d.startAt, endAt: null, timeZone: null, recurrenceRule: null, recurrenceParentId: null,
        templateId: null, transcript: null, invitesSentAt: null, reminderSentAt: null, createdById: d.createdById, createdAt: now, updatedAt: now,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async list() { return [...rows.values()]; },
    async update(id, patch) { const u = { ...rows.get(id)!, ...patch } as MeetingRecord; rows.set(id, u); return u; },
    async softDelete(id) { rows.delete(id); },
    async markInvitesSent() {},
    async markReminderSent() {},
   
    async accessCore(id) { const m = rows.get(id); return m ? { organizerId: m.organizerId, createdById: m.createdById, projectId: m.projectId, attendeeUserIds: attendeesOf[id] ?? [], activeAttendeeUserIds: attendeesOf[id] ?? [] } : null; },
  };
}

function attendeeRepo(): AttendeeRepository {
  const rows = new Map<string, AttendeeRecord>();
  let seq = 0;
  return {
    async add(d: CreateAttendeeData) {
      const rec: AttendeeRecord = {
        id: `a${seq++}`, meetingId: d.meetingId, userId: d.userId ?? null, externalName: d.externalName ?? null,
        externalEmail: d.externalEmail ?? null, role: d.role ?? 'REQUIRED', attendance: d.attendance ?? 'INVITED',
        department: d.department ?? null, isOrganizer: d.isOrganizer ?? false, response: 'PENDING', respondedAt: null, invitedAt: null, createdAt: new Date(),
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((a) => a.meetingId === meetingId); },
    async distinctUserIdsForMeetings(ids) { return [...new Set([...rows.values()].filter((a) => a.userId && ids.includes(a.meetingId)).map((a) => a.userId!))]; },
    async update(id, patch: UpdateAttendeeData) { const u = { ...rows.get(id)!, ...patch } as AttendeeRecord; rows.set(id, u); return u; },
    async remove(id) { rows.delete(id); },
  };
}

const tokenService = createTokenService({
  accessSecret: 'att-access', refreshSecret: 'att-refresh', accessTtl: 900, refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const tokenFor = async (id: string, roles: string[]) => (await tokenService.issueTokens({ id, roles })).accessToken;

async function makeApp(attendeesOf: Record<string, string[]> = {}, personOptions?: PersonOptions) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const meetings = meetingRepo(attendeesOf);
  const meetingService = createMeetingService({ meetings });
  const meetingAccess = createMeetingAccess({ meetings, projectAccess: { async canViewProject() { return false; }, async accessibleProjectIds() { return []; } } });
  const removed: { meetingId: string; attendeeId: string }[] = [];
  const attendeeService = createAttendeeService({
    attendees: attendeeRepo(),
    // 1.26: the people list is the organizers' (server.ts hands the attendee service the manage check).
    canEditMeeting: meetingAccess.canManageMeeting,
    onRemoved: (meetingId, a) => { removed.push({ meetingId, attendeeId: a.id }); },
  });
  const app = await buildApp({ authService, tokenService, meetingService, meetingAccess, attendeeService, ...(personOptions ? { personOptions } : {}) });
  return { app, meetingService, removed };
}

async function ownedMeeting(app: Awaited<ReturnType<typeof makeApp>>['app'], owner: string) {
  const res = await app.inject({
    method: 'POST', url: '/api/v1/meetings',
    headers: { authorization: `Bearer ${await tokenFor(owner, ['EMPLOYEE'])}` },
    payload: { title: 'Roster meeting', startAt: '2026-10-01T09:00:00Z' },
  });
  return res.json().data.id as string;
}

describe('Attendee routes', () => {
  it('adds an internal attendee to a meeting the caller organizes', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const res = await app.inject({
      method: 'POST', url: `/api/v1/meetings/${id}/attendees`,
      headers: { authorization: `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}` },
      payload: { userId: 'u2', role: 'OPTIONAL' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ userId: 'u2', role: 'OPTIONAL', attendance: 'INVITED' });
  });

  it('rejects a duplicate internal attendee (409)', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const auth = `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}`;
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: auth }, payload: { userId: 'u2' } });
    const dup = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: auth }, payload: { userId: 'u2' } });
    expect(dup.statusCode).toBe(409);
  });

  it('forbids an outsider from adding attendees (403) and hides the roster (404)', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const outsider = `Bearer ${await tokenFor('u9', ['EMPLOYEE'])}`;
    const add = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: outsider }, payload: { userId: 'u2' } });
    expect(add.statusCode).toBe(403);
    const list = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: outsider } });
    expect(list.statusCode).toBe(404);
  });

  it('marks attendance via PATCH', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const auth = `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}`;
    const added = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: auth }, payload: { externalName: 'Guest Q', externalEmail: 'q@ext.co' } });
    const attendeeId = added.json().data.id;
    const res = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${attendeeId}`, headers: { authorization: auth }, payload: { attendance: 'PRESENT' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.attendance).toBe('PRESENT');
  });

  it('removes an attendee (204)', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const auth = `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}`;
    const added = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: auth }, payload: { userId: 'u2' } });
    const attendeeId = added.json().data.id;
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/meetings/${id}/attendees/${attendeeId}`, headers: { authorization: auth } });
    expect(res.statusCode).toBe(204);
    const list = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: auth } });
    expect(list.json().data).toHaveLength(0);
  });
});

describe('Attendee routes — only meeting editors change the roster (SEC-06)', () => {
  it('lets an attendee read the roster and record their own attendance, but not change anyone else', async () => {
    const attendeesOf: Record<string, string[]> = {};
    const { app, removed } = await makeApp(attendeesOf);
    const id = await ownedMeeting(app, 'u1');
    const organizer = { authorization: `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}` };
    const u2Row = (await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: organizer, payload: { userId: 'u2', role: 'OPTIONAL' } })).json().data.id;
    const u3Row = (await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: organizer, payload: { userId: 'u3' } })).json().data.id;
    attendeesOf[id] = ['u2', 'u3'];
    const optional = { authorization: `Bearer ${await tokenFor('u2', ['EMPLOYEE'])}` };

    expect((await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/attendees`, headers: optional })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: optional, payload: { userId: 'u7' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/meetings/${id}/attendees/${u3Row}`, headers: optional })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${u3Row}`, headers: optional, payload: { attendance: 'ABSENT' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${u2Row}`, headers: optional, payload: { role: 'REQUIRED' } })).statusCode).toBe(403);
    const own = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${u2Row}`, headers: optional, payload: { attendance: 'PRESENT' } });
    expect(own.statusCode).toBe(200);
    expect(own.json().data.attendance).toBe('PRESENT');
    expect(removed).toHaveLength(0);

    // The organizer's removal fires the hook that retracts the calendar invitation (MTG-02).
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/meetings/${id}/attendees/${u3Row}`, headers: organizer })).statusCode).toBe(204);
    expect(removed).toEqual([{ meetingId: id, attendeeId: u3Row }]);
  });

  it('lets an attendee answer their own invitation, and the organizer record a guest’s answer', async () => {
    const attendeesOf: Record<string, string[]> = {};
    const { app } = await makeApp(attendeesOf);
    const id = await ownedMeeting(app, 'u1');
    const organizer = { authorization: `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}` };
    const u2Row = (await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: organizer, payload: { userId: 'u2' } })).json().data.id;
    const u3Row = (await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: organizer, payload: { userId: 'u3' } })).json().data.id;
    const guest = (await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: organizer, payload: { externalName: 'Guest', externalEmail: 'g@ext.co' } })).json().data.id;
    attendeesOf[id] = ['u2', 'u3'];
    const u2 = { authorization: `Bearer ${await tokenFor('u2', ['EMPLOYEE'])}` };

    const own = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${u2Row}`, headers: u2, payload: { response: 'ACCEPTED' } });
    expect(own.statusCode).toBe(200);
    expect(own.json().data).toMatchObject({ response: 'ACCEPTED' });
    expect(own.json().data.respondedAt).toBeTruthy();
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${u3Row}`, headers: u2, payload: { response: 'DECLINED' } })).statusCode).toBe(403);
    const recorded = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${guest}`, headers: organizer, payload: { response: 'DECLINED' } });
    expect(recorded.json().data.response).toBe('DECLINED');
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${guest}`, headers: organizer, payload: { response: 'MAYBE' } })).statusCode).toBe(400);
  });

  // 1.22 (the compact People rows): "No email address" becomes a small "Add email" for a guest.
  it('the organizer adds a guest’s missing email address — a guest only, checked, not one already on the meeting; nobody else may', async () => {
    const attendeesOf: Record<string, string[]> = {};
    const { app } = await makeApp(attendeesOf);
    const id = await ownedMeeting(app, 'u1');
    const organizer = { authorization: `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}` };
    const add = (payload: object) => app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: organizer, payload });
    const walkIn = (await add({ externalName: 'Walk-in' })).json().data.id;
    await add({ externalName: 'Guest', externalEmail: 'g@ext.co' });
    const member = (await add({ userId: 'u2' })).json().data.id;
    attendeesOf[id] = ['u2'];
    const patch = (attendeeId: string, payload: object, headers = organizer) => app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${attendeeId}`, headers, payload });

    expect((await patch(walkIn, { externalEmail: 'not an address' })).statusCode).toBe(400);
    expect((await patch(walkIn, { externalEmail: 'G@ext.co' })).statusCode).toBe(409);
    expect((await patch(member, { externalEmail: 'u2@x.co' })).statusCode).toBe(400);
    expect((await patch(walkIn, { externalEmail: 'walk@ext.co' }, { authorization: `Bearer ${await tokenFor('u2', ['EMPLOYEE'])}` })).statusCode).toBe(403);
    const ok = await patch(walkIn, { externalEmail: ' Walk@Ext.co ' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toMatchObject({ externalName: 'Walk-in', externalEmail: 'walk@ext.co' });
  });

  it('suggests attendees only from previous meetings the caller can see (SEC-22)', async () => {
    const { app } = await makeApp();
    const mine = { authorization: `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}` };
    const other = { authorization: `Bearer ${await tokenFor('u8', ['EMPLOYEE'])}` };
    const current = await ownedMeeting(app, 'u1');
    const myOld = await ownedMeeting(app, 'u1');
    const privateOld = await ownedMeeting(app, 'u8');
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${myOld}/attendees`, headers: mine, payload: { userId: 'colleague' } });
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${privateOld}/attendees`, headers: other, payload: { userId: 'board-member' } });
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${current}/attendees/suggestions?from=${myOld},${privateOld}`, headers: mine });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(['colleague']);
  });
});

// Companies: someone invited from another company doesn't find the meeting's people in their directory
// (only colleagues and teammates are there), so the roster carries their names and pictures — the
// organizer's too — for whoever may see the meeting (spec §8.7: names show where you can see them).
describe('Attendee routes — the meeting’s people by name', () => {
  const NAMES: Record<string, [string, string]> = { u1: ['Ana', 'Alpha'], u2: ['Bob', 'Betaonly'] };
  const options: PersonOptions = async (ids) => ids.filter((id) => NAMES[id]).map((id) => ({ id, firstName: NAMES[id]![0], lastName: NAMES[id]![1], username: id, avatarUrl: id === 'u2' ? '/uploads/bob.png' : null }));

  it('the roster comes with every person’s name and picture, the organizer first', async () => {
    const { app } = await makeApp({}, options);
    const id = await ownedMeeting(app, 'u1');
    const u1 = { authorization: `Bearer ${await tokenFor('u1', ['EMPLOYEE'])}` };
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: u1, payload: { userId: 'u2' } });
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: u1, payload: { externalName: 'Guest G', externalEmail: 'g@x.test' } });
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/attendees`, headers: u1 });
    expect(res.statusCode).toBe(200);
    expect(res.json().people).toEqual([
      { id: 'u1', name: 'Ana Alpha', avatarUrl: null },
      { id: 'u2', name: 'Bob Betaonly', avatarUrl: '/uploads/bob.png' },
    ]);
    expect(res.json().data.map((a: { userId: string | null }) => a.userId)).toEqual(['u2', null]);
  });

  it('someone who may not see the meeting still gets nothing', async () => {
    const { app } = await makeApp({}, options);
    const id = await ownedMeeting(app, 'u1');
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/attendees`, headers: { authorization: `Bearer ${await tokenFor('u9', ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(404);
    expect(res.json().people).toBeUndefined();
  });
});


// 1.26.0 (owner, 2 Dec 2026): co-organizers — a switch on a staff attendee; only organizers change the people.
describe('Attendee routes: co-organizers (1.26.0)', () => {
  const as = async (id: string) => ({ authorization: `Bearer ${await tokenFor(id, ['EMPLOYEE'])}` });

  it('the organizer adds someone as a co-organizer, and switches it off again', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const added = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: await as('u1'), payload: { userId: 'u2', isOrganizer: true } });
    expect(added.statusCode).toBe(201);
    expect(added.json().data).toMatchObject({ userId: 'u2', isOrganizer: true });
    const off = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${added.json().data.id}`, headers: await as('u1'), payload: { isOrganizer: false } });
    expect(off.statusCode).toBe(200);
    expect(off.json().data.isOrganizer).toBe(false);
  });

  it('an outside guest can’t be a co-organizer (400)', async () => {
    const { app } = await makeApp();
    const id = await ownedMeeting(app, 'u1');
    const add = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: await as('u1'), payload: { externalName: 'Guest', isOrganizer: true } });
    expect(add.statusCode).toBe(400);
    const guest = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: await as('u1'), payload: { externalName: 'Guest' } });
    const sw = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${guest.json().data.id}`, headers: await as('u1'), payload: { isOrganizer: true } });
    expect(sw.statusCode).toBe(400);
  });

  it('an invited employee may update the meeting but not its people or co-organizers', async () => {
    const { app } = await makeApp({ m0: ['u2'] });
    const id = await ownedMeeting(app, 'u1');
    expect(id).toBe('m0');
    const roster = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: await as('u1'), payload: { userId: 'u2' } });
    const add = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/attendees`, headers: await as('u2'), payload: { userId: 'u3' } });
    expect(add.statusCode).toBe(403);
    const self = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${roster.json().data.id}`, headers: await as('u2'), payload: { isOrganizer: true } });
    expect(self.statusCode).toBe(403);
    // …their own answer still works.
    const answer = await app.inject({ method: 'PATCH', url: `/api/v1/meetings/${id}/attendees/${roster.json().data.id}`, headers: await as('u2'), payload: { response: 'ACCEPTED' } });
    expect(answer.statusCode).toBe(200);
  });

  it('the new-meeting form saves co-organizers with the people', async () => {
    const { app } = await makeApp();
    const res = await app.inject({
      method: 'POST', url: '/api/v1/meetings', headers: await as('u1'),
      payload: { title: 'Kick-off', startAt: '2026-12-12T09:00:00Z', attendees: [{ userId: 'u2', isOrganizer: true }, { userId: 'u3' }] },
    });
    expect(res.statusCode).toBe(201);
    const people = await app.inject({ method: 'GET', url: `/api/v1/meetings/${res.json().data.id}/attendees`, headers: await as('u1') });
    expect(people.json().data.map((a: { userId: string; isOrganizer: boolean }) => [a.userId, a.isOrganizer])).toEqual([['u2', true], ['u3', false]]);
  });
});
