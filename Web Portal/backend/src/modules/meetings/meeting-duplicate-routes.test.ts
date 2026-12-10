import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { memoryMeetings } from './meeting-memory.fixture';
import type { MeetingDuplicator } from './meeting-duplicate';
import type { NoteTaskService } from './note-task-service';

// 1.25.3 (owner, 2 Dec): Duplicate copies everything, and asks what to do with the original's tasks ("Give Option"):
// GET tells the website whether to ask; POST takes { tasks: 'none' | 'link' | 'new' } ('none' when not given).
const tokenService = createTokenService({
  accessSecret: 'dup-access',
  refreshSecret: 'dup-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const as = async (id: string) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles: ['EMPLOYEE'] })).accessToken}` });

async function makeApp(opts: { failNote?: string } = {}) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const meetings = memoryMeetings();
  const copy = vi.fn<MeetingDuplicator['copy']>(async (_src, data, _actor, mode) => {
    const made = await meetings.create(data);
    return { meetingId: made.id, taskNotes: mode === 'new' ? [{ noteId: 'n1', overrides: { title: 'Order the rebar' } }, { noteId: 'n2', overrides: { title: 'Check the crane' } }] : [] };
  });
  const createTaskFromNote = vi.fn<NoteTaskService['createTaskFromNote']>(async (_m, noteId) => {
    if (noteId === opts.failNote) throw new Error('no access to that project');
    return {} as Awaited<ReturnType<NoteTaskService['createTaskFromNote']>>;
  });
  const meetingService = createMeetingService({ meetings, duplicator: { copy } });
  const meetingAccess = createMeetingAccess({ meetings });
  const app = await buildApp({
    authService,
    tokenService,
    meetingService,
    meetingAccess,
    meetingLinkedTaskCount: async () => 2,
    noteTaskService: { createTaskFromNote },
  });
  const src = await meetingService.createMeeting({ title: 'Site review', organizerId: 'u1', createdById: 'u1', startAt: new Date('2026-11-05T06:00:00Z') });
  return { app, copy, createTaskFromNote, srcId: src.id };
}

describe('Duplicate meeting routes (1.25.3)', () => {
  it('GET says how many tasks the meeting is linked to', async () => {
    const { app, srcId } = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('u1') });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ linkedTasks: 2 });
  });

  it('POST with no choice copies without the tasks (the default), as before for older apps', async () => {
    const { app, copy, srcId, createTaskFromNote } = await makeApp();
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('u1') });
    expect(res.statusCode).toBe(201);
    expect(copy).toHaveBeenCalledWith(srcId, expect.objectContaining({ title: 'Copy of Site review', status: 'DRAFT', organizerId: 'u1' }), 'u1', 'none', { draftMinutes: true });
    expect(res.json().data).toMatchObject({ title: 'Copy of Site review', canEdit: true });
    expect(res.json().data.taskNotes).toBeUndefined();
    expect(createTaskFromNote).not.toHaveBeenCalled();
  });

  it('POST { tasks: "link" } passes the choice on', async () => {
    const { app, copy, srcId } = await makeApp();
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('u1'), payload: { tasks: 'link' } });
    expect(copy.mock.calls[0]![3]).toBe('link');
  });

  it('POST { tasks: "new" } makes a task for each copied note that had one, on the copy, as the person duplicating', async () => {
    const { app, srcId, createTaskFromNote } = await makeApp();
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('u1'), payload: { tasks: 'new' } });
    expect(res.statusCode).toBe(201);
    const copyId = res.json().data.id;
    expect(createTaskFromNote).toHaveBeenCalledTimes(2);
    expect(createTaskFromNote).toHaveBeenCalledWith(copyId, 'n1', 'u1', { title: 'Order the rebar' }, expect.objectContaining({ canUseProject: expect.any(Function) }));
    expect(res.json().data).toMatchObject({ tasksMade: 2, tasksNotMade: 0 });
  });

  it('a task that can’t be made is counted — the copy stays', async () => {
    const { app, srcId } = await makeApp({ failNote: 'n2' });
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('u1'), payload: { tasks: 'new' } });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ tasksMade: 1, tasksNotMade: 1 });
  });

  // 1.34.1 (review 7 Dec 2026, rows 17 and 35): a project meeting — 'pm' runs the project, 'team' is on its team
  // (sees the meeting, can't edit it), 'inv' is invited but not on the project.
  async function makeProjectApp() {
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const meetings = memoryMeetings();
    const copy = vi.fn<MeetingDuplicator['copy']>(async (_src, data) => ({ meetingId: (await meetings.create(data)).id, taskNotes: [] }));
    const team = new Set(['pm', 'team']);
    const projectAccess = {
      canViewProject: async (u: string) => team.has(u),
      accessibleProjectIds: async (u: string) => (team.has(u) ? ['p1'] : []),
      canManageProject: async (u: string) => u === 'pm',
    };
    const lookup = {
      async accessCore(id: string) {
        const core = await meetings.accessCore(id);
        return core ? { ...core, attendeeUserIds: ['inv'], activeAttendeeUserIds: ['inv'] } : null;
      },
    };
    const meetingAccess = createMeetingAccess({ meetings: lookup, projectAccess });
    const meetingService = createMeetingService({ meetings, access: meetingAccess, duplicator: { copy } });
    const app = await buildApp({ authService, tokenService, meetingService, meetingAccess, meetingLinkedTaskCount: async () => 0 });
    const src = await meetingService.createMeeting({ title: 'Pour plan', projectId: 'p1', organizerId: 'pm', createdById: 'pm', startAt: new Date('2026-11-05T06:00:00Z') });
    return { app, copy, srcId: src.id };
  }

  it('row 17: the draft Final MOM comes along only for someone who may edit the meeting (as the minutes page shows it)', async () => {
    const { app, copy, srcId } = await makeProjectApp();
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('pm') })).statusCode).toBe(201);
    expect(copy.mock.calls[0]![4]).toEqual({ draftMinutes: true });
    // On the team: sees the meeting, can't edit it — the copy gets the minutes only if they are final.
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('team') })).statusCode).toBe(201);
    expect(copy.mock.calls[1]![4]).toEqual({ draftMinutes: false });
  });

  it('row 35: someone invited but not on the meeting’s project can’t copy it under that project (403)', async () => {
    const { app, copy, srcId } = await makeProjectApp();
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('inv') });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toMatch(/project/);
    expect(copy).not.toHaveBeenCalled();
  });

  it('refuses a choice it doesn’t know (400)', async () => {
    const { app, srcId, copy } = await makeApp();
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${srcId}/duplicate`, headers: await as('u1'), payload: { tasks: 'all' } });
    expect(res.statusCode).toBe(400);
    expect(copy).not.toHaveBeenCalled();
  });
});
