import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp, type AppDeps } from '../../app';
import { createProjectService } from './project-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { ProjectRecord, ProjectRepository, CreateProjectData } from './project-repository';
import type { TaskService } from '../tasks/task-service';
import type { AuditService } from '../audit/audit-service';
import type { ProjectOverviewRows, ProjectOverviewSource } from './project-overview';

// Tasks the stub task service reports for the progress endpoint.
let projectTasks: { columnCategory?: string | null; dueDate?: Date | null }[] = [];
// What the stub overview source was asked for, and what it answers.
let overviewCalls: { projectIds: string[]; ownerIds: string[] }[] = [];
let overviewRows: ProjectOverviewRows = { totals: [], openByDue: [], members: [], owners: [] };
const overviewSource: ProjectOverviewSource = {
  async load(projectIds, ownerIds) {
    overviewCalls.push({ projectIds, ownerIds });
    return overviewRows;
  },
};
// Captured audit records for assertions.
let auditRecords: { userId?: string | null; action: string; module: string; entityId?: string | null; newValue?: unknown }[] = [];

function inMemoryRepo(): ProjectRepository {
  const rows = new Map<string, ProjectRecord>();
  let seq = 0;
  return {
    async create(data: CreateProjectData) {
      const now = new Date();
      const rec: ProjectRecord = {
        id: `p${seq++}`,
        code: data.code,
        name: data.name,
        description: data.description ?? null,
        clientName: data.clientName ?? null,
        number: data.number ?? null,
        managerId: data.managerId ?? null,
        status: data.status ?? 'PLANNING',
        priority: data.priority ?? 'NORMAL',
        color: data.color ?? '#8B1E1E',
        icon: data.icon ?? null,
        imageUrl: null,
        ownerId: data.ownerId ?? null,
        startDate: data.startDate ?? null,
        targetDate: data.targetDate ?? null,
        notes: data.notes ?? null,
        // Stored as given: the service fills in what a new project starts with.
        carryForward: data.carryForward as boolean,
        defaultDueToday: data.defaultDueToday as boolean,
        completionMode: data.completionMode ?? 'COUNT',
        weightUrgent: data.weightUrgent ?? 4,
        weightHigh: data.weightHigh ?? 3,
        weightNormal: data.weightNormal ?? 2,
        weightLow: data.weightLow ?? 1,
        createdById: data.createdById,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    async findById(id) {
      return rows.get(id) ?? null;
    },
    async findByCode(code) {
      return [...rows.values()].find((p) => p.code === code) ?? null;
    },
    async list() {
      return [...rows.values()];
    },
    async listForUser(userId) {
      return [...rows.values()].filter((p) => p.ownerId === userId || p.managerId === userId);
    },
    async isAccessibleTo(projectId, userId) {
      const p = rows.get(projectId);
      return p ? p.ownerId === userId || p.managerId === userId : false;
    },
    async update(id, patch) {
      const updated = { ...rows.get(id)!, ...patch, updatedAt: new Date() };
      rows.set(id, updated);
      return updated;
    },
    async softDelete(id) {
      rows.delete(id);
    },
  };
}

const tokenService = createTokenService({
  accessSecret: 'proj-access',
  refreshSecret: 'proj-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});

/** Department Management: the project shown with a department in these tests. */
let deptProject = '';

async function makeApp() {
  const projectService = createProjectService({ projects: inMemoryRepo() });
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  // Stub task service just for the progress endpoint (listTasks) + broadcast scoping (getTask).
  const taskService = {
    async listTasks() { return projectTasks; },
    async getTask() { return { projectId: 'p0' }; },
  } as unknown as TaskService;
  const auditService = {
    async record(d: { userId?: string | null; action: string; module: string; entityId?: string | null }) {
      auditRecords.push(d);
      return { ...d, id: 'a', createdAt: new Date() };
    },
    async list() { return auditRecords; },
  } as unknown as AuditService;
  return buildApp({
    authService,
    tokenService,
    projectService,
    taskService,
    auditService,
    projectOverview: overviewSource,
    projectHealth: healthStub,
    // Department Management: the first project asked about is in Engineering.
    departments: { service: { projectDepartments: async (ids: string[]) => new Map(ids.filter((id) => id === deptProject).map((id) => [id, [{ id: 'eng', name: 'Engineering', active: true, companyId: null }]])) } } as unknown as NonNullable<AppDeps['departments']>,
    appConfig: { timeZone: 'Asia/Muscat', productName: 'MICO360 Tasks', companyName: 'MICO360' },
  });
}

// 1.23.5: the cards' health (a stub: what it was asked, what it answers, whether it fails).
let healthAsked: string[][] = [];
let healthChanged: (string | null | undefined)[] = [];
let healthFails = false;
const CARD = { rag: 'AMBER', reasons: [{ code: 'BLOCKED', level: 'AMBER', text: '1 task blocked for over 7 days' }], completion: { mode: 'WEIGHT', pct: 62, countPct: 70, weightPct: 62 }, topRisk: null, riskCount: 0, accountable: null };
const healthStub = {
  async cards(ids: string[]) {
    healthAsked.push(ids);
    if (healthFails) throw new Error('database down');
    return new Map(ids.slice(0, 1).map((id) => [id, CARD]));
  },
  async detail() { return null; },
  async nextActions() { return null; },
  changed(id?: string | null) { healthChanged.push(id); },
} as unknown as NonNullable<AppDeps['projectHealth']>;

async function createProject(): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/projects',
    headers: { authorization: `Bearer ${await token(['ADMIN'])}` },
    payload: { code: 'MICO', name: 'MICO360 Platform' },
  });
  return res.json().data.id;
}

async function token(roles: string[]) {
  return (await tokenService.issueTokens({ id: 'admin', roles })).accessToken;
}
async function tokenFor(id: string, roles: string[]) {
  return (await tokenService.issueTokens({ id, roles })).accessToken;
}

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  projectTasks = [];
  auditRecords = [];
  overviewCalls = [];
  overviewRows = { totals: [], openByDue: [], members: [], owners: [] };
  healthAsked = [];
  healthChanged = [];
  healthFails = false;
  app = await makeApp();
});

