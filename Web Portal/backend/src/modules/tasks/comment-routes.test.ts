import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../../app';
import { createCommentService } from './comment-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { CommentRecord, CommentRepository } from './comment-repository';
import type { TaskLookup } from './assignee-repository';
import type { TaskService } from './task-service';
import { ClientIdTakenError } from '../offline/client-id';

function inMemory() {
  const rows = new Map<string, CommentRecord>();
  /** Offline app: "<user>:<client id>" → the comment made with it. */
  const clientIds = new Map<string, string>();
  let seq = 0;
  const repo: CommentRepository = {
    async create(taskId, userId, body, parentId, extra) {
      if (extra?.clientId && clientIds.has(`${userId}:${extra.clientId}`)) throw new ClientIdTakenError();
      const rec = { id: `c${seq++}`, taskId, userId, body, parentId: parentId ?? null, editedAt: null, createdAt: new Date() };
      rows.set(rec.id, rec);
      if (extra?.clientId) clientIds.set(`${userId}:${extra.clientId}`, rec.id);
      return rec;
    },
    async findByClientId(taskId, userId, clientId) {
      const id = clientIds.get(`${userId}:${clientId}`);
      const rec = id ? (rows.get(id) ?? null) : null;
      return rec && rec.taskId === taskId ? rec : null;
    },
    async findById(id) { return rows.get(id) ?? null; },
    async list(taskId) { return [...rows.values()].filter((c) => c.taskId === taskId); },
    async update(id, body) { const r = { ...rows.get(id)!, body, editedAt: new Date() }; rows.set(id, r); return r; },
    async delete(id) { rows.delete(id); },
  };
  const taskLookup: TaskLookup = { async exists(id) { return id === 't1'; } };
  return { repo, taskLookup };
}

const tokenService = createTokenService({
  accessSecret: 'cm-access',
  refreshSecret: 'cm-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});

const events: { projectId: string; event: string; payload: unknown }[] = [];

async function makeApp(extra: Partial<Parameters<typeof buildApp>[0]> = {}) {
  const commentService = createCommentService(inMemory());
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const taskService = { async getTask() { return { projectId: 'p1' }; } } as unknown as TaskService;
  return buildApp({
    authService,
    tokenService,
    commentService,
    taskService,
    onTaskEvent: (projectId, event, payload) => { events.push({ projectId, event, payload }); },
    ...extra,
  });
}
async function token(id: string) {
  return (await tokenService.issueTokens({ id, roles: ['EMPLOYEE'] })).accessToken;
}

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  events.length = 0;
  app = await makeApp();
});

describe('Comment routes', () => {
  it('records who commented (task timeline)', async () => {
    const recorded: unknown[] = [];
    const a = await makeApp({ recordTaskActivity: async (e) => { recorded.push(e); } });
    const res = await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers: { authorization: `Bearer ${await token('u1')}` }, payload: { body: 'Looks good' } });
    expect(recorded).toEqual([{ taskId: 't1', userId: 'u1', action: 'COMMENTED', meta: { commentId: res.json().data.id } }]);
  });

  it('adds a comment (201) and lists it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/t1/comments',
      headers: { authorization: `Bearer ${await token('u1')}` },
      payload: { body: 'Looks good @ada' },
    });
    expect(res.statusCode).toBe(201);
    const list = await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/comments', headers: { authorization: `Bearer ${await token('u1')}` } });
    expect(list.json().data).toHaveLength(1);
  });

  it('forbids a different user from editing a comment (403)', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/t1/comments',
      headers: { authorization: `Bearer ${await token('u1')}` },
      payload: { body: 'mine' },
    });
    const id = created.json().data.id;
    const res = await app.inject({
      method: 'PUT',
      url: `/api/v1/comments/${id}`,
      headers: { authorization: `Bearer ${await token('u2')}` },
      payload: { body: 'hacked' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects unauthenticated access (401)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/comments' });
    expect(res.statusCode).toBe(401);
  });

  it('broadcasts comment:created on add and comment:deleted on delete', async () => {
    const headers = { authorization: `Bearer ${await token('u1')}` };
    const created = await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers, payload: { body: 'hi' } });
    const id = created.json().data.id;
    await app.inject({ method: 'DELETE', url: `/api/v1/comments/${id}`, headers });

    const names = events.map((e) => e.event);
    expect(names).toContain('comment:created');
    expect(names).toContain('comment:deleted');
    expect(events.every((e) => e.projectId === 'p1')).toBe(true);
  });

  it('rejects a blank comment (400) and 404s an unknown comment', async () => {
    const headers = { authorization: `Bearer ${await token('u1')}` };
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers, payload: { body: '   ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/comments/ghost', headers, payload: { body: 'x' } })).statusCode).toBe(404);
  });
});

