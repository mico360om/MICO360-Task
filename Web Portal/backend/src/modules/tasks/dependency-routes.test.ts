import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../../app';
import { createDependencyService } from './dependency-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { DependencyEdge, DependencyRepository } from './dependency-repository';
import type { TaskLookup } from './assignee-repository';

function inMemory() {
  const edges = new Map<string, DependencyEdge>();
  let seq = 0;
  const key = (t: string, d: string) => `${t}->${d}`;
  const repo: DependencyRepository = {
    async add(taskId, dependsOnTaskId) {
      const e = { id: `e${seq++}`, taskId, dependsOnTaskId };
      edges.set(key(taskId, dependsOnTaskId), e);
      return e;
    },
    async remove(taskId, dependsOnTaskId) { edges.delete(key(taskId, dependsOnTaskId)); },
    async exists(taskId, dependsOnTaskId) { return edges.has(key(taskId, dependsOnTaskId)); },
    async dependsOn(taskId) { return [...edges.values()].filter((e) => e.taskId === taskId).map((e) => e.dependsOnTaskId); },
    async blocks(taskId) { return [...edges.values()].filter((e) => e.dependsOnTaskId === taskId).map((e) => e.taskId); },
  };
  const taskLookup: TaskLookup = { async exists(id) { return ['t1', 't2', 't3'].includes(id); } };
  return { repo, taskLookup };
}

const tokenService = createTokenService({
  accessSecret: 'dep-access',
  refreshSecret: 'dep-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});

async function makeApp(extra: Partial<Parameters<typeof buildApp>[0]> = {}) {
  const dependencyService = createDependencyService(inMemory());
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  return buildApp({ authService, tokenService, dependencyService, ...extra });
}
async function token(id: string) {
  return (await tokenService.issueTokens({ id, roles: ['EMPLOYEE'] })).accessToken;
}

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  app = await makeApp();
});

describe('Dependency routes', () => {
  it('records added and removed blockers (task timeline), and nothing for a refused loop', async () => {
    const events: unknown[] = [];
    const a = await makeApp({ recordTaskActivity: async (e) => { events.push(e); } });
    const headers = { authorization: `Bearer ${await token('u1')}` };
    await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers, payload: { dependsOnTaskId: 't2' } });
    const loop = await a.inject({ method: 'POST', url: '/api/v1/tasks/t2/dependencies', headers, payload: { dependsOnTaskId: 't1' } });
    expect(loop.statusCode).toBe(409);
    await a.inject({ method: 'DELETE', url: '/api/v1/tasks/t1/dependencies/t2', headers });
    expect(events).toEqual([
      { taskId: 't1', userId: 'u1', action: 'BLOCKER_ADDED', meta: { dependsOnTaskId: 't2' } },
      { taskId: 't1', userId: 'u1', action: 'BLOCKER_REMOVED', meta: { dependsOnTaskId: 't2' } },
    ]);
  });

  it('adds a dependency (201) and lists it both ways', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/t1/dependencies',
      headers: { authorization: `Bearer ${await token('u1')}` },
      payload: { dependsOnTaskId: 't2' },
    });
    expect(res.statusCode).toBe(201);

    const list = await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${await token('u1')}` } });
    expect(list.json().data.blockedBy).toEqual(['t2']);
    const other = await app.inject({ method: 'GET', url: '/api/v1/tasks/t2/dependencies', headers: { authorization: `Bearer ${await token('u1')}` } });
    expect(other.json().data.blocks).toEqual(['t1']);
  });

  it('rejects a circular dependency (409)', async () => {
    const tok = await token('u1');
    await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${tok}` }, payload: { dependsOnTaskId: 't2' } });
    const res = await app.inject({ method: 'POST', url: '/api/v1/tasks/t2/dependencies', headers: { authorization: `Bearer ${tok}` }, payload: { dependsOnTaskId: 't1' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('DEPENDENCY_CYCLE');
  });

  it('removes a dependency (204)', async () => {
    const tok = await token('u1');
    await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${tok}` }, payload: { dependsOnTaskId: 't2' } });
    const del = await app.inject({ method: 'DELETE', url: '/api/v1/tasks/t1/dependencies/t2', headers: { authorization: `Bearer ${tok}` } });
    expect(del.statusCode).toBe(204);
  });

  it('rejects unauthenticated access (401)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies' });
    expect(res.statusCode).toBe(401);
  });
});

describe('Dependency routes — both ends must be visible', () => {
  // u1 can see t1 and t2; t3 lives in a project u1 is not in.
  const visible = new Set(['t1', 't2']);
  const projectAccess = {
    async canViewProject() { return true; },
    async canViewTask(userId: string, roles: string[], taskId: string) { return roles.includes('ADMIN') || visible.has(taskId); },
    async canViewColumn() { return true; },
    async accessibleProjectIds() { return null; },
  };
  async function build() {
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    return buildApp({ authService, tokenService, dependencyService: createDependencyService(inMemory()), projectAccess });
  }

  it('404s linking to a task the caller cannot see (no existence leak)', async () => {
    const a = await build();
    const res = await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${await token('u1')}` }, payload: { dependsOnTaskId: 't3' } });
    expect(res.statusCode).toBe(404);
  });

  it('leaves hidden tasks out of the dependency lists', async () => {
    const a = await build();
    const admin = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'admin', roles: ['ADMIN'] })).accessToken}` };
    await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: admin, payload: { dependsOnTaskId: 't2' } });
    await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: admin, payload: { dependsOnTaskId: 't3' } });
    const res = await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${await token('u1')}` } });
    expect(res.json().data.blockedBy).toEqual(['t2']);
    const asAdmin = await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies', headers: admin });
    expect(asAdmin.json().data.blockedBy.sort()).toEqual(['t2', 't3']);
  });
});