describe('Project routes', () => {
  it('lets an admin create a project (201)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { authorization: `Bearer ${await token(['ADMIN'])}` },
      payload: { code: 'MICO', name: 'MICO360 Platform' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.code).toBe('MICO');
  });

  it('lets an employee create a project, which they own unless they pick someone else (201)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { authorization: `Bearer ${await tokenFor('emp1', ['EMPLOYEE'])}` },
      payload: { code: 'EMP', name: 'Employee project' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ code: 'EMP', ownerId: 'emp1', createdById: 'emp1' });
  });

  it('rejects an unauthenticated create (401)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/projects', payload: { code: 'X', name: 'X' } });
    expect(res.statusCode).toBe(401);
  });

  it('lets any authenticated user list projects (200)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().data)).toBe(true);
  });

  it('shows an employee only the projects they belong to', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    // Two projects: one owned by emp1, one not theirs.
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload: { code: 'MINE', name: 'Mine', ownerId: 'emp1' } });
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload: { code: 'THEIRS', name: 'Not mine' } });

    const empRes = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: { authorization: `Bearer ${await tokenFor('emp1', ['EMPLOYEE'])}` } });
    const codes = empRes.json().data.map((p: { code: string }) => p.code);
    expect(codes).toEqual(['MINE']);

    // The admin still sees both.
    const adminRes = await app.inject({ method: 'GET', url: '/api/v1/projects', headers: admin });
    expect(adminRes.json().data).toHaveLength(2);
  });

  it('404s when an employee opens a project they don’t belong to', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const created = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload: { code: 'SECRET', name: 'Secret' } });
    const id = created.json().data.id;
    const res = await app.inject({ method: 'GET', url: `/api/v1/projects/${id}`, headers: { authorization: `Bearer ${await tokenFor('emp1', ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(404);
  });

  it('lets an employee open a project they own', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const created = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload: { code: 'OWN', name: 'Owned', ownerId: 'emp1' } });
    const id = created.json().data.id;
    const res = await app.inject({ method: 'GET', url: `/api/v1/projects/${id}`, headers: { authorization: `Bearer ${await tokenFor('emp1', ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.code).toBe('OWN');
  });

  it('returns 404 for an unknown project', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/nope', headers: { authorization: `Bearer ${await token(['ADMIN'])}` } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('lets an admin archive a project (status → ARCHIVED)', async () => {
    const id = await createProject();
    const res = await app.inject({ method: 'POST', url: `/api/v1/projects/${id}/archive`, headers: { authorization: `Bearer ${await token(['ADMIN'])}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('ARCHIVED');
  });

  it('exposes per-project progress to anyone who can see the project', async () => {
    // The employee asking (token id "admin", roles EMPLOYEE) owns it.
    const id = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: { code: 'PROG', name: 'Progress', ownerId: 'admin' } })).json().data.id;
    projectTasks = [
      { columnCategory: 'DONE' },
      { columnCategory: 'IN_PROGRESS' },
      { columnCategory: 'TODO', dueDate: new Date('2000-01-01') }, // overdue
    ];
    const res = await app.inject({ method: 'GET', url: `/api/v1/projects/${id}/progress`, headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ total: 3, completed: 1, inProgress: 1, overdue: 1, completionPct: 33 });
  });

  it('404s progress for an unknown project', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/ghost/progress', headers: { authorization: `Bearer ${await token(['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(404);
  });

  it('validates project input (trimmed names, length limits)', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    const post = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload });
    expect((await post({ code: 'A', name: '   ' })).statusCode).toBe(400);
    expect((await post({ code: 'A', name: 'x'.repeat(192) })).statusCode).toBe(400);
    expect((await post({ code: 'A'.repeat(21), name: 'ok' })).statusCode).toBe(400);
    expect((await post({ code: 'A', name: 'ok', description: 'ع'.repeat(33_000) })).statusCode).toBe(400);
    const ok = await post({ code: ' OK ', name: '  Trimmed  ' });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data).toMatchObject({ code: 'OK', name: 'Trimmed' });
  });

  it('writes an audit record (user + action + module + entity) on project create, update, archive, delete', async () => {
    const id = await createProject();
    await app.inject({ method: 'PUT', url: `/api/v1/projects/${id}`, headers: { authorization: `Bearer ${await token(['ADMIN'])}` }, payload: { name: 'Renamed' } });
    await app.inject({ method: 'POST', url: `/api/v1/projects/${id}/archive`, headers: { authorization: `Bearer ${await token(['ADMIN'])}` } });
    await app.inject({ method: 'DELETE', url: `/api/v1/projects/${id}`, headers: { authorization: `Bearer ${await token(['ADMIN'])}` } });

    const actions = auditRecords.filter((r) => r.module === 'projects').map((r) => r.action);
    expect(actions).toEqual(['project.create', 'project.update', 'project.archive', 'project.delete']);
    expect(auditRecords.every((r) => r.userId === 'admin')).toBe(true); // token id is 'admin'
    expect(auditRecords[0]!.entityId).toBe(id);
  });
});

describe('Project number', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });

  it('keeps an optional project number next to the code, trimmed', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'RIG1', name: 'Rig Inspection Portal', number: '  NWT-2026-014 ' } });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.number).toBe('NWT-2026-014');
  });

  it('stores no number when none is given or it is left empty', async () => {
    const none = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'AAA', name: 'A' } });
    expect(none.json().data.number).toBeNull();
    const empty = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'BBB', name: 'B', number: '   ' } });
    expect(empty.json().data.number).toBeNull();
  });

  it('can be changed or cleared later', async () => {
    const id = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'RIG1', name: 'Rig', number: '1024' } })).json().data.id;
    const changed = await app.inject({ method: 'PUT', url: `/api/v1/projects/${id}`, headers: await admin(), payload: { number: '1025' } });
    expect(changed.json().data.number).toBe('1025');
    const cleared = await app.inject({ method: 'PUT', url: `/api/v1/projects/${id}`, headers: await admin(), payload: { number: '' } });
    expect(cleared.json().data.number).toBeNull();
  });

  it('refuses a number longer than 40 characters', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'RIG1', name: 'Rig', number: 'x'.repeat(41) } });
    expect(res.statusCode).toBe(400);
  });
});

