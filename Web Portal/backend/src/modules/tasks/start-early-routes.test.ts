import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../../app';
import { createTaskService } from './task-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { ColumnInfo, TaskRecord, TaskRepository, ProjectLookup } from './task-repository';
import { START_EARLY_CODE, type EarlierTask } from './start-early';

const COLUMNS: Record<string, ColumnInfo> = {
  todo: { id: 'todo', projectId: 'p1', category: 'TODO' },
  doing: { id: 'doing', projectId: 'p1', category: 'IN_PROGRESS' },
};

const tokenService = createTokenService({
  accessSecret: 'start-early-access',
  refreshSecret: 'start-early-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

/** Earlier tasks of `w`: ACME-12 (u1 can open it) and RIG-3 (in a project u1 isn't on). */
const EARLIER: EarlierTask[] = [
  { id: 'e1', key: 'ACME-12', title: 'Pour the slab', projectId: 'p1', status: 'To Do', category: 'TODO', dueDate: new Date('2026-12-22T00:00:00Z'), assignees: ['Contoso Worker'] },
  { id: 'e2', key: 'RIG-3', title: 'Secret work', projectId: 'p2', status: 'In Progress', category: 'IN_PROGRESS', dueDate: null, assignees: ['Fabrikam Lead'] },
];

let rows: Map<string, TaskRecord>;
let recorded: string[][];

function makeApp() {
  rows = new Map();
  recorded = [];
  rows.set('w', { id: 'w', key: 'ACME-20', title: 'Fit the doors', description: null, projectId: 'p1', columnId: 'todo', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, estimatedHours: null, actualHours: null, progress: 0, createdById: 'u1', completedAt: null, recurrenceRule: null, recurrenceParentId: null, version: 0, createdAt: new Date(), updatedAt: new Date() } as TaskRecord);
  const view = (t: TaskRecord) => ({ ...t, columnCategory: COLUMNS[t.columnId]?.category ?? null });
  const tasks = {
    async findById(id: string) { const t = rows.get(id); return t ? view(t) : null; },
    async update(id: string, patch: Partial<TaskRecord>) { const next = { ...rows.get(id)!, ...patch } as TaskRecord; rows.set(id, next); return view(next); },
    async findColumn(id: string) { return COLUMNS[id] ?? null; },
  } as unknown as TaskRepository;
  const projects: ProjectLookup = { async getCodeById() { return 'ACME'; }, async getTaskSettings() { return { defaultDueToday: false }; } };
  const taskService = createTaskService({
    tasks,
    projects,
    timeZone: 'Asia/Muscat',
    earlier: { unfinished: async () => EARLIER },
    onStartedEarly: async (_t, list) => { recorded.push(list.map((e) => e.key)); },
  });
  const projectAccess = {
    async canViewProject() { return true; },
    async canViewTask(_u: string, _r: string[], taskId: string) { return taskId !== 'e2'; },
    async canViewColumn() { return true; },
    async accessibleProjectIds() { return null; },
  };
  return buildApp({ authService, tokenService, taskService, projectAccess, earlierTasks: async () => EARLIER, offlineSecret: 'start-early-access' });
}

let app: Awaited<ReturnType<typeof makeApp>>;
let auth: { authorization: string };
beforeEach(async () => {
  app = await makeApp();
  auth = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'u1', roles: ['EMPLOYEE'] })).accessToken}` };
});

describe('PATCH /tasks/:id/move with earlier tasks unfinished', () => {
  it('asked: 409 naming the earlier task the caller can open, counting the other', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/w/move', headers: { ...auth, 'x-start-check': 'ask' }, payload: { columnId: 'doing' } });
    expect(res.statusCode).toBe(409);
    const err = res.json().error;
    expect(err.code).toBe(START_EARLY_CODE);
    expect(err.details.hidden).toBe(1);
    expect(err.details.tasks).toEqual([{ id: 'e1', key: 'ACME-12', title: 'Pour the slab', status: 'To Do', category: 'TODO', dueDate: '2026-12-22T00:00:00.000Z', assignees: ['Contoso Worker'] }]);
    expect(JSON.stringify(err)).not.toContain('RIG-3');
    expect(JSON.stringify(err)).not.toContain('Secret work');
    expect(rows.get('w')!.columnId).toBe('todo');
  });

  it('confirmed (Start anyway): moved and recorded', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/w/move', headers: { ...auth, 'x-start-check': 'confirmed' }, payload: { columnId: 'doing' } });
    expect(res.statusCode).toBe(200);
    expect(recorded).toEqual([['ACME-12', 'RIG-3']]);
  });

  it('an older app (no header): moved and recorded — nothing stops working', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/w/move', headers: auth, payload: { columnId: 'doing' } });
    expect(res.statusCode).toBe(200);
    expect(recorded).toHaveLength(1);
  });

  it('an offline replay is never asked, even if it carries the header', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/w/move', headers: { ...auth, 'x-start-check': 'ask', 'x-offline-change': '1' }, payload: { columnId: 'doing' } });
    expect(res.statusCode).toBe(200);
    expect(recorded).toHaveLength(1);
  });
});

describe('PUT /tasks/:id with a status change', () => {
  it('asked: the same 409', async () => {
    const res = await app.inject({ method: 'PUT', url: '/api/v1/tasks/w', headers: { ...auth, 'x-start-check': 'ask' }, payload: { columnId: 'doing' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.hidden).toBe(1);
  });
});

describe('GET /tasks/:id/earlier', () => {
  it('lists the unfinished earlier tasks the caller may open, and counts the rest', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/tasks/w/earlier', headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.hidden).toBe(1);
    expect(res.json().data.tasks.map((t: { key: string }) => t.key)).toEqual(['ACME-12']);
  });
});