// Speed (Dec 2026, audit fix 2): the task panel named its linked tasks from the whole project's task list (2.9 MB on a
// big project, every time a task was opened). The dependency answer now carries each linked task's key, title and
// status itself — only the ones the caller may open; the others are counted, never named.
describe('Dependency routes — linked tasks come with their key, title and status', () => {
  const visible = new Set(['t1', 't2']);
  const projectAccess = {
    async canViewProject() { return true; },
    async canViewTask(userId: string, roles: string[], taskId: string) { return roles.includes('ADMIN') || visible.has(taskId); },
    async canViewColumn() { return true; },
    async accessibleProjectIds() { return null; },
  };
  const REFS: Record<string, { id: string; key: string; title: string; statusName: string | null; statusCategory: string | null; done: boolean; archived: boolean }> = {
    t2: { id: 't2', key: 'ACME-2', title: 'Pour the slab', statusName: 'Doing', statusCategory: 'IN_PROGRESS', done: false, archived: false },
    t3: { id: 't3', key: 'HID-3', title: 'Secret', statusName: 'Done', statusCategory: 'DONE', done: true, archived: false },
  };
  const asked: string[][] = [];
  async function build() {
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    return buildApp({
      authService,
      tokenService,
      dependencyService: createDependencyService(inMemory()),
      projectAccess,
      linkedTaskRefs: async (ids: string[]) => { asked.push([...ids]); return ids.map((id) => REFS[id]).filter((r): r is NonNullable<typeof r> => !!r); },
    });
  }

  it('names the visible linked tasks and only counts the hidden ones', async () => {
    const a = await build();
    const admin = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'admin', roles: ['ADMIN'] })).accessToken}` };
    await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: admin, payload: { dependsOnTaskId: 't2' } });
    await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/dependencies', headers: admin, payload: { dependsOnTaskId: 't3' } });
    asked.length = 0;
    const res = await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${await token('u1')}` } });
    const data = res.json().data;
    expect(data.blockedBy).toEqual(['t2']);
    expect(data.refs).toEqual([REFS.t2]);
    expect(data.hidden).toEqual({ blockedBy: 1, blocks: 0 });
    // The hidden task is never read for its name.
    expect(asked).toEqual([['t2']]);
    expect(JSON.stringify(data)).not.toContain('Secret');
    const asAdmin = (await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies', headers: admin })).json().data;
    expect(asAdmin.refs.map((r: { id: string }) => r.id).sort()).toEqual(['t2', 't3']);
    expect(asAdmin.hidden).toEqual({ blockedBy: 0, blocks: 0 });
    // The other way round: t2 is blocking t1, which u1 may open.
    const t2 = (await a.inject({ method: 'GET', url: '/api/v1/tasks/t2/dependencies', headers: { authorization: `Bearer ${await token('u1')}` } })).json().data;
    expect(t2.blocks).toEqual(['t1']);
    expect(t2.hidden).toEqual({ blockedBy: 0, blocks: 0 });
  });

  it('without the reader (old wiring) the answer is as before plus empty refs', async () => {
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const a = await buildApp({ authService, tokenService, dependencyService: createDependencyService(inMemory()), projectAccess });
    const res = await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/dependencies', headers: { authorization: `Bearer ${await token('u1')}` } });
    expect(res.json().data).toEqual({ blockedBy: [], blocks: [], refs: [], hidden: { blockedBy: 0, blocks: 0 } });
  });
});