describe('Project task settings (carry-forward, due today)', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });
  const post = async (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload });
  const put = async (id: string, payload: Record<string, unknown>, roles = ['ADMIN']) =>
    app.inject({ method: 'PUT', url: `/api/v1/projects/${id}`, headers: { authorization: `Bearer ${await token(roles)}` }, payload });

  it('a new project carries forward and leaves due dates alone unless told otherwise', async () => {
    const res = await post({ code: 'PLAIN', name: 'Plain' });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ carryForward: true, defaultDueToday: false });
  });

  it('takes both settings when the project is created, and returns them', async () => {
    const res = await post({ code: 'SET', name: 'Set', carryForward: false, defaultDueToday: true });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ carryForward: false, defaultDueToday: true });
    const read = await app.inject({ method: 'GET', url: `/api/v1/projects/${res.json().data.id}`, headers: await admin() });
    expect(read.json().data).toMatchObject({ carryForward: false, defaultDueToday: true });
  });

  it('an update without them (older apps) leaves them as they were; one with them changes just those', async () => {
    const id = (await post({ code: 'KEEP', name: 'Keep', defaultDueToday: true })).json().data.id;
    const renamed = await put(id, { name: 'Kept' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().data).toMatchObject({ name: 'Kept', carryForward: true, defaultDueToday: true });
    const off = await put(id, { carryForward: false });
    expect(off.json().data).toMatchObject({ name: 'Kept', carryForward: false, defaultDueToday: true });
  });

  it('1.23.5: counts completion by the number of tasks unless told to count by weight; defaults Urgent 4, High 3, Normal 2, Low 1', async () => {
    const plain = await post({ code: 'CNT', name: 'Count' });
    expect(plain.json().data).toMatchObject({ completionMode: 'COUNT', weightUrgent: 4, weightHigh: 3, weightNormal: 2, weightLow: 1 });
    const id = plain.json().data.id;
    const weighed = await put(id, { completionMode: 'WEIGHT', weightUrgent: 10, weightLow: 1 });
    expect(weighed.statusCode).toBe(200);
    expect(weighed.json().data).toMatchObject({ completionMode: 'WEIGHT', weightUrgent: 10, weightHigh: 3, weightNormal: 2, weightLow: 1 });
    // An update without them (the Android app) keeps them.
    expect((await put(id, { name: 'Renamed' })).json().data).toMatchObject({ completionMode: 'WEIGHT', weightUrgent: 10 });
    const made = await post({ code: 'WGT', name: 'Weighed', completionMode: 'WEIGHT', weightHigh: 5 });
    expect(made.json().data).toMatchObject({ completionMode: 'WEIGHT', weightHigh: 5 });
  });

  it('1.23.5: refuses a mode other than COUNT or WEIGHT, and defaults outside 1–10', async () => {
    const id = (await post({ code: 'RNG', name: 'Range' })).json().data.id;
    expect((await put(id, { completionMode: 'HOURS' })).statusCode).toBe(400);
    for (const bad of [0, 11, 1.5, '4', null]) expect((await put(id, { weightNormal: bad })).statusCode).toBe(400);
    expect((await post({ code: 'RNG2', name: 'Range 2', weightUrgent: 12 })).statusCode).toBe(400);
  });

  it('accepts only true or false', async () => {
    const id = (await post({ code: 'BOOL', name: 'Bool' })).json().data.id;
    expect((await put(id, { carryForward: 'no' })).statusCode).toBe(400);
    expect((await put(id, { defaultDueToday: 1 })).statusCode).toBe(400);
    expect((await post({ code: 'BAD', name: 'Bad', defaultDueToday: 'yes' })).statusCode).toBe(400);
  });

  it('only those who may edit the project can change them (here: admins — no one else runs it)', async () => {
    // The employee asking owns it here, but no manager lookup is wired: only admins may change it.
    const id = (await post({ code: 'GUARD', name: 'Guard', ownerId: 'admin' })).json().data.id;
    expect((await put(id, { carryForward: false }, ['EMPLOYEE'])).statusCode).toBe(403);
  });

  it('a change is written to the audit log like any other project change', async () => {
    const id = (await post({ code: 'AUD', name: 'Audited' })).json().data.id;
    await put(id, { defaultDueToday: true, carryForward: false });
    const update = auditRecords.find((r) => r.action === 'project.update');
    expect(update).toMatchObject({ module: 'projects', entityId: id, newValue: { defaultDueToday: true, carryForward: false } });
  });
});

