import { describe, it, expect } from 'vitest';
import { createMeetingAccess } from './meeting-access';
import type { MeetingAccessCore } from './meeting-repository';

// m1: standalone (organizer u1, attendee u2). m2: project p2 meeting (organizer u3).
const cores: Record<string, MeetingAccessCore> = {
  m1: { organizerId: 'u1', createdById: 'u1', projectId: null, attendeeUserIds: ['u2'] },
  m2: { organizerId: 'u3', createdById: 'u3', projectId: 'p2', attendeeUserIds: [] },
};
const meetings = { async accessCore(id: string) { return cores[id] ?? null; } };
const projectAccess = {
  async canViewProject(userId: string, roles: string[], projectId: string) { return roles.includes('ADMIN') || (projectId === 'p2' && userId === 'member2'); },
  async accessibleProjectIds(userId: string, roles: string[]) { return roles.includes('ADMIN') ? null : userId === 'member2' ? ['p2'] : []; },
};
const access = createMeetingAccess({ meetings, projectAccess });

describe('meeting access', () => {
  it('lets the organizer, creator and attendees view a standalone meeting; denies outsiders', async () => {
    expect(await access.canViewMeeting('u1', [], 'm1')).toBe(true); // organizer
    expect(await access.canViewMeeting('u2', [], 'm1')).toBe(true); // attendee
    expect(await access.canViewMeeting('u9', [], 'm1')).toBe(false); // outsider
  });

  it('lets a project member view a project meeting; denies a non-member', async () => {
    expect(await access.canViewMeeting('member2', [], 'm2')).toBe(true);
    expect(await access.canViewMeeting('u9', [], 'm2')).toBe(false);
  });

  it('lets an admin view anything and returns null accessible-project scope', async () => {
    expect(await access.canViewMeeting('admin', ['ADMIN'], 'm2')).toBe(true);
    expect(await access.accessibleProjectIds('admin', ['ADMIN'])).toBeNull();
  });

  it('returns false for an unknown meeting', async () => {
    expect(await access.canViewMeeting('u1', [], 'ghost')).toBe(false);
  });

  it('lets only the organizer, creator, project manager or an admin edit (SEC-06)', async () => {
    const managed = createMeetingAccess({
      meetings,
      projectAccess: { ...projectAccess, async canManageProject(userId: string, _roles: string[], projectId: string) { return projectId === 'p2' && userId === 'pm2'; } },
    });
    expect(await managed.canEditMeeting('u1', [], 'm1')).toBe(true); // organizer
    expect(await managed.canEditMeeting('u2', [], 'm1')).toBe(false); // attendee: view only
    expect(await managed.canEditMeeting('member2', [], 'm2')).toBe(false); // project member: view only
    expect(await managed.canEditMeeting('pm2', [], 'm2')).toBe(true); // project manager
    expect(await managed.canEditMeeting('admin', ['ADMIN'], 'm2')).toBe(true);
    expect(await managed.canEditMeeting('admin', ['ADMIN'], 'ghost')).toBe(false);
    // Without a manager lookup, project membership never grants edit rights.
    expect(await access.canEditMeeting('pm2', [], 'm2')).toBe(false);
  });
});

