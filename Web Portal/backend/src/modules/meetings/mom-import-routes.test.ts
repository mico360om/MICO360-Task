import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../../app';
import { createMeetingService } from './meeting-service';
import { createMeetingAccess } from './meeting-access';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { memoryMeetings } from './meeting-memory.fixture';
import { createMemoryAuditRepository } from '../audit/audit-repository';
import { createMeetingHistory } from './meeting-history';
import type { MomImportStore } from './prisma-mom-import';
import type { MeetingContents, TargetState } from './mom-import';
import type { MeetingInvitees } from './meeting-invitees';
import { CompanyNotAvailableError } from '../companies/company-pick';

// Import from previous MOM (owner, 3 Dec 2026): anyone who may edit the meeting imports into it; people only
// those who manage it (as inviting); the meeting imported from must be one they open in full; History keeps it.
const tokenService = createTokenService({
  accessSecret: 'momimp-access',
  refreshSecret: 'momimp-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const as = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

function contentsOf(id: string, title: string): MeetingContents {
  return {
    meeting: { id, title, startAt: new Date('2026-12-01T06:00:00Z'), projectId: null },
    attendees: [{ id: 'at1', userId: 'sara', externalName: null, externalEmail: null, role: 'REQUIRED', department: null }],
    agenda: [{ id: 'ag1', title: 'Concrete pour', ownerId: null, expectedMinutes: null, position: 0 }],
    actionItems: [{ id: 'ai1', description: 'Order rebar', assigneeId: 'sara', dueDate: null, priority: 'NORMAL', status: 'OPEN', progress: 0, completedAt: null, taskId: null, agendaItemId: null, copiedFromId: null }],
    finalMinutes: null,
    notes: [{ type: 'DECISION', text: 'Use Northwind', agendaTitle: null }],
  };
}

/** The source with a Final MOM (draft or final) whose decision differs from the notes'. */
function withMinutes(c: MeetingContents, status?: 'DRAFT' | 'APPROVED'): MeetingContents {
  if (!status) return c;
  return { ...c, finalMinutes: { summary: '', discussion: [], decisions: ['Draft: switch to Fabrikam'], risks: [], nextSteps: [] }, finalMinutesStatus: status };
}

async function makeApp(opts: { invitable?: string[]; status?: string; minutes?: 'DRAFT' | 'APPROVED'; companies?: Record<string, string[]> } = {}) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const meetings = memoryMeetings();
  // boss organizes both; inv is invited to the target (edits, doesn't manage); src2 is someone else's.
  const people = new Map<string, { attendeeUserIds: string[]; activeAttendeeUserIds: string[] }>();
  const lookup = {
    async accessCore(id: string) {
      const core = await meetings.accessCore(id);
      return core ? { ...core, ...(people.get(id) ?? {}) } : null;
    },
  };
  const meetingAccess = createMeetingAccess({ meetings: lookup });
  const meetingService = createMeetingService({ meetings, access: meetingAccess });
  const audit = createMemoryAuditRepository();
  const meetingHistory = createMeetingHistory({ audit });
  const target = await meetingService.createMeeting({ title: 'Site review 2', organizerId: 'boss', createdById: 'boss', startAt: new Date('2026-12-08T06:00:00Z'), status: (opts.status ?? 'SCHEDULED') as 'SCHEDULED' });
  const src = await meetingService.createMeeting({ title: 'Site review 1', organizerId: 'boss', createdById: 'boss', startAt: new Date('2026-12-01T06:00:00Z') });
  const other = await meetingService.createMeeting({ title: 'Private call', organizerId: 'stranger', createdById: 'stranger', startAt: new Date('2026-12-02T06:00:00Z') });
  people.set(target.id, { attendeeUserIds: ['inv', 'dec'], activeAttendeeUserIds: ['inv', 'dec'] });
  people.set(src.id, { attendeeUserIds: ['inv', 'dec'], activeAttendeeUserIds: ['inv'] });

  const state: TargetState = { meeting: { id: target.id, title: 'Site review 2', status: opts.status ?? 'SCHEDULED', projectId: null, organizerId: 'boss' }, attendees: [], agenda: [], actionItems: [], finalMinutes: null };
  const store: MomImportStore = {
    sources: vi.fn(async () => [
      { id: src.id, title: 'Site review 1', startAt: '2026-12-01T06:00:00.000Z', status: 'COMPLETED', projectId: null, projectName: null, related: 'series' as const },
      { id: other.id, title: 'Private call', startAt: '2026-12-02T06:00:00.000Z', status: 'COMPLETED', projectId: null, projectName: null, related: null },
    ]),
    contents: vi.fn(async (id: string) => (id === src.id ? withMinutes(contentsOf(src.id, 'Site review 1'), opts.minutes) : id === other.id ? contentsOf(other.id, 'Private call') : null)),
    targetState: vi.fn(async (id: string) => (id === target.id ? state : null)),
    apply: vi.fn(async (_id, plan) => ({ attendees: plan.attendees.length, agendaItems: plan.agenda.length, actionItems: plan.actionItems.length, discussion: plan.discussion.length, decisions: plan.decisions.length, skipped: plan.skipped })),
  };
  const invitees: MeetingInvitees | undefined = opts.invitable
    ? { candidates: async () => opts.invitable!.map((id) => ({ id, firstName: id, lastName: '', username: id, avatarUrl: null }) as never), assertInvitable: async () => {} }
    : undefined;
  const onMeetingImported = vi.fn();
  // Final test (19 Dec 2026): the company picked in the top bar (X-Company-Id).
  const companyAccess = opts.companies
    ? ({
        async checkPick(v: { id: string }, pick: string | null) {
          if (pick && !(opts.companies![v.id] ?? []).includes(pick)) throw new CompanyNotAvailableError();
          return pick;
        },
      } as unknown as NonNullable<Parameters<typeof buildApp>[0]['companyAccess']>)
    : undefined;
  const app = await buildApp({ authService, tokenService, meetingService, meetingAccess, meetingHistory, momImportStore: store, onMeetingImported, ...(invitees ? { meetingInvitees: invitees } : {}), ...(companyAccess ? { companyAccess } : {}) });
  return { app, store, audit, onMeetingImported, target: target.id, src: src.id, other: other.id };
}

describe('Import from previous MOM routes', () => {
  it('lists the meetings to import from — only those the person opens in full', async () => {
    const { app, target, src } = await makeApp();
    const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources?q=site`, headers: await as('inv') });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((r: { id: string }) => r.id)).toEqual([src]);
  });

  it('a company the person is not in, picked in the top bar, is refused first (403, like every list) — also for a meeting they can’t edit', async () => {
    const { app, target, store } = await makeApp({ companies: { inv: ['A'], nobody: ['A'] } });
    for (const who of ['inv', 'nobody']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources`, headers: { ...(await as(who)), 'x-company-id': 'B' } });
      expect(res.statusCode, who).toBe(403);
      expect(res.json().error.code, who).toBe('COMPANY_NOT_AVAILABLE');
    }
    expect(store.sources).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources`, headers: { ...(await as('inv')), 'x-company-id': 'A' } })).statusCode).toBe(200);
  });

  it('someone who can’t open the meeting gets 404', async () => {
    const { app, target } = await makeApp();
    expect((await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources`, headers: await as('nobody') })).statusCode).toBe(404);
  });

  it('the preview: an organizer gets the People part, an invited employee doesn’t', async () => {
    const { app, target, src } = await makeApp();
    const boss = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${src}`, headers: await as('boss') });
    expect(boss.statusCode).toBe(200);
    expect(boss.json().data).toMatchObject({ canImportPeople: true, attendees: [{ id: 'at1', already: false, invitable: true }], decisions: [{ index: 0, text: 'Use Northwind' }] });
    const inv = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${src}`, headers: await as('inv') });
    expect(inv.json().data).toMatchObject({ canImportPeople: false, attendees: [] });
  });

  it('a meeting they can’t open can’t be previewed or imported from (404); the meeting itself is refused (400)', async () => {
    const { app, target, other, store } = await makeApp();
    expect((await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${other}`, headers: await as('inv') })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('inv'), payload: { sourceId: other, agendaItemIds: ['ag1'] } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('boss'), payload: { sourceId: target, agendaItemIds: ['ag1'] } })).statusCode).toBe(400);
    expect(store.apply).not.toHaveBeenCalled();
  });

  it('imports the chosen parts, keeps it in History and tells the meeting’s pages', async () => {
    const { app, target, src, audit, onMeetingImported, store } = await makeApp();
    const res = await app.inject({
      method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('inv'),
      payload: { sourceId: src, agendaItemIds: ['ag1'], actionItems: [{ id: 'ai1', assigneeId: 'bilal', dueDate: '2026-12-12' }], decisions: [0] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ attendees: 0, agendaItems: 1, actionItems: 1, discussion: 0, decisions: 1, skipped: 0 });
    const plan = vi.mocked(store.apply).mock.calls[0]![1];
    expect(plan.actionItems[0]).toMatchObject({ id: 'ai1', assigneeId: 'bilal' });
    expect(plan.actionItems[0]!.dueDate?.toISOString()).toBe('2026-12-12T00:00:00.000Z');
    const entries = await audit.list({ module: 'meetings', entityId: target, limit: 10 });
    expect(entries.map((e) => [e.action, e.userId])).toContainEqual(['meeting.imported', 'inv']);
    expect(entries.find((e) => e.action === 'meeting.imported')!.newValue).toMatchObject({ fromId: src, fromTitle: 'Site review 1', fromStartAt: '2026-12-01T06:00:00.000Z', agendaItems: 1, actionItems: 1, decisions: 1 });
    expect(onMeetingImported).toHaveBeenCalledWith(target, expect.objectContaining({ actionItems: 1 }));
  });

  // 1.34.1 (review 7 Dec 2026, row 17): 'dec' declined the source (sees it in full, can't edit it) and edits the target.
  it('row 17: a draft Final MOM is offered only to someone who may edit the source; otherwise its notes are', async () => {
    const { app, target, src, store } = await makeApp({ minutes: 'DRAFT' });
    const dec = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${src}`, headers: await as('dec') });
    expect(dec.statusCode).toBe(200);
    expect(dec.json().data.decisions).toEqual([{ index: 0, text: 'Use Northwind', already: false }]);
    const inv = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${src}`, headers: await as('inv') });
    expect(inv.json().data.decisions).toEqual([{ index: 0, text: 'Draft: switch to Fabrikam', already: false }]);
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('dec'), payload: { sourceId: src, decisions: [0] } });
    expect(res.statusCode).toBe(200);
    expect(vi.mocked(store.apply).mock.calls[0]![1].decisions).toEqual(['Use Northwind']);
  });

  it('row 17: final minutes are offered to anyone who sees the source in full', async () => {
    const { app, target, src } = await makeApp({ minutes: 'APPROVED' });
    const dec = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${src}`, headers: await as('dec') });
    expect(dec.json().data.decisions).toEqual([{ index: 0, text: 'Draft: switch to Fabrikam', already: false }]);
  });

  it('people: refused for an invited employee (403), taken from an organizer', async () => {
    const { app, target, src } = await makeApp();
    const inv = await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('inv'), payload: { sourceId: src, attendeeIds: ['at1'] } });
    expect(inv.statusCode).toBe(403);
    const boss = await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('boss'), payload: { sourceId: src, attendeeIds: ['at1'] } });
    expect(boss.statusCode).toBe(200);
    expect(boss.json().data.attendees).toBe(1);
  });

  it('companies: someone who can’t be invited here is marked in the preview and refused on import', async () => {
    const { app, target, src } = await makeApp({ invitable: ['bilal'] });
    const pv = await app.inject({ method: 'GET', url: `/api/v1/meetings/${target}/import-sources/${src}`, headers: await as('boss') });
    expect(pv.json().data.attendees[0]).toMatchObject({ id: 'at1', invitable: false });
    const res = await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('boss'), payload: { sourceId: src, attendeeIds: ['at1'] } });
    expect(res.statusCode).toBe(400);
  });

  it('nothing chosen, an unknown item, or a cancelled meeting is refused (400) and nothing is written', async () => {
    const { app, target, src, store, audit } = await makeApp();
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('boss'), payload: { sourceId: src } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/meetings/${target}/import`, headers: await as('boss'), payload: { sourceId: src, agendaItemIds: ['zz'] } })).statusCode).toBe(400);
    expect(store.apply).not.toHaveBeenCalled();
    expect((await audit.list({ module: 'meetings', entityId: target, limit: 10 })).some((e) => e.action === 'meeting.imported')).toBe(false);
    const cancelled = await makeApp({ status: 'CANCELLED' });
    const res = await cancelled.app.inject({ method: 'POST', url: `/api/v1/meetings/${cancelled.target}/import`, headers: await as('boss'), payload: { sourceId: cancelled.src, agendaItemIds: ['ag1'] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('MEETING_CANCELLED');
  });
});
