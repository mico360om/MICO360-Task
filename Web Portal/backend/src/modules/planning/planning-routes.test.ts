import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../../app';
import { createProjectService } from '../projects/project-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createSettingsService } from '../settings/settings-service';
import type { ProjectRecord, ProjectRepository } from '../projects/project-repository';
import type { SettingsRepository } from '../settings/settings-repository';
import type { TimelineRows, TimelineSource, TimelineTasksRows, TimelineTasksWindow, TimelineWindow } from './timeline';
import { fakeWorkloadStore, type FakeCompany } from './workload-store.fixture';

// Saturday 24 October 2026, 12:00 in Muscat.
const NOW = new Date('2026-10-24T08:00:00Z');

function record(id: string, extra: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id,
    code: id.toUpperCase(),
    number: null,
    name: `Project ${id}`,
    description: null,
    clientName: null,
    managerId: null,
    ownerId: null,
    status: 'ACTIVE',
    priority: 'NORMAL',
    color: '#8B1E1E',
    icon: null,
    imageUrl: null,
    startDate: null,
    targetDate: null,
    notes: null,
    carryForward: true,
    defaultDueToday: false,
    createdById: 'admin',
    createdAt: new Date('2026-09-01T08:00:00Z'),
    updatedAt: new Date('2026-09-01T08:00:00Z'),
    ...extra,
  };
}

let projects: ProjectRecord[] = [];
const repo: ProjectRepository = {
  async create() { throw new Error('not used'); },
  async findById(id) { return projects.find((p) => p.id === id) ?? null; },
  async findByCode(code) { return projects.find((p) => p.code === code) ?? null; },
  async list() { return projects; },
  async listForUser(userId) { return projects.filter((p) => p.ownerId === userId || p.managerId === userId || p.createdById === userId); },
  async isAccessibleTo(projectId, userId) { return (await repo.listForUser(userId)).some((p) => p.id === projectId); },
  async update() { throw new Error('not used'); },
  async softDelete() {},
};

let timelineCalls: ({ projectIds: string[]; ownerIds: string[] } & TimelineWindow)[] = [];
let timelineRows: TimelineRows = { totals: [], openByDue: [], taskDates: [], milestones: [], nextMilestones: [], soonMilestones: [], milestoneCounts: [], meetings: [], meetingsThisWeek: [], owners: [] };
const NO_TASKS: TimelineTasksRows = { overdue: [], openInRange: [], doneInRange: [], inRangeDays: [], overdueDays: [], open: 0, undated: 0 };
let taskCalls: ({ projectId: string } & TimelineTasksWindow)[] = [];
let taskRows: TimelineTasksRows = NO_TASKS;
const timelineSource: TimelineSource = {
  async load(projectIds, ownerIds, window) {
    timelineCalls.push({ projectIds, ownerIds, ...window });
    return timelineRows;
  },
  async projectTasks(projectId, window) {
    taskCalls.push({ projectId, ...window });
    return taskRows;
  },
};

const EMPTY: FakeCompany = { users: [], projects: [], members: [], tasks: [] };
let company: FakeCompany = EMPTY;
let workloadStore = fakeWorkloadStore(company);

let stored: Record<string, unknown> = {};
const settingsRepo: SettingsRepository = {
  async getAll() { return Object.entries(stored).map(([key, value]) => ({ key, value })); },
  async set(key, value) {
    stored[key] = value;
    return { key, value };
  },
};

