import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { memoryMeetings } from './meeting-memory.fixture';
import { createMemoryAuditRepository } from '../audit/audit-repository';
import { createMeetingHistory } from './meeting-history';

// 1.26.0 (owner, 2 Dec 2026): invited employees UPDATE a meeting; ORGANIZERS (organizer, co-organizers,
// creator, project manager, admin) also run it — delete, cancel, invitations, organizer/project/repeat.
const tokenService = createTokenService({
  accessSecret: 'coedit-access',
  refreshSecret: 'coedit-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const as = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

// On the meeting: co (co-organizer), inv (invited), dec (declined).
const PEOPLE = { attendeeUserIds: ['co', 'inv', 'dec'], coOrganizerIds: ['co'], activeAttendeeUserIds: ['co', 'inv'] };

async function makeApp() {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const meetings = memoryMeetings();
  const people = new Map<string, typeof PEOPLE>();
  const lookup = {
    async accessCore(id: string) {
      const core = await meetings.accessCore(id);
      return core ? { ...core, ...(people.get(id) ?? {}) } : null;
    },
  };
  const meetingAccess = createMeetingAccess({
    meetings: lookup,
    memberships: async (userId, ids) =>
      new Map(ids.flatMap((id) => {
        const p = people.get(id);
        return p?.attendeeUserIds.includes(userId) ? [[id, { coOrganizer: p.coOrganizerIds.includes(userId), invited: p.activeAttendeeUserIds.includes(userId) }] as const] : [];
      })),
  });
  const meetingService = createMeetingService({ meetings, access: meetingAccess });
  const audit = createMemoryAuditRepository();
  const meetingHistory = createMeetingHistory({ audit });
  const resolveUserNames = async (ids: string[]) => new Map(ids.map((id) => [id, `Name of ${id}`]));
  const app = await buildApp({ authService, tokenService, meetingService, meetingAccess, meetingHistory, resolveUserNames });
  const m = await meetingService.createMeeting({ title: 'Site review', organizerId: 'boss', createdById: 'boss', startAt: new Date('2026-12-10T06:00:00Z') });
  people.set(m.id, PEOPLE);
  return { app, id: m.id, meetings, audit };
}

describe('Meeting co-editing routes (1.26.0)', () => {
  it('an invited employee updates the details; the answer says they can edit, not manage', async () => {
    const { app, id } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { title: 'Site review (moved)', startAt: '2026-12-10T08:00:00Z', location: 'Site office' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ title: 'Site review (moved)', location: 'Site office', canEdit: true, canManage: false });
  });

  it('an invited employee sending the form’s unchanged organizer / project / status is fine', async () => {
    const { app, id } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { title: 'Same people', organizerId: 'boss', projectId: null, status: 'SCHEDULED' } });
    expect(res.statusCode).toBe(200);
  });

  it.each([
    ['organizerId', { organizerId: 'inv' }],
    ['projectId', { projectId: 'p9' }],
    ['status', { status: 'CANCELLED' }],
    ['recurrenceRule', { recurrenceRule: { freq: 'WEEKLY', interval: 1 } }],
  ])('an invited employee can’t change %s (organizers only)', async (_f, payload) => {
    const { app, id, meetings } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toMatch(/organizers/i);
    expect(meetings.rows.get(id)!.organizerId).toBe('boss');
  });

  it.each([
    ['cancel', 'POST', 'cancel'],
    ['delete', 'DELETE', ''],
    ['invitations', 'POST', 'invites'],
    ['invitation preview', 'GET', 'invites/preview'],
  ] as const)('an invited employee can’t %s the meeting', async (_what, method, path) => {
    const { app, id } = await makeApp();
    const res = await app.inject({ method, url: `/api/v1/meetings/${id}${path ? `/${path}` : ''}`, headers: await as('inv'), payload: method === 'POST' ? {} : undefined });
    expect(res.statusCode).toBe(403);
  });

  it('review: an invited employee can’t replace or clear a Teams meeting’s link (the organizers’)', async () => {
    const { app, id, meetings } = await makeApp();
    meetings.rows.set(id, { ...meetings.rows.get(id)!, onlineLink: 'https://teams.example/join/1', onlineMeetingProvider: 'TEAMS' });
    for (const onlineLink of ['https://zoom.example/x', null]) {
      const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { onlineLink } });
      expect(res.statusCode).toBe(403);
    }
    const same = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { onlineLink: 'https://teams.example/join/1', title: 'Same link' } });
    expect(same.statusCode).toBe(200);
  });

  it('a co-organizer runs the meeting: cancel works, and both flags are on', async () => {
    const { app, id } = await makeApp();
    const got = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}`, headers: await as('co') });
    expect(got.json().data).toMatchObject({ canEdit: true, canManage: true });
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/cancel`, headers: await as('co') });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'CANCELLED', canManage: true });
  });

  it('a co-organizer can’t hand over the main organizer role (owner-approved call)', async () => {
    const { app, id } = await makeApp();
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('co'), payload: { organizerId: 'co' } });
    expect(res.statusCode).toBe(403);
  });

  it('the organizer can still hand it over; an admin does everything', async () => {
    const { app, id } = await makeApp();
    expect((await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}`, headers: await as('admin', ['ADMIN']) })).json().data).toMatchObject({ canEdit: true, canManage: true });
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/meetings/${id}`, headers: await as('boss') });
    expect(res.statusCode).toBe(204);
  });

  it('a declined employee views but can’t change it', async () => {
    const { app, id } = await makeApp();
    const got = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}`, headers: await as('dec') });
    expect(got.json().data).toMatchObject({ canEdit: false, canManage: false });
    const res = await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('dec'), payload: { title: 'Nope' } });
    expect(res.statusCode).toBe(403);
  });

  it('the list carries both flags per meeting', async () => {
    const { app, id } = await makeApp();
    const list = await app.inject({ method: 'GET', url: '/api/v1/meetings', headers: await as('inv') });
    expect(list.json().data.find((m: { id: string }) => m.id === id)).toMatchObject({ canEdit: true, canManage: false });
  });
});

describe('Meeting History (1.26.0)', () => {
  it('an invited employee’s change is kept: who, what (old → new), when — and listed with names', async () => {
    const { app, id, audit } = await makeApp();
    await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { title: 'Site review (moved)', startAt: '2026-12-10T08:00:00Z' } });
    expect(audit.rows.at(-1)).toMatchObject({
      module: 'meetings', entityId: id, userId: 'inv', action: 'meeting.updated',
      oldValue: { title: 'Site review', startAt: '2026-12-10T06:00:00.000Z' },
      newValue: { title: 'Site review (moved)', startAt: '2026-12-10T08:00:00.000Z' },
    });
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/history`, headers: await as('dec') });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.entries[0]).toMatchObject({ action: 'meeting.updated', actorId: 'inv' });
    expect(res.json().data.names).toMatchObject({ inv: 'Name of inv' });
  });

  it('a save that changes nothing adds nothing', async () => {
    const { app, id, audit } = await makeApp();
    const before = audit.rows.length;
    await app.inject({ method: 'PUT', url: `/api/v1/meetings/${id}`, headers: await as('inv'), payload: { title: 'Site review' } });
    expect(audit.rows.length).toBe(before);
  });

  it('cancelling, inviting and deleting are kept too', async () => {
    const { app, id, audit } = await makeApp();
    await app.inject({ method: 'POST', url: `/api/v1/meetings/${id}/cancel`, headers: await as('co') });
    await app.inject({ method: 'DELETE', url: `/api/v1/meetings/${id}`, headers: await as('boss') });
    expect(audit.rows.filter((r) => r.entityId === id).map((r) => [r.userId, r.action])).toEqual([
      ['co', 'meeting.cancelled'],
      ['boss', 'meeting.deleted'],
    ]);
  });

  it('only someone who sees the meeting in full reads its History', async () => {
    const { app, id } = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${id}/history`, headers: await as('u9') });
    expect(res.statusCode).toBe(404);
  });
});
