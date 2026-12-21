import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { IMPERSONATION_BLOCKED } from '../auth/impersonation';
import { ARCHIVE_REFUSED } from '../companies/archive-guard';
import type { TaskService } from '../tasks/task-service';
import type { Stars } from './stars';

// Starred items (21 Dec 2026): the routes' own work — who may call them, and the task list's "Starred" filter.
const tokenService = createTokenService({
  accessSecret: 'star-access',
  refreshSecret: 'star-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

let calls: unknown[][] = [];
let listed: Record<string, unknown>[] = [];
/** Whose stars: each person's own. */
const STARS: Record<string, string[]> = { sara: ['t1', 't3'], omar: [] };

async function makeApp() {
  calls = [];
  listed = [];
  const log = (name: string, result: unknown) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    return result;
  };
  const stars = {
    list: log('list', { items: [], total: 0, nextCursor: null, counts: { projects: 0, tasks: 0 }, otherCompanies: 0 }),
    ids: log('ids', { projects: ['p1'], tasks: ['t1'] }),
    taskIds: async (v: { id: string }) => STARS[v.id] ?? [],
    star: log('star', undefined),
    unstar: log('unstar', undefined),
  } as unknown as Stars;
  const all = ['t1', 't2', 't3'].map((id) => ({ id, projectId: 'p1', title: `Pump ${id}`, position: 0, priority: 'NORMAL', createdAt: new Date() }));
  const taskService = {
    timeZone: 'Asia/Muscat',
    async listTasks(filter: { ids?: string[] }) {
      listed.push({ ...filter });
      return filter.ids ? all.filter((t) => filter.ids!.includes(t.id)) : all;
    },
    async listTasksPage(filter: { ids?: string[] }, page: { skip: number; take?: number }) {
      listed.push({ ...filter, page });
      const rows = filter.ids ? all.filter((t) => filter.ids!.includes(t.id)) : all;
      return { rows: rows.slice(page.skip, page.skip + (page.take ?? rows.length)), total: rows.length };
    },
  } as unknown as TaskService;
  return buildApp({ authService, tokenService, stars, taskService });
}
let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  app = await makeApp();
});
const get = async (url: string, id = 'sara', roles?: string[]) => app.inject({ method: 'GET', url: `/api/v1${url}`, headers: await bearer(id, roles) });

describe('/starred', () => {
  it('stars and unstars one project or task, for the caller', async () => {
    const send = async (method: 'PUT' | 'DELETE', url: string) => app.inject({ method, url: `/api/v1${url}`, headers: await bearer('sara') });
    expect((await send('PUT', '/starred/tasks/t1')).json()).toEqual({ data: { starred: true } });
    expect((await send('DELETE', '/starred/projects/p1')).json()).toEqual({ data: { starred: false } });
    const me = { id: 'sara', roles: ['EMPLOYEE'] };
    expect(calls).toEqual([['star', me, 'task', 't1'], ['unstar', me, 'project', 'p1']]);
  });

  it('reads the ids and one tab’s page; a kind it doesn’t know is refused', async () => {
    expect((await get('/starred/ids')).json()).toEqual({ data: { projects: ['p1'], tasks: ['t1'] } });
    expect((await get('/starred?type=project&q=contoso')).statusCode).toBe(200);
    expect(calls.at(-1)).toEqual(['list', { id: 'sara', roles: ['EMPLOYEE'] }, { type: 'project', q: 'contoso', pick: null }]);
    expect((await get('/starred?type=meeting')).statusCode).toBe(400);
  });

  it('is for signed-in staff: no session 401, a client account 403', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/starred/ids' })).statusCode).toBe(401);
    expect((await get('/starred/ids', 'cli', ['CLIENT'])).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/starred/tasks/t1', headers: await bearer('cli', ['CLIENT']) })).statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('can’t be changed while signed in as someone, nor in an archived project', () => {
    for (const key of ['PUT /starred/projects/:id', 'DELETE /starred/projects/:id', 'PUT /starred/tasks/:id', 'DELETE /starred/tasks/:id']) {
      expect(IMPERSONATION_BLOCKED.has(key), key).toBe(true);
      expect(ARCHIVE_REFUSED[key], key).toBe(key.includes('tasks') ? 'task' : 'project');
    }
    expect(IMPERSONATION_BLOCKED.has('GET /starred/ids')).toBe(false);
  });
});

describe('GET /tasks?starred=true', () => {
  it('the caller’s own starred tasks, with the page and total of the filter', async () => {
    const page = (await get('/tasks?starred=true&limit=1')).json();
    expect(page.data.map((t: { id: string }) => t.id)).toEqual(['t1']);
    expect(page.meta).toMatchObject({ total: 2, offset: 0, limit: 1 });
    expect(listed.at(-1)).toMatchObject({ ids: ['t1', 't3'] });
    // With a filter only memory can judge, and for someone with no stars.
    expect((await get('/tasks?starred=true&q=pump%20t3')).json().data.map((t: { id: string }) => t.id)).toEqual(['t3']);
    expect((await get('/tasks?starred=true', 'omar')).json().data).toEqual([]);
    // Without it, nothing changes: no star is read and no row says one.
    const plain = (await get('/tasks')).json().data;
    expect(plain).toHaveLength(3);
    expect(listed.at(-1)).not.toHaveProperty('ids');
    expect(JSON.stringify(plain)).not.toMatch(/star(red|s)/i);
  });
});