describe('Projects overview (GET /projects/overview)', () => {
  const admin = async () => ({ authorization: `Bearer ${await token(['ADMIN'])}` });

  it('lists every project with its figures, owner and team, in one request', async () => {
    const a = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'RIG', name: 'Rig Inspection Portal', ownerId: 'u1' } })).json().data.id;
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'MOB', name: 'Mobile App' } });
    const sara = { id: 'u1', name: 'Sara Ahmed', avatarUrl: null };
    overviewRows = {
      totals: [{ projectId: a, total: 40, lastTaskUpdate: new Date('2099-01-01T08:00:00Z') }],
      openByDue: [
        { projectId: a, dueDate: new Date('2000-01-01T00:00:00Z'), count: 4 },
        { projectId: a, dueDate: new Date('2099-01-05T00:00:00Z'), count: 11 },
      ],
      members: [{ projectId: a, person: sara }],
      owners: [sara],
    };
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/overview', headers: await admin() });
    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.json().data.map((p: { code: string }) => [p.code, p]));
    expect(byCode.RIG).toMatchObject({
      id: a,
      name: 'Rig Inspection Portal',
      status: 'PLANNING',
      stats: { total: 40, done: 25, open: 15, overdue: 4, nextDue: '2099-01-05', lastActivityAt: '2099-01-01T08:00:00.000Z' },
      owner: sara,
      team: [sara],
      teamCount: 1,
      mine: false, // the admin asking neither owns, manages nor belongs to it
    });
    expect(byCode.RIG).not.toHaveProperty('description');
    expect(byCode.RIG).not.toHaveProperty('notes');
    expect(byCode.MOB).toMatchObject({ stats: { total: 0, done: 0, open: 0, overdue: 0, nextDue: null }, owner: null, team: [], teamCount: 0, mine: false });
    expect(overviewCalls).toEqual([{ projectIds: expect.arrayContaining([a, byCode.MOB.id]), ownerIds: ['u1'] }]);
  });

  it('shows an employee only the projects they belong to, and fetches figures for those alone', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'MINE', name: 'Mine', ownerId: 'emp1' } });
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'THEIRS', name: 'Not mine' } });
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/overview', headers: { authorization: `Bearer ${await tokenFor('emp1', ['EMPLOYEE'])}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((p: { code: string; mine: boolean }) => [p.code, p.mine])).toEqual([['MINE', true]]);
    expect(overviewCalls).toHaveLength(1);
    expect(overviewCalls[0]!.projectIds).toHaveLength(1);
  });

  it('1.23.5: each card carries its health, worked out in one batch for the projects shown', async () => {
    const a = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'HLT', name: 'Health' } })).json().data.id;
    const b = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'NOH', name: 'No health' } })).json().data.id;
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/overview', headers: await admin() });
    expect(healthAsked).toEqual([expect.arrayContaining([a, b])]);
    const byId = Object.fromEntries(res.json().data.map((p: { id: string }) => [p.id, p]));
    const first = healthAsked[0]![0]!;
    expect(byId[first].health).toEqual(CARD);
    expect(byId[first === a ? b : a]).not.toHaveProperty('health');
  });

  it('1.23.5: when health can’t be worked out the cards come without it, never without their projects', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'DWN', name: 'Down' } });
    healthFails = true;
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/overview', headers: await admin() });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(1);
    expect(res.json().data[0]).not.toHaveProperty('health');
  });

  it('1.23.5: editing or archiving a project reads its health again', async () => {
    const id = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: await admin(), payload: { code: 'EDT', name: 'Edit' } })).json().data.id;
    await app.inject({ method: 'PUT', url: `/api/v1/projects/${id}`, headers: await admin(), payload: { completionMode: 'WEIGHT' } });
    await app.inject({ method: 'POST', url: `/api/v1/projects/${id}/archive`, headers: await admin() });
    expect(healthChanged).toEqual([id, id]);
  });

  it('refuses a request without a sign-in (401)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects/overview' });
    expect(res.statusCode).toBe(401);
  });
});

describe('Department Management: projects carry their departments', () => {
  it('the list, the overview and one project each carry departments ([] when none)', async () => {
    const admin = { authorization: `Bearer ${await token(['ADMIN'])}` };
    deptProject = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload: { code: 'NWF', name: 'Northwind Fit-out' } })).json().data.id;
    await app.inject({ method: 'POST', url: '/api/v1/projects', headers: admin, payload: { code: 'CTW', name: 'Contoso Tower' } });
    const eng = [{ id: 'eng', name: 'Engineering', active: true, companyId: null }];
    const list = (await app.inject({ method: 'GET', url: '/api/v1/projects', headers: admin })).json().data;
    expect(Object.fromEntries(list.map((p: { code: string; departments: unknown }) => [p.code, p.departments]))).toEqual({ NWF: eng, CTW: [] });
    const overview = (await app.inject({ method: 'GET', url: '/api/v1/projects/overview', headers: admin })).json().data;
    expect(overview.find((p: { code: string }) => p.code === 'NWF').departments).toEqual(eng);
    expect((await app.inject({ method: 'GET', url: `/api/v1/projects/${deptProject}`, headers: admin })).json().data.departments).toEqual(eng);
  });
});