describe('meeting access: the invitation exception (companies)', () => {
  // m3: a project meeting of p2, organizer member2, with guest u5 invited from another company.
  const withInvitee = { ...cores, m3: { organizerId: 'member2', createdById: 'member2', projectId: 'p2', attendeeUserIds: ['u5', 'member2'] } };
  const lookup = { async accessCore(id: string) { return withInvitee[id as keyof typeof withInvitee] ?? null; } };
  // u5 shares no company with p2; everyone else does.
  const meetingView = async (viewer: { id: string }, m: { projectId: string | null }) => (m.projectId && viewer.id === 'u5' ? ('invitee' as const) : ('full' as const));
  const companies = createMeetingAccess({ meetings: lookup, projectAccess, meetingView });

  it('an invitee from outside the project’s companies sees the meeting in the invitee view only', async () => {
    expect(await companies.viewOf('u5', [], 'm3')).toBe('invitee');
    expect(await companies.canViewMeeting('u5', [], 'm3')).toBe(false); // not the full view
    expect(await companies.viewOf('member2', [], 'm3')).toBe('full');
    expect(await companies.viewOf('admin', ['ADMIN'], 'm3')).toBe('full');
    expect(await companies.viewOf('u9', [], 'm3')).toBeNull();
    expect(await companies.viewOf('u1', [], 'ghost')).toBeNull();
  });

  it('a project member who isn’t invited still has the full view; a standalone meeting’s people too', async () => {
    expect(await companies.viewOf('member2', [], 'm2')).toBe('full');
    expect(await companies.viewOf('u2', [], 'm1')).toBe('full');
  });

  it('without the companies rule an invitee keeps today’s full view', async () => {
    expect(await access.viewOf('u2', [], 'm1')).toBe('full');
    expect(await access.viewOf('u9', [], 'm1')).toBeNull();
  });

  // The minutes email (1.22): someone added to it is asked about as if they were on the meeting.
  it('recipientViewOf: how someone would see the meeting if they were one of its people', async () => {
    const asked: Array<{ id: string; attendees: readonly string[] }> = [];
    const rule = createMeetingAccess({
      meetings: lookup,
      projectAccess,
      meetingView: async (viewer, m) => {
        asked.push({ id: viewer.id, attendees: m.attendeeUserIds });
        return viewer.id === 'u5' || viewer.id === 'u7' ? 'invitee' : viewer.id === 'gone' ? null : 'full';
      },
    });
    expect(await rule.recipientViewOf('u9', [], 'm3')).toBe('full'); // not on it, not on the project: the company rule decides
    expect(await rule.recipientViewOf('u7', [], 'm3')).toBe('invitee');
    expect(await rule.recipientViewOf('gone', [], 'm3')).toBeNull();
    expect(await rule.recipientViewOf('u5', [], 'm3')).toBe('invitee');
    expect(await rule.recipientViewOf('admin', ['ADMIN'], 'm3')).toBe('full');
    expect(await rule.recipientViewOf('u9', [], 'ghost')).toBeNull();
    expect(asked.find((a) => a.id === 'u9')!.attendees).toEqual(['u5', 'member2', 'u9']);
    expect(asked.find((a) => a.id === 'u5')!.attendees).toEqual(['u5', 'member2']);
    // Without the companies rule, everyone is sent the meeting's own minutes.
    expect(await access.recipientViewOf('u9', [], 'm1')).toBe('full');
  });

  // Owner, 3 Nov 2026: "archived means no access" — someone whose companies are all archived sees
  // nothing of a meeting they were invited to (the companies rule says no view: null).
  it('one of the meeting’s people the companies rule refuses (all their companies archived) gets no view', async () => {
    const noAccess = createMeetingAccess({ meetings: lookup, projectAccess, meetingView: async (viewer) => (viewer.id === 'u5' ? null : 'full') });
    expect(await noAccess.viewOf('u5', [], 'm3')).toBeNull();
    expect(await noAccess.canViewMeeting('u5', [], 'm3')).toBe(false);
    expect(await noAccess.viewOf('member2', [], 'm3')).toBe('full');
  });
});

// 1.26.0 (owner, 2 Dec 2026): two levels. ORGANIZERS (organizer, co-organizers, creator, project manager,
// admin) manage the meeting; INVITED employees (an attendee who hasn't declined, seeing it in full) edit it.
describe('meeting access: co-organizers and invited employees (1.26.0)', () => {
  // m5: project p2 meeting, organizer u1; co-organizer co; invited inv (answered or not); declined dec
  // (in attendeeUserIds, not in the active list); guest u5 from another company is invited too.
  const core: MeetingAccessCore = {
    organizerId: 'u1', createdById: 'u1', projectId: 'p2',
    attendeeUserIds: ['co', 'inv', 'dec', 'u5'], coOrganizerIds: ['co'], activeAttendeeUserIds: ['co', 'inv', 'u5'],
  };
  const lookup = { async accessCore(id: string) { return id === 'm5' ? core : null; } };
  const pa = { ...projectAccess, async canManageProject(userId: string, _r: string[], projectId: string) { return projectId === 'p2' && userId === 'pm2'; } };
  const meetingView = async (viewer: { id: string }) => (viewer.id === 'u5' ? ('invitee' as const) : ('full' as const));
  const a = createMeetingAccess({ meetings: lookup, projectAccess: pa, meetingView });

  it.each([
    ['organizer', 'u1', [], true, true],
    ['co-organizer', 'co', [], true, true],
    ['project manager', 'pm2', [], true, true],
    ['admin', 'admin', ['ADMIN'], true, true],
    ['invited employee', 'inv', [], false, true],
    ['declined employee', 'dec', [], false, false],
    ['invited from another company (invitee view)', 'u5', [], false, false],
    ['project member, not invited', 'member2', [], false, false],
    ['outsider', 'u9', [], false, false],
  ] as const)('%s: manage %s, edit %s', async (_who, user, roles, manage, edit) => {
    expect(await a.canManageMeeting(user, [...roles], 'm5')).toBe(manage);
    expect(await a.canEditMeeting(user, [...roles], 'm5')).toBe(edit);
  });

  it('a co-organizer who declined keeps the organizer rights (owner-approved call)', async () => {
    const declinedCo = createMeetingAccess({ meetings: { async accessCore() { return { ...core, activeAttendeeUserIds: ['inv'] }; } }, projectAccess: pa });
    expect(await declinedCo.canManageMeeting('co', [], 'm5')).toBe(true);
    expect(await declinedCo.canEditMeeting('co', [], 'm5')).toBe(true);
  });

  it('unknown meeting: neither', async () => {
    expect(await a.canManageMeeting('u1', [], 'ghost')).toBe(false);
    expect(await a.canEditMeeting('admin', ['ADMIN'], 'ghost')).toBe(false);
  });

  it('editFlags: both answers for a list in a few lookups (memberships + views batched, one project check per project)', async () => {
    const pmCalls: string[] = [];
    const membershipCalls: string[][] = [];
    const viewCalls: string[][] = [];
    const listAccess = createMeetingAccess({
      meetings: lookup,
      projectAccess: { ...pa, async canManageProject(u: string, r: string[], p: string) { pmCalls.push(p); return pa.canManageProject(u, r, p); } },
      memberships: async (_u, ids) => {
        membershipCalls.push([...ids]);
        return new Map([
          ['a', { coOrganizer: true, invited: true }],
          ['b', { coOrganizer: false, invited: true }],
          ['c', { coOrganizer: false, invited: false }],
          ['d', { coOrganizer: false, invited: true }],
        ]);
      },
      meetingViews: async (_v, metas) => {
        viewCalls.push(metas.map((m) => m.id));
        return new Map(metas.map((m) => [m.id, m.id === 'd' ? ('invitee' as const) : ('full' as const)]));
      },
    });
    const rec = (id: string, projectId: string | null) => ({ id, organizerId: 'boss', createdById: 'boss', projectId });
    const flags = await listAccess.editFlags('inv', [], [rec('a', 'p2'), rec('b', 'p2'), rec('c', 'p2'), rec('d', 'p3'), rec('e', null)]);
    expect(Object.fromEntries(flags)).toEqual({
      a: { canManage: true, canEdit: true },
      b: { canManage: false, canEdit: true },
      c: { canManage: false, canEdit: false },
      d: { canManage: false, canEdit: false }, // invited from another company
      e: { canManage: false, canEdit: false },
    });
    expect(membershipCalls).toEqual([['a', 'b', 'c', 'd', 'e']]);
    expect(viewCalls).toEqual([['b', 'd']]); // only those the invitation alone would let edit
    expect(pmCalls.sort()).toEqual(['p2', 'p3']);
  });

  it('editFlags: an admin manages everything without lookups', async () => {
    const flags = await a.editFlags('admin', ['ADMIN'], [{ id: 'x', organizerId: 'o', createdById: 'o', projectId: null }]);
    expect(flags.get('x')).toEqual({ canManage: true, canEdit: true });
  });
});