describe('Comment routes — authors who lost access to the task', () => {
  it('GET /tasks/:id/mentionable lists who can be mentioned, only to someone who can see the task', async () => {
    let canSee = true;
    const projectAccess = {
      async canViewProject() { return true; },
      async canViewTask() { return canSee; },
      async canViewColumn() { return true; },
      async accessibleProjectIds() { return null; },
    };
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const mem = inMemory();
    const people = [{ id: 'u2', username: 'flowa.main', firstName: 'Main', lastName: 'Flow', avatarUrl: null }];
    const commentService = createCommentService({ ...mem, repo: { ...mem.repo, async listMentionable() { return people; } } });
    const a = await buildApp({ authService, tokenService, commentService, projectAccess });
    const headers = { authorization: `Bearer ${await token('u1')}` };
    const ok = await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/mentionable', headers });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toEqual(people);
    canSee = false;
    expect((await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/mentionable', headers })).statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/mentionable' })).statusCode).toBe(401);
  });

  it('403s editing or deleting your own comment once you can no longer see its task', async () => {
    let canSee = true;
    const projectAccess = {
      async canViewProject() { return true; },
      async canViewTask() { return canSee; },
      async canViewColumn() { return true; },
      async accessibleProjectIds() { return null; },
    };
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const a = await buildApp({ authService, tokenService, commentService: createCommentService(inMemory()), projectAccess });
    const headers = { authorization: `Bearer ${await token('u1')}` };
    const id = (await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers, payload: { body: 'mine' } })).json().data.id;
    canSee = false; // e.g. removed from the project
    expect((await a.inject({ method: 'PUT', url: `/api/v1/comments/${id}`, headers, payload: { body: 'edited' } })).statusCode).toBe(403);
    expect((await a.inject({ method: 'DELETE', url: `/api/v1/comments/${id}`, headers })).statusCode).toBe(403);
  });
});

describe('Comment routes — offline (clashes and repeated sends)', () => {
  const names = async (ids: string[]) => new Map(ids.map((id) => [id, id === 'u1' ? 'Khurram' : 'Mariam Said']));
  async function offlineApp() {
    const a = await makeApp({ namesOfUsers: names });
    const headers = { authorization: `Bearer ${await token('u1')}` };
    return { a, headers };
  }

  it('comment edit clashes when edited since', async () => {
    const { a, headers } = await offlineApp();
    const id = (await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers, payload: { body: 'Pump checked' } })).json().data.id;
    // Edited on the laptop meanwhile …
    await a.inject({ method: 'PUT', url: `/api/v1/comments/${id}`, headers, payload: { body: 'Pump checked, seal replaced' } });
    // … then the phone's offline edit of what it saw arrives.
    const res = await a.inject({ method: 'PUT', url: `/api/v1/comments/${id}`, headers, payload: { body: 'Pump checked twice', base: { body: 'Pump checked' } } });
    expect(res.statusCode).toBe(409);
    const error = res.json().error;
    expect(error).toMatchObject({ code: 'EDIT_CONFLICT', applied: [], clashes: [{ field: 'body', mine: 'Pump checked twice', theirs: 'Pump checked, seal replaced', changedBy: { id: 'u1', name: 'Khurram' } }] });
    expect(typeof error.clashes[0].changedAt).toBe('string');
    const list = await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/comments', headers });
    expect(list.json().data[0].body).toBe('Pump checked, seal replaced');
  });

  it('an offline edit of a comment nobody changed is saved', async () => {
    const { a, headers } = await offlineApp();
    const id = (await a.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers, payload: { body: 'Pump checked' } })).json().data.id;
    const res = await a.inject({ method: 'PUT', url: `/api/v1/comments/${id}`, headers, payload: { body: 'Pump checked twice', base: { body: 'Pump checked' } } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.body).toBe('Pump checked twice');
  });

  it('repeat create with same clientId returns first row (201 → 200, same id)', async () => {
    const { a, headers } = await offlineApp();
    const send = () => a.inject({ method: 'POST', url: '/api/v1/tasks/t1/comments', headers: { ...headers, 'x-client-id': 'tmp-c1' }, payload: { body: 'Made offline' } });
    const first = await send();
    const again = await send();
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect((await a.inject({ method: 'GET', url: '/api/v1/tasks/t1/comments', headers })).json().data).toHaveLength(1);
  });
});