const tokenService = createTokenService({
  accessSecret: 'plan-access',
  refreshSecret: 'plan-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const as = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const ADMIN = () => as('admin', ['ADMIN']);
const EMPLOYEE = (id = 'emp') => as(id, ['EMPLOYEE']);

async function makeApp(extra: Record<string, unknown> = {}) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  return buildApp({
    authService,
    tokenService,
    projectService: createProjectService({ projects: repo }),
    settingsService: createSettingsService({ settings: settingsRepo }),
    timelineSource,
    workloadStore: {
      managedProjectIds: (u) => workloadStore.managedProjectIds(u),
      liveProjects: (ids) => workloadStore.liveProjects(ids),
      members: (ids) => workloadStore.members(ids),
      activeUsers: (ids) => workloadStore.activeUsers(ids),
      openTasks: (q) => workloadStore.openTasks(q),
      overdueCounts: (q) => workloadStore.overdueCounts(q),
      openDue: (q) => workloadStore.openDue(q),
    },
    planningNow: () => NOW,
    appConfig: { timeZone: 'Asia/Muscat', productName: 'MICO360 Tasks', companyName: 'MICO360' },
    ...extra,
  });
}

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  projects = [];
  timelineCalls = [];
  taskCalls = [];
  taskRows = NO_TASKS;
  timelineRows = { totals: [], openByDue: [], taskDates: [], milestones: [], nextMilestones: [], soonMilestones: [], milestoneCounts: [], meetings: [], meetingsThisWeek: [], owners: [] };
  company = EMPTY;
  workloadStore = fakeWorkloadStore(company);
  stored = {};
  app = await makeApp();
});

describe('GET /timeline', () => {
  const url = '/api/v1/timeline?from=2026-10-05&to=2026-12-31&weekStart=1';

  it('shows every open project an administrator may see — not the completed or archived ones', async () => {
    projects = [
      record('rig', { name: 'Rig Inspection Portal', ownerId: 'sara' }),
      record('plan', { status: 'PLANNING' }),
      record('hold', { status: 'ON_HOLD' }),
      record('done', { status: 'COMPLETED' }),
      record('old', { status: 'ARCHIVED' }),
      // companies: every one of its companies archived — it counts as archived, whatever its status.
      record('shut', { status: 'ACTIVE', archived: true }),
    ];
    timelineRows = { ...timelineRows, owners: [{ id: 'sara', name: 'Sara Ahmed', avatarUrl: null }] };
    const res = await app.inject({ method: 'GET', url, headers: await ADMIN() });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.projects.map((p: { id: string }) => p.id)).toEqual(['rig', 'plan', 'hold']);
    expect(data.projects[0].owner).toEqual({ id: 'sara', name: 'Sara Ahmed', avatarUrl: null });
    expect(data).toMatchObject({ from: '2026-10-05', to: '2027-01-03', weekStart: 1, today: '2026-10-24', currentWeek: '2026-10-19' });
    expect(data.weeks).toHaveLength(13);
    // One load for the whole list.
    expect(timelineCalls).toHaveLength(1);
    expect(timelineCalls[0]!.projectIds).toEqual(['rig', 'plan', 'hold']);
    expect(timelineCalls[0]!.ownerIds).toEqual(['sara']);
  });

  it('reads the shown weeks’ markers, the next 30 days’ milestones and this week’s meetings — each in its own window', async () => {
    projects = [record('rig')];
    await app.inject({ method: 'GET', url: '/api/v1/timeline?from=2026-11-02&to=2026-11-15&weekStart=1', headers: await ADMIN() });
    const w = timelineCalls[0]!;
    const iso = (d: Date) => d.toISOString();
    // The shown weeks (2–15 November), a day either side for due dates kept as days.
    expect([iso(w.shownFrom), iso(w.shownTo)]).toEqual(['2026-11-01T00:00:00.000Z', '2026-11-17T00:00:00.000Z']);
    // From today (24 October) to 30 days on, a day either side.
    expect([iso(w.soonFrom), iso(w.soonTo)]).toEqual(['2026-10-23T00:00:00.000Z', '2026-11-25T00:00:00.000Z']);
    // This week, from Monday 19 October — midnight in Muscat is 20:00 UTC the day before.
    expect([iso(w.weekFrom), iso(w.weekTo)]).toEqual(['2026-10-18T20:00:00.000Z', '2026-10-25T20:00:00.000Z']);
  });

  it('shows anyone else only the projects they own, manage, created or belong to (as the projects list does)', async () => {
    projects = [record('mine', { ownerId: 'emp' }), record('theirs'), record('managed', { managerId: 'emp' })];
    const res = await app.inject({ method: 'GET', url, headers: await EMPLOYEE() });
    expect(res.json().data.projects.map((p: { id: string }) => p.id)).toEqual(['mine', 'managed']);
    expect(timelineCalls[0]!.projectIds).toEqual(['mine', 'managed']);
  });

  it('starts weeks on Sunday when no week start is given', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/timeline?from=2026-10-24&to=2026-10-24', headers: await ADMIN() });
    expect(res.json().data).toMatchObject({ from: '2026-10-18', to: '2026-10-24', weekStart: 0, currentWeek: '2026-10-18' });
  });

  it('refuses a reversed range, more than 53 weeks, a date that is not real and an unknown week start (400)', async () => {
    for (const q of ['from=2026-12-01&to=2026-10-01', 'from=2026-01-05&to=2027-02-01', 'from=2026-02-30&to=2026-03-10', 'from=2026-10-01&to=2026-10-30&weekStart=3', 'to=2026-10-30']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/timeline?${q}`, headers: await ADMIN() });
      expect(res.statusCode, q).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(timelineCalls).toHaveLength(0);
  });

  it('refuses dates more than two years away, and extreme years, with a plain 400 — never a 500', async () => {
    for (const q of ['from=2024-10-01&to=2024-12-01', 'from=2028-11-01&to=2028-12-01', 'from=0000-01-01&to=0000-03-01', 'from=9999-10-01&to=9999-12-31', 'from=2026-10-01&to=9999-12-31']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/timeline?${q}`, headers: await ADMIN() });
      expect(res.statusCode, q).toBe(400);
      expect(res.json().error.message, q).toBe('Pick dates within two years of today.');
    }
    expect(timelineCalls).toHaveLength(0);
  });

  it('needs a sign-in (401)', async () => {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
  });
});

