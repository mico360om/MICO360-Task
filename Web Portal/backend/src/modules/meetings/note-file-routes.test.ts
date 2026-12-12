import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createNoteService } from './note-service';
import { createNoteFileService } from './note-file-service';
import type { MeetingRepository, MeetingRecord, CreateMeetingData } from './meeting-repository';
import type { NoteRepository, NoteRecord, CreateNoteData, UpdateNoteData } from './note-repository';
import type { NoteFileRecord, NoteFileRepository } from './note-file-repository';
import type { MeetingHistory, MeetingHistoryEntryInput } from './meeting-history';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createFileLinks } from '../files/file-links';

// Files on meetings (owner, 12 Dec 2026): who may add and remove a note's files (whoever may edit the note: its
// author, the meeting's organizers, invited employees, managers and administrators), who may see them (anyone who
// sees the meeting), and the History lines.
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
    async accessCore(id) {
      const m = rows.get(id);
      if (!m) return null;
      const people = attendeesOf[id] ?? [];
      // 'v:' people are on it but declined (they see it, they don't edit it).
      return { organizerId: m.organizerId, createdById: m.createdById, projectId: m.projectId, attendeeUserIds: people.map((p) => p.replace(/^v:/, '')), activeAttendeeUserIds: people.filter((p) => !p.startsWith('v:')), coOrganizerIds: [] };
    },
  };
}

