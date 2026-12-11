import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createNoteService } from './note-service';
import { createActionItemService } from './action-item-service';
import { createAttendeeService } from './attendee-service';
import type { MeetingRepository, MeetingRecord, CreateMeetingData } from './meeting-repository';
import type { NoteRepository, NoteRecord, CreateNoteData, UpdateNoteData } from './note-repository';
import type { ActionItemRepository, ActionItemRecord, CreateActionItemData, UpdateActionItemData } from './action-item-repository';
import type { AttendeeRepository, AttendeeRecord, CreateAttendeeData, UpdateAttendeeData } from './attendee-repository';
import { ClientIdTakenError } from '../offline/client-id';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';

/** Offline app, Task 5: clash checks for meeting notes, action items and attendance; repeat-safe creates. */

function meetingRepo(attendeesOf: Record<string, string[]>): MeetingRepository {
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

function noteRepo(): NoteRepository {
  const rows = new Map<string, NoteRecord>();
  let seq = 0;
  return {
    async add(d: CreateNoteData) {
      if (d.clientId && [...rows.values()].some((n) => n.authorId === d.authorId && n.clientId === d.clientId)) throw new ClientIdTakenError();
      const now = new Date();
      const rec: NoteRecord = {
        id: `n${seq++}`, meetingId: d.meetingId, agendaItemId: d.agendaItemId ?? null, authorId: d.authorId, type: d.type, body: d.body,
        bodyFormat: d.bodyFormat ?? 'PLAIN', highlighted: d.highlighted ?? false, taskId: null, actionItemId: null, decisionId: null,
        createdAt: now, editedAt: null, version: 0, updatedAt: now, clientId: d.clientId ?? null,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findByClientId(authorId, clientId) { return [...rows.values()].find((n) => n.authorId === authorId && n.clientId === clientId) ?? null; },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((n) => n.meetingId === meetingId); },
    async update(id, patch: UpdateNoteData) { const r = rows.get(id)!; const u = { ...r, ...patch, version: (r.version ?? 0) + 1, updatedAt: new Date() } as NoteRecord; rows.set(id, u); return u; },
    async updateIfVersion(id, version, patch) { const r = rows.get(id); if (!r || r.version !== version) return null; return this.update(id, patch); },
    async remove() {},
    async findDeleted() { return null; },
    async restore(id) { return rows.get(id)!; },
    async claimTask() { return false; },
    async releaseTaskClaim() {},
  };
}

function actionRepo(): ActionItemRepository {
  const rows = new Map<string, ActionItemRecord>();
  let seq = 0;
  return {
    async create(d: CreateActionItemData) {
      if (d.clientId && [...rows.values()].some((a) => a.createdById === d.createdById && a.clientId === d.clientId)) throw new ClientIdTakenError();
      const now = new Date();
      const rec: ActionItemRecord = {
        id: `ai${seq++}`, meetingId: d.meetingId ?? null, agendaItemId: null, sourceNoteId: null, projectId: null, description: d.description, assigneeId: d.assigneeId ?? null,
        priority: d.priority ?? 'NORMAL', status: d.status ?? 'OPEN', dueDate: d.dueDate ?? null, progress: 0, completedAt: null, taskId: null, createdById: d.createdById,
        createdAt: now, updatedAt: now, copiedFromId: null, version: 0, clientId: d.clientId ?? null,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findByClientId(createdById, clientId) { return [...rows.values()].find((a) => a.createdById === createdById && a.clientId === clientId) ?? null; },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((a) => a.meetingId === meetingId); },
    async listByTask() { return []; },
    async listForAssignee() { return []; },
    async update(id, patch: UpdateActionItemData) { const r = rows.get(id)!; const u = { ...r, ...patch, version: (r.version ?? 0) + 1, updatedAt: new Date() } as ActionItemRecord; rows.set(id, u); return u; },
    async updateIfVersion(id, version, patch) { const r = rows.get(id); if (!r || r.version !== version) return null; return this.update(id, patch); },
    async remove(id) { rows.delete(id); },
  };
}

function attendeeRepo(): AttendeeRepository {
  const rows = new Map<string, AttendeeRecord>();
  let seq = 0;
  return {
    async add(d: CreateAttendeeData) {
      const rec: AttendeeRecord = {
        id: `a${seq++}`, meetingId: d.meetingId, userId: d.userId ?? null, externalName: d.externalName ?? null, externalEmail: d.externalEmail ?? null,
        role: d.role ?? 'REQUIRED', attendance: d.attendance ?? 'INVITED', department: d.department ?? null, isOrganizer: false, response: 'PENDING',
        respondedAt: null, invitedAt: null, createdAt: new Date(),
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((a) => a.meetingId === meetingId); },
    async distinctUserIdsForMeetings() { return []; },
    async update(id, patch: UpdateAttendeeData) { const u = { ...rows.get(id)!, ...patch } as AttendeeRecord; rows.set(id, u); return u; },
    async remove(id) { rows.delete(id); },
  };
}

const tokenService = createTokenService({
  accessSecret: 'clash-a', refreshSecret: 'clash-r', accessTtl: 900, refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id: string) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles: ['EMPLOYEE'] })).accessToken}` });

/** u1 organizes the meeting; u2 is invited (may edit notes and tick items); u3 is not on it. */
async function setup() {
  const meetings = meetingRepo({ m0: ['u2'] });
  const meetingAccess = createMeetingAccess({ meetings, projectAccess: { async canViewProject() { return false; }, async accessibleProjectIds() { return []; } } });
  const noteService = createNoteService({ notes: noteRepo(), canEditMeeting: meetingAccess.canEditMeeting });
  const actionItemService = createActionItemService({ actionItems: actionRepo(), canEditMeeting: meetingAccess.canEditMeeting });
  const attendeeService = createAttendeeService({ attendees: attendeeRepo(), canEditMeeting: meetingAccess.canManageMeeting });
  const app = await buildApp({
    authService: createAuthService({ users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} }, maxAttempts: 5 }),
    tokenService, meetingService: createMeetingService({ meetings }), meetingAccess, noteService, actionItemService, attendeeService,
    namesOfUsers: async (ids) => new Map(ids.map((i) => [i, i === 'u2' ? 'Mariam' : 'Someone'])),
  });
  const made = await app.inject({ method: 'POST', url: '/api/v1/meetings', headers: await auth('u1'), payload: { title: 'Weekly', startAt: '2026-10-01T09:00:00Z' } });
  const id = made.json().data.id as string;
  const call = async (user: string, method: 'POST' | 'PATCH', url: string, payload: unknown, extra: Record<string, string> = {}) =>
    app.inject({ method, url: `/api/v1${url}`, headers: { ...(await auth(user)), ...extra }, payload: payload as object });
  return { app, id, call, attendeeService };
}

describe('Notes: clash check', () => {
  it('a note unchanged since → applied, version + 1', async () => {
    const { id, call } = await setup();
    const note = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Original' })).json().data;
    expect(note.version).toBe(0);
    const res = await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Mine', baseVersion: 0, base: { body: 'Original' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ body: 'Mine', version: 1 });
  });

  it('a note edited since → 409 with their body, who and when; nothing saved', async () => {
    const { id, call } = await setup();
    const note = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Original' })).json().data;
    expect((await call('u2', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Their words' })).statusCode).toBe(200);
    const res = await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Mine', baseVersion: 0, base: { body: 'Original' } });
    expect(res.statusCode).toBe(409);
    const err = res.json().error;
    expect(err.code).toBe('EDIT_CONFLICT');
    expect(err.applied).toEqual([]);
    expect(err.clashes).toHaveLength(1);
    expect(err.clashes[0]).toMatchObject({ field: 'body', mine: 'Mine', theirs: 'Their words', changedBy: { id: 'u2', name: 'Mariam' } });
    expect(typeof err.clashes[0].changedAt).toBe('string');
    const kept = (await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { highlighted: true })).json().data;
    expect(kept.body).toBe('Their words');
  });

  it('a clash on the body still saves the other fields, and says so', async () => {
    const { id, call } = await setup();
    const note = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Original' })).json().data;
    await call('u2', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Their words' });
    const res = await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Mine', highlighted: true, baseVersion: 0, base: { body: 'Original', highlighted: false } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.applied).toEqual(['highlighted']);
  });

  it('the other person already made the same edit → no clash', async () => {
    const { id, call } = await setup();
    const note = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Original' })).json().data;
    await call('u2', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Same words' });
    const res = await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Same words', baseVersion: 0, base: { body: 'Original' } });
    expect(res.statusCode).toBe(200);
  });

  it('a newer version with no field list: every changed field is checked', async () => {
    const { id, call } = await setup();
    const note = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Original' })).json().data;
    await call('u2', 'PATCH', `/meetings/${id}/notes/${note.id}`, { highlighted: true });
    const res = await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Mine', baseVersion: 0 });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.clashes[0].field).toBe('body');
  });

  it('online: no base → saved as before, and the version still counts', async () => {
    const { id, call } = await setup();
    const note = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Original' })).json().data;
    await call('u2', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Their words' });
    const res = await call('u1', 'PATCH', `/meetings/${id}/notes/${note.id}`, { body: 'Mine' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ body: 'Mine', version: 2 });
  });

  it('a new note with a client id sent again → the same note, 200', async () => {
    const { id, call } = await setup();
    const first = await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Offline note' }, { 'x-client-id': 'c-note-1' });
    expect(first.statusCode).toBe(201);
    const again = await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Offline note' }, { 'x-client-id': 'c-note-1' });
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
    const list = (await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'Other' })).statusCode;
    expect(list).toBe(201);
  });

  it('a repeat from someone who can no longer open the meeting answers as the meeting does (404), a first send 403', async () => {
    const { id, call } = await setup();
    expect((await call('u3', 'POST', `/meetings/${id}/notes`, { body: 'x' }, { 'x-client-id': 'c-3' })).statusCode).toBe(403);
    await call('u2', 'POST', `/meetings/${id}/notes`, { body: 'x' }, { 'x-client-id': 'c-2' });
    // u2 is removed from the meeting: same client id again.
    const meetings = await call('u1', 'POST', '/meetings', { title: 'Other', startAt: '2026-10-02T09:00:00Z' });
    const other = meetings.json().data.id as string;
    const reuse = await call('u2', 'POST', `/meetings/${other}/notes`, { body: 'x' }, { 'x-client-id': 'c-2' });
    expect(reuse.statusCode).toBe(404);
  });

  it('the same client id on another meeting is refused, not answered with that note', async () => {
    const { id, call } = await setup();
    await call('u1', 'POST', `/meetings/${id}/notes`, { body: 'x' }, { 'x-client-id': 'c-9' });
    const other = (await call('u1', 'POST', '/meetings', { title: 'Other', startAt: '2026-10-02T09:00:00Z' })).json().data.id as string;
    const res = await call('u1', 'POST', `/meetings/${other}/notes`, { body: 'y' }, { 'x-client-id': 'c-9' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CLIENT_ID_IN_USE');
  });
});

describe('Action items: clash check', () => {
  it('a tick over someone else’s change → clash on status', async () => {
    const { id, call } = await setup();
    const item = (await call('u1', 'POST', `/meetings/${id}/action-items`, { description: 'Send the quote' })).json().data;
    expect(item.version).toBe(0);
    await call('u2', 'PATCH', `/action-items/${item.id}`, { status: 'CANCELLED' });
    const res = await call('u1', 'PATCH', `/action-items/${item.id}`, { status: 'COMPLETED', baseVersion: 0, base: { status: 'OPEN' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.clashes[0]).toMatchObject({ field: 'status', mine: 'COMPLETED', theirs: 'CANCELLED' });
    expect((await call('u1', 'PATCH', `/action-items/${item.id}`, { progress: 10 })).json().data.status).toBe('CANCELLED');
  });

  it('an item unchanged since → ticked, version + 1, completed time kept', async () => {
    const { id, call } = await setup();
    const item = (await call('u1', 'POST', `/meetings/${id}/action-items`, { description: 'Send the quote' })).json().data;
    const res = await call('u1', 'PATCH', `/action-items/${item.id}`, { status: 'COMPLETED', baseVersion: 0, base: { status: 'OPEN' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'COMPLETED', progress: 100, version: 1 });
    expect(res.json().data.completedAt).toBeTruthy();
  });

  it('someone else changed another field → the tick still goes through', async () => {
    const { id, call } = await setup();
    const item = (await call('u1', 'POST', `/meetings/${id}/action-items`, { description: 'Send the quote' })).json().data;
    await call('u2', 'PATCH', `/action-items/${item.id}`, { priority: 'HIGH' });
    const res = await call('u1', 'PATCH', `/action-items/${item.id}`, { status: 'COMPLETED', baseVersion: 0, base: { status: 'OPEN' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'COMPLETED', priority: 'HIGH', version: 2 });
  });

  it('online: no base → saved as before (status and fields), version counts every update', async () => {
    const { id, call } = await setup();
    const item = (await call('u1', 'POST', `/meetings/${id}/action-items`, { description: 'Send the quote' })).json().data;
    const res = await call('u1', 'PATCH', `/action-items/${item.id}`, { priority: 'HIGH', status: 'IN_PROGRESS' });
    expect(res.json().data).toMatchObject({ priority: 'HIGH', status: 'IN_PROGRESS', version: 2 });
  });

  it('a new item with a client id sent again → the same item, 200', async () => {
    const { id, call } = await setup();
    const first = await call('u1', 'POST', `/meetings/${id}/action-items`, { description: 'Offline item' }, { 'x-client-id': 'c-ai-1' });
    expect(first.statusCode).toBe(201);
    const again = await call('u1', 'POST', `/meetings/${id}/action-items`, { description: 'Offline item' }, { 'x-client-id': 'c-ai-1' });
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
  });
});

describe('Attendance: clash check', () => {
  async function withAttendee() {
    const s = await setup();
    const a = await s.attendeeService.addAttendee(s.id, { userId: 'u2' });
    return { ...s, attendeeId: a.id };
  }

  it('unchanged since → recorded', async () => {
    const { id, call, attendeeId } = await withAttendee();
    const res = await call('u1', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'PRESENT', base: { attendance: 'INVITED' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.attendance).toBe('PRESENT');
  });

  it('changed by someone else to something else → clash, nothing recorded', async () => {
    const { id, call, attendeeId } = await withAttendee();
    await call('u1', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'ABSENT' });
    const res = await call('u2', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'PRESENT', base: { attendance: 'INVITED' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.clashes[0]).toMatchObject({ field: 'attendance', mine: 'PRESENT', theirs: 'ABSENT' });
    const now = await call('u1', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, {});
    expect(now.json().data.attendance).toBe('ABSENT');
  });

  it('someone else already recorded the same → no clash', async () => {
    const { id, call, attendeeId } = await withAttendee();
    await call('u1', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'PRESENT' });
    const res = await call('u2', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'PRESENT', base: { attendance: 'INVITED' } });
    expect(res.statusCode).toBe(200);
  });

  it('online: no base → recorded as before, whatever it was', async () => {
    const { id, call, attendeeId } = await withAttendee();
    await call('u1', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'ABSENT' });
    const res = await call('u2', 'PATCH', `/meetings/${id}/attendees/${attendeeId}`, { attendance: 'PRESENT' });
    expect(res.statusCode).toBe(200);
  });
});