describe('GET /timeline: dates from tasks', () => {
  it('gives a project without its own dates the dates of its tasks, and says where each comes from', async () => {
    projects = [record('mssp'), record('rig', { startDate: new Date('2026-10-05T00:00:00Z') })];
    timelineRows = {
      ...timelineRows,
      taskDates: [
        { projectId: 'mssp', minStart: null, minDue: new Date('2026-10-01T00:00:00Z'), maxDue: new Date('2026-12-12T00:00:00Z') },
        { projectId: 'rig', minStart: null, minDue: new Date('2026-09-01T00:00:00Z'), maxDue: new Date('2026-11-30T00:00:00Z') },
      ],
    };
    const res = await app.inject({ method: 'GET', url: '/api/v1/timeline?from=2026-10-05&to=2026-12-31&weekStart=1', headers: await ADMIN() });
    const [mssp, rig] = res.json().data.projects;
    expect(mssp).toMatchObject({ start: '2026-10-01', startFrom: 'tasks', target: '2026-12-12', targetFrom: 'tasks' });
    expect(rig).toMatchObject({ start: '2026-10-05', startFrom: 'project', target: '2026-11-30', targetFrom: 'tasks' });
  });
});

describe('GET /timeline/projects/:id/tasks', () => {
  const url = (id: string, q = 'from=2026-10-19&to=2026-11-08') => `/api/v1/timeline/projects/${id}/tasks?${q}`;
  const row = (id: string, due: string, extra: Record<string, unknown> = {}) => ({
    id,
    key: `RIG-${id}`,
    title: `Task ${id}`,
    startDate: null,
    dueDate: new Date(`${due}T00:00:00Z`),
    done: false,
    priority: 'NORMAL' as const,
    isMilestone: false,
    assignees: [],
    ...extra,
  });

  it('gives a visible open project’s task rows for the shown weeks, read in one go', async () => {
    projects = [record('rig', { ownerId: 'emp' })];
    const a = row('a', '2026-10-28');
    const b = row('b', '2026-10-01');
    taskRows = { ...NO_TASKS, overdue: [b], openInRange: [a], inRangeDays: [{ dueDate: a.dueDate, startDate: null, count: 1 }], overdueDays: [{ dueDate: b.dueDate, startDate: null, count: 1 }], open: 12, undated: 2 };
    const res = await app.inject({ method: 'GET', url: url('rig'), headers: await EMPLOYEE() });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ projectId: 'rig', from: '2026-10-19', to: '2026-11-08', today: '2026-10-24', matched: 2, open: 12, undated: 2 });
    expect(res.json().data.tasks.map((t: { id: string; overdue: boolean }) => [t.id, t.overdue])).toEqual([
      ['b', true],
      ['a', false],
    ]);
    // A day either side of each bound, for due dates kept as days: the shown weeks, overdue (before
    // today), and open not yet overdue (from today on).
    expect(taskCalls).toHaveLength(1);
    const { from, to, overdueBefore, upcomingFrom } = taskCalls[0]!;
    expect([from, to, overdueBefore, upcomingFrom].map((d) => d.toISOString())).toEqual([
      '2026-10-18T00:00:00.000Z',
      '2026-11-10T00:00:00.000Z',
      '2026-10-25T00:00:00.000Z',
      '2026-10-23T00:00:00.000Z',
    ]);
  });

  it('reads open work from the first shown day when the weeks are all ahead of today', async () => {
    projects = [record('rig')];
    await app.inject({ method: 'GET', url: url('rig', 'from=2026-11-09&to=2026-11-29'), headers: await ADMIN() });
    expect(taskCalls[0]!.upcomingFrom.toISOString()).toBe('2026-11-08T00:00:00.000Z');
  });

  it('takes up to 53 weeks and refuses a longer range (400)', async () => {
    projects = [record('rig')];
    // 19 October 2026 to 24 October 2027 is 53 weeks; a day more is too long.
    expect((await app.inject({ method: 'GET', url: url('rig', 'from=2026-10-19&to=2027-10-24'), headers: await ADMIN() })).statusCode).toBe(200);
    const long = await app.inject({ method: 'GET', url: url('rig', 'from=2026-10-19&to=2027-10-25'), headers: await ADMIN() });
    expect(long.statusCode).toBe(400);
    expect(long.json().error.message).toBe('Ask for 1 to 53 weeks, ending on or after the start.');
    expect(taskCalls).toHaveLength(1);
  });

  it('answers 404 for a project the asker can’t see, and for a completed or archived one (not on the timeline)', async () => {
    projects = [record('theirs'), record('done', { status: 'COMPLETED', ownerId: 'emp' }), record('old', { status: 'ARCHIVED', ownerId: 'emp' }), record('shut', { status: 'ACTIVE', archived: true, ownerId: 'emp' })];
    for (const id of ['theirs', 'done', 'old', 'shut', 'missing']) {
      expect((await app.inject({ method: 'GET', url: url(id), headers: await EMPLOYEE() })).statusCode, id).toBe(404);
    }
    expect(taskCalls).toHaveLength(0);
  });

  it('refuses dates far away or the wrong way round (400), and needs a sign-in (401)', async () => {
    projects = [record('rig')];
    for (const q of ['from=2026-11-08&to=2026-10-19', 'from=9999-01-01&to=9999-02-01', 'to=2026-11-08']) {
      expect((await app.inject({ method: 'GET', url: url('rig', q), headers: await ADMIN() })).statusCode, q).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url: url('rig') })).statusCode).toBe(401);
  });
});