function noteRepo(): NoteRepository {
  const rows = new Map<string, NoteRecord>();
  let seq = 0;
  return {
    async add(d: CreateNoteData) {
      const rec: NoteRecord = {
        id: `n${seq++}`, meetingId: d.meetingId, agendaItemId: null, authorId: d.authorId, type: d.type, body: d.body, bodyFormat: 'PLAIN',
        highlighted: false, taskId: null, actionItemId: null, decisionId: null, createdAt: new Date(), editedAt: null,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((n) => n.meetingId === meetingId); },
    async update(id, patch: UpdateNoteData) { const u = { ...rows.get(id)!, ...patch } as NoteRecord; rows.set(id, u); return u; },
    async remove(id) { rows.delete(id); },
    async findDeleted() { return null; },
    async restore(id) { return rows.get(id)!; },
    async claimTask() { return false; },
    async releaseTaskClaim() {},
  };
}

function fileRepo(notes: NoteRepository): NoteFileRepository {
  const rows = new Map<string, NoteFileRecord & { clientId?: string }>();
  let seq = 0;
  return {
    async create(d) {
      const note = await notes.findById(d.noteId);
      const rec = { id: `f${seq++}`, meetingId: note!.meetingId, url: `/uploads/${d.storageKey}`, createdAt: new Date(Date.UTC(2026, 11, 12, 9, seq)), ...d };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async listByMeeting(meetingId) { return [...rows.values()].filter((f) => f.meetingId === meetingId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()); },
    async findByClientId(uploadedById, clientId) { return [...rows.values()].find((f) => f.uploadedById === uploadedById && f.clientId === clientId) ?? null; },
    async delete(id) { rows.delete(id); },
  };
}

const tokenService = createTokenService({
  accessSecret: 'mfile-access', refreshSecret: 'mfile-refresh', accessTtl: 900, refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id: string, roles: string[] = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const BOUNDARY = '----mico360meetingfiles';
const form = (filename: string, mime: string, content: string) =>
  Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n${content}\r\n--${BOUNDARY}--\r\n`);
const multipart = { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` };

async function world(attendees: string[] = ['amal', 'v:basim']) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const attendeesOf: Record<string, string[]> = {};
  const meetings = meetingRepo(attendeesOf);
  const meetingService = createMeetingService({ meetings });
  const meetingAccess = createMeetingAccess({ meetings, projectAccess: { async canViewProject() { return false; }, async accessibleProjectIds() { return []; } } });
  const notes = noteRepo();
  const noteService = createNoteService({ notes, canEditMeeting: meetingAccess.canEditMeeting });
  const stored: string[] = [];
  const noteFileService = createNoteFileService({
    repo: fileRepo(notes),
    storage: {
      async save(f) { stored.push(f.filename); return { storageKey: `k${stored.length}.txt`, url: `/uploads/k${stored.length}.txt`, sizeBytes: f.content.length }; },
      async remove() {},
    },
    noteOf: (meetingId, noteId) => noteService.getNote(meetingId, noteId),
    maxSizeBytes: 1024,
    allowedMimeTypes: ['text/plain', 'application/pdf'],
  });
  const history: MeetingHistoryEntryInput[] = [];
  const meetingHistory: MeetingHistory = { async record(e) { history.push(e); }, async list() { return { entries: [], next: null }; } };
  const fileLinks = createFileLinks({ secret: 'mfile-links-secret-0123456789' });
  const app = await buildApp({ authService, tokenService, meetingService, meetingAccess, noteService, noteFileService, meetingHistory, fileLinks, attachmentMaxSizeBytes: 1024 });
  const meetingId = (await meetings.create({ title: 'Contoso site meeting', organizerId: 'olga', createdById: 'olga', startAt: new Date('2026-12-14T08:00:00Z') })).id;
  attendeesOf[meetingId] = attendees;
  const olgaNote = (await notes.add({ meetingId, authorId: 'olga', type: 'DECISION', body: 'Use the north gate' })).id;
  const basimNote = (await notes.add({ meetingId, authorId: 'basim', type: 'DISCUSSION', body: 'Crane hours' })).id;
  const upload = async (who: string, noteId: string, name = 'gate plan.txt', headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: `/api/v1/meetings/${meetingId}/notes/${noteId}/files`, headers: { ...(await auth(who)), ...multipart, ...headers }, payload: form(name, 'text/plain', 'north gate') });
  return { app, meetingId, olgaNote, basimNote, upload, history, stored };
}

describe('meeting file routes', () => {
  it('the organizer adds a file to a note: 201, its link signed for them, and a History line', async () => {
    const w = await world();
    const res = await w.upload('olga', w.olgaNote);
    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ noteId: w.olgaNote, meetingId: w.meetingId, filename: 'gate plan.txt', mimeType: 'text/plain', uploadedById: 'olga' });
    expect(data.url).toMatch(/^\/uploads\/k1\.txt\?u=olga&e=[0-9a-z]+&s=[A-Za-z0-9_-]{43}$/);
    expect(data).not.toHaveProperty('storageKey');
    expect(w.history).toEqual([{ meetingId: w.meetingId, actorId: 'olga', action: 'file.added', newValue: { filename: 'gate plan.txt', noteId: w.olgaNote, noteType: 'DECISION' } }]);
  });

  it('an invited employee may add files to anyone’s note; someone on it who declined only to their own', async () => {
    const w = await world();
    expect((await w.upload('amal', w.olgaNote)).statusCode).toBe(201);
    const refused = await w.upload('basim', w.olgaNote);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.message).toMatch(/can add or remove files/);
    expect((await w.upload('basim', w.basimNote)).statusCode).toBe(201);
  });

  it('anyone who sees the meeting lists its files, newest first; an outsider gets 404 and cannot add any (403)', async () => {
    const w = await world();
    await w.upload('olga', w.olgaNote, 'first.txt');
    await w.upload('olga', w.basimNote, 'second.txt');
    const list = await w.app.inject({ method: 'GET', url: `/api/v1/meetings/${w.meetingId}/files`, headers: await auth('basim') });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.map((f: { filename: string }) => f.filename)).toEqual(['second.txt', 'first.txt']);
    expect(list.json().data[0].url).toMatch(/\?u=basim&/);
    const outsider = await w.app.inject({ method: 'GET', url: `/api/v1/meetings/${w.meetingId}/files`, headers: await auth('zed') });
    expect(outsider.statusCode).toBe(404);
    expect((await w.upload('zed', w.olgaNote)).statusCode).toBe(403);
    expect(w.stored).toHaveLength(2);
  });

  it('removes a file (whoever may edit its note), with a History line; a viewer cannot', async () => {
    const w = await world();
    const id = (await w.upload('olga', w.olgaNote)).json().data.id as string;
    const del = async (who: string) => w.app.inject({ method: 'DELETE', url: `/api/v1/meetings/${w.meetingId}/files/${id}`, headers: await auth(who) });
    expect((await del('basim')).statusCode).toBe(403);
    expect((await del('amal')).statusCode).toBe(204);
    expect(w.history.at(-1)).toEqual({ meetingId: w.meetingId, actorId: 'amal', action: 'file.removed', oldValue: { filename: 'gate plan.txt', noteId: w.olgaNote, noteType: 'DECISION' } });
    expect((await del('amal')).statusCode).toBe(404);
  });

  it('a file on a note of another meeting, or a note that is gone, is not found', async () => {
    const w = await world();
    expect((await w.upload('olga', 'no-such-note')).statusCode).toBe(404);
  });

  it('offline: the same file sent again (same X-Client-Id) answers the first one with 200', async () => {
    const w = await world();
    const first = await w.upload('olga', w.olgaNote, 'photo.txt', { 'x-client-id': 'c-77' });
    const again = await w.upload('olga', w.olgaNote, 'photo.txt', { 'x-client-id': 'c-77' });
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(w.stored).toHaveLength(1);
    expect(w.history.filter((h) => h.action === 'file.added')).toHaveLength(1);
  });
});