describe('viewsOf: many meetings at once (speed, Dec 2026 — the Dashboard priorities asked one by one)', () => {
  const many: Record<string, MeetingAccessCore> = {
    a: { organizerId: 'me', createdById: 'me', projectId: 'p1', attendeeUserIds: [] },
    b: { organizerId: 'x', createdById: 'x', projectId: 'p1', attendeeUserIds: ['me'] },
    c: { organizerId: 'x', createdById: 'x', projectId: 'p2', attendeeUserIds: [] },
    d: { organizerId: 'x', createdById: 'x', projectId: 'p3', attendeeUserIds: [] },
    e: { organizerId: 'x', createdById: 'x', projectId: null, attendeeUserIds: [] },
    f: { organizerId: 'x', createdById: 'x', projectId: 'p2', attendeeUserIds: [] },
  };
  const ids = [...Object.keys(many), 'ghost'];
  let coreReads = 0;
  let projectAsks = 0;
  const deps = {
    meetings: {
      async accessCore(id: string) {
        coreReads++;
        return many[id] ?? null;
      },
      async accessCores(list: readonly string[]) {
        coreReads++;
        return new Map(list.filter((id) => many[id]).map((id) => [id, many[id]!] as const));
      },
    },
    projectAccess: {
      async canViewProject(_u: string, _r: string[], projectId: string) {
        projectAsks++;
        return projectId === 'p2';
      },
      async accessibleProjectIds() {
        return [];
      },
    },
    meetingView: async (_v: { id: string }, m: MeetingAccessCore) => (m.projectId === 'p1' && m.organizerId !== 'me' ? ('invitee' as const) : ('full' as const)),
    meetingViews: async (_v: { id: string }, metas: Array<{ id: string; projectId: string | null; organizerId: string }>) =>
      new Map(metas.map((m) => [m.id, m.projectId === 'p1' && m.organizerId !== 'me' ? ('invitee' as const) : ('full' as const)])),
  };

  it('gives every meeting the same answer as viewOf, with one read of the meetings and one ask per project', async () => {
    const access = createMeetingAccess(deps);
    const one = new Map<string, unknown>();
    for (const id of ids) one.set(id, await access.viewOf('me', [], id));
    coreReads = 0;
    projectAsks = 0;
    const all = await access.viewsOf('me', [], ids);
    expect(new Map(ids.map((id) => [id, all.get(id) ?? null]))).toEqual(one);
    expect(coreReads).toBe(1);
    expect(projectAsks).toBe(2); // p2 and p3 once each
  });

  it('an administrator sees them all, nothing read', async () => {
    const access = createMeetingAccess(deps);
    coreReads = 0;
    const all = await access.viewsOf('boss', ['ADMIN'], ['a', 'ghost']);
    expect(all.get('a')).toBe('full');
    expect(coreReads).toBe(0);
  });
});