describe('GET /workload', () => {
  const url = '/api/v1/workload?week=2026-10-25';
  const use = (c: FakeCompany) => {
    company = c;
    workloadStore = fakeWorkloadStore(c);
  };
  const TEAM: FakeCompany = {
    users: [
      { id: 'admin', name: 'Aisha Khan' },
      { id: 'pm', name: 'Sara Ahmed' },
      { id: 'omar', name: 'Omar Said' },
      { id: 'emp', name: 'Yusuf Ali' },
    ],
    projects: [{ id: 'rig', managerId: 'pm' }, { id: 'mine' }, { id: 'done', status: 'COMPLETED', managerId: 'emp' }],
    members: [{ projectId: 'rig', userId: 'omar' }, { projectId: 'mine', userId: 'emp' }],
    tasks: [{ id: 'r1', projectId: 'rig', due: '2026-10-27', assignees: ['omar'] }],
  };

  it('Manager View (owner, 10 Nov): an administrator still sees everyone, but the limit (a system setting) isn’t theirs to change then', async () => {
    use(TEAM);
    const mv = await makeApp({ userState: async (id: string) => (id === 'admin' ? { tokenVersion: 0, active: true, roles: ['ADMIN'], managerView: true } : null) });
    const res = await mv.inject({ method: 'GET', url, headers: await ADMIN() });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ scope: 'everyone', canChangeLimit: false });
    await mv.close();
  });

  it('Department Management: ?departmentIds= shows only the department’s people; a bad value is 400', async () => {
    use(TEAM);
    const departments = { service: { reportTargets: async (f: { ids: string[]; none: boolean }) => ({ projects: {}, people: f.none ? { except: ['omar'] } : { only: ['omar'] } }) } };
    const d = await makeApp({ departments });
    const only = await d.inject({ method: 'GET', url: `${url}&departmentIds=eng`, headers: await ADMIN() });
    expect(only.json().data.people.map((p: { id: string }) => p.id)).toEqual(['omar']);
    const none = await d.inject({ method: 'GET', url: `${url}&departmentIds=none`, headers: await ADMIN() });
    expect(none.json().data.people.map((p: { id: string }) => p.id)).not.toContain('omar');
    expect((await d.inject({ method: 'GET', url: `${url}&departmentIds=%3C%3E`, headers: await ADMIN() })).statusCode).toBe(400);
    await d.close();
  });

  it('lets an administrator see everyone, with the company limit and working days, and change the limit', async () => {
    use(TEAM);
    stored = { 'workload.dailyLimit': 6, 'meetings.workingHours': { days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' } };
    const res = await app.inject({ method: 'GET', url, headers: await ADMIN() });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ week: '2026-10-25', today: '2026-10-24', limit: 6, canChangeLimit: true, scope: 'everyone' });
    expect(data.days.map((d: { working: boolean }) => d.working)).toEqual([true, true, true, true, true, false, false]);
    expect(data.people.map((p: { id: string }) => p.id)).toEqual(['admin', 'omar', 'pm', 'emp']); // by name
    expect(data.projects.map((p: { id: string }) => p.id)).toEqual(['rig', 'mine']); // not the completed one
    expect(data).not.toHaveProperty('loads');
  });

  it('companies: the days off are the reader’s company’s — the chosen project’s company when one is chosen', async () => {
    use(TEAM);
    const asked: unknown[] = [];
    const branded = await makeApp({ companyTime: { hoursFor: async (t: unknown) => { asked.push(t); return { days: [1, 2, 3, 4, 5], start: '10:00', end: '14:00' }; } } });
    const data = (await branded.inject({ method: 'GET', url, headers: await ADMIN() })).json().data;
    expect(data.days.map((d: { working: boolean }) => d.working)).toEqual([false, true, true, true, true, true, false]);
    expect(asked).toEqual([{ projectId: null, viewer: { id: 'admin', roles: ['ADMIN'] }, pick: null }]);
    await branded.inject({ method: 'GET', url: `${url}&projectId=rig`, headers: await ADMIN() });
    expect(asked[1]).toEqual({ projectId: 'rig', viewer: { id: 'admin', roles: ['ADMIN'] }, pick: null });
  });

  // 1.34.1 (review 7 Dec 2026, row 52): that company's holidays are days off too.
  it('companies: the company’s holidays are days off on the Workload', async () => {
    use(TEAM);
    const rulesOf: (string | null)[] = [];
    const branded = await makeApp({
      companyTime: { hoursFor: async () => ({ days: [0, 1, 2, 3, 4], start: '08:00', end: '17:00' }), companyFor: async (t: { projectId: string | null }) => (t.projectId === 'rig' ? 'c-fab' : null) },
      notifyPolicy: { service: { rules: async (id: string | null) => { rulesOf.push(id); return { calendar: { workingDays: [0, 1, 2, 3, 4], holidays: id === 'c-fab' ? [{ day: '2026-10-27', name: 'National Day' }] : [] } }; } } },
    });
    const site = (await branded.inject({ method: 'GET', url, headers: await ADMIN() })).json().data;
    expect(site.days.map((d: { working: boolean }) => d.working)).toEqual([true, true, true, true, true, false, false]);
    const rig = (await branded.inject({ method: 'GET', url: `${url}&projectId=rig`, headers: await ADMIN() })).json().data;
    expect(rig.days.map((d: { working: boolean }) => d.working)).toEqual([true, true, false, true, true, false, false]);
    expect(rulesOf).toEqual([null, 'c-fab']);
  });

  it('reads only the shown week’s tasks (a day either side), and weighs the three weeks after it', async () => {
    use(TEAM);
    await app.inject({ method: 'GET', url, headers: await ADMIN() });
    const shown = workloadStore.calls.find((c) => c.name === 'openTasks')!.args as { from: Date; to: Date };
    expect([shown.from.toISOString(), shown.to.toISOString()]).toEqual(['2026-10-24T00:00:00.000Z', '2026-11-02T00:00:00.000Z']);
    const weighed = workloadStore.calls.find((c) => c.name === 'openDue' && (c.args as { projectIds: unknown }).projectIds === null)!.args as { windows: { from: Date; to: Date }[] };
    expect(weighed.windows.map((w) => [w.from.toISOString(), w.to.toISOString()])).toEqual([['2026-10-24T00:00:00.000Z', '2026-11-23T00:00:00.000Z']]);
  });

  it('shows a project manager the team of the project they manage, and no limit control', async () => {
    use(TEAM);
    const res = await app.inject({ method: 'GET', url, headers: await as('pm', ['EMPLOYEE']) });
    const data = res.json().data;
    expect(data).toMatchObject({ scope: 'teams', canChangeLimit: false, limit: 5 });
    expect(data.people.map((p: { id: string }) => p.id)).toEqual(['omar', 'pm']);
    expect(data.projects.map((p: { id: string }) => p.id)).toEqual(['rig']);
  });

  it('shows anyone else only their own row — also when the only project they manage is completed', async () => {
    use(TEAM);
    projects = [record('mine', { createdById: 'emp' }), record('theirs'), record('done', { managerId: 'emp', status: 'COMPLETED' })];
    const res = await app.inject({ method: 'GET', url, headers: await EMPLOYEE() });
    const data = res.json().data;
    expect(data).toMatchObject({ scope: 'self', canChangeLimit: false });
    expect(data.people.map((p: { id: string }) => p.id)).toEqual(['emp']);
    expect(data.projects.map((p: { id: string }) => p.id)).toEqual(['mine']);
  });

  it('narrows to a project in the asker’s scope', async () => {
    use(TEAM);
    const res = await app.inject({ method: 'GET', url: `${url}&projectId=rig`, headers: await ADMIN() });
    expect(res.json().data.projectId).toBe('rig');
  });

  it('refuses a missing or unreal week (400) and needs a sign-in (401)', async () => {
    for (const q of ['', '?week=2026-02-30', '?week=next']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/workload${q}`, headers: await ADMIN() });
      expect(res.statusCode, q).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
  });

  it('refuses a week more than two years away, and extreme years, with a plain 400 — never a 500', async () => {
    for (const week of ['2028-11-05', '2024-10-20', '0000-01-02', '9999-12-26', '0001-01-01']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/workload?week=${week}`, headers: await ADMIN() });
      expect(res.statusCode, week).toBe(400);
      expect(res.json().error.message, week).toBe('Pick a week within two years of today.');
    }
    expect(workloadStore.calls).toHaveLength(0);
  });

  it('only an administrator may change the daily limit, and the page then shows it', async () => {
    const put = (headers: Record<string, string>, value: unknown) =>
      app.inject({ method: 'PUT', url: '/api/v1/system-settings/workload.dailyLimit', headers, payload: { value } });
    expect((await put(await EMPLOYEE(), 8)).statusCode).toBe(403);
    expect((await put(await ADMIN(), 51)).statusCode).toBe(400);
    expect((await put(await ADMIN(), 8)).statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url, headers: await EMPLOYEE() });
    expect(res.json().data.limit).toBe(8);
  });
});
