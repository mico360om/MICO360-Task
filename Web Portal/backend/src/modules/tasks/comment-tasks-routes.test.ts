import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createCommentService } from './comment-service';
import type { TaskService } from './task-service';
import type { TaskRecord } from './task-repository';
import type { CommentRepository } from './comment-repository';
import type { ProjectAccess } from '../projects/project-access';
import type { CommentTaskLinks } from './comment-tasks';

// Comment to task (25 Dec 2026): "Make a task" under a comment. The routes over fakes; the real database is in
// tests/integration/comment-to-task.test.ts.
const NOW = new Date('2026-12-25T06:00:00Z');
const tokenService = createTokenService({
  accessSecret: 'ctt-access',
  refreshSecret: 'ctt-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id = 'omar', roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const task = (id: string, key: string, projectId = 'p1') => ({ id, key, title: key, projectId, columnCategory: 'TODO', createdById: 'omar', recurrenceRule: null, recurrenceParentId: null, createdAt: NOW, updatedAt: NOW, formerKeys: [] }) as unknown as TaskRecord;

// c1 is on t1 (project p1); c-hidden on a task Omar can't open; c-other on a task of project p2.
const SOURCES: Record<string, { id: string; taskId: string; taskKey: string; projectId: string }> = {
  c1: { id: 'c1', taskId: 't1', taskKey: 'ACME-1', projectId: 'p1' },
  'c-hidden': { id: 'c-hidden', taskId: 'secret', taskKey: 'SEC-9', projectId: 'p1' },
  'c-other': { id: 'c-other', taskId: 't3', taskKey: 'CON-3', projectId: 'p2' },
};
let created: Record<string, unknown>[];
let recorded: { taskId: string; userId?: string; action: string; meta?: Record<string, unknown> }[];
let events: { projectId: string; event: string; payload: unknown }[];

const links: CommentTaskLinks = {
  async source(id) { return SOURCES[id] ?? null; },
  async origin(taskId) {
    if (taskId === 'made') return { id: 't1', key: 'ACME-1', commentId: 'c1' };
    if (taskId === 'made-hidden') return { id: 'secret', key: 'SEC-9', commentId: 'c-hidden' };
    return null;
  },
  async made(taskId) {
    return taskId === 't1' ? [{ commentId: 'c1', id: 'made', key: 'ACME-7' }, { commentId: 'c1', id: 'secret', key: 'SEC-9' }, { commentId: 'c1', id: 'made2', key: 'ACME-8' }, { commentId: 'c2', id: 'secret', key: 'SEC-9' }] : [];
  },
};

function makeApp() {
  created = [];
  recorded = [];
  events = [];
  const taskService = {
    async getTask(id: string) { return task(id, id === 't1' ? 'ACME-1' : 'ACME-7'); },
    async createTask(t: Record<string, unknown>) { created.push(t); return task('new', 'ACME-9', t.projectId as string); },
  } as unknown as TaskService;
  const comments: CommentRepository = {
    async list() { return ['c1', 'c2', 'c3'].map((id) => ({ id, taskId: 't1', userId: 'sara', body: 'Check the pump', parentId: null, editedAt: null, createdAt: NOW })); },
  } as unknown as CommentRepository;
  const projectAccess = {
    async canViewTask(_u: string, _r: string[], id: string) { return id !== 'secret'; },
    async canViewProject() { return true; },
    async canViewColumn() { return true; },
    async accessibleProjectIds() { return ['p1', 'p2']; },
  } as unknown as ProjectAccess;
  return buildApp({
    authService,
    tokenService,
    taskService,
    projectAccess,
    commentService: createCommentService({ repo: comments, taskLookup: { async exists() { return true; } } }),
    commentTasks: links,
    recordTaskActivity: async (e) => { recorded.push(e as never); },
    onTaskEvent: (projectId, event, payload) => { events.push({ projectId, event, payload }); },
  });
}
let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => { app = await makeApp(); });
const post = async (body: Record<string, unknown>, roles?: string[]) => app.inject({ method: 'POST', url: '/api/v1/tasks', headers: await bearer('omar', roles), payload: { columnId: 'col1', ...body } });

describe('POST /tasks with the comment it is made from', () => {
  it('ties the task to the comment, writes a line in both histories and refreshes the comment’s open panels', async () => {
    const res = await post({ title: 'Check the pump', projectId: 'p1', sourceCommentId: 'c1' });
    expect(res.statusCode, res.body).toBe(201);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ title: 'Check the pump', sourceCommentId: 'c1' });
    expect(recorded.filter((r) => /COMMENT/.test(r.action))).toEqual([
      { taskId: 'new', userId: 'omar', action: 'FROM_COMMENT', meta: { fromTaskId: 't1', fromKey: 'ACME-1', commentId: 'c1' } },
      { taskId: 't1', userId: 'omar', action: 'COMMENT_TO_TASK', meta: { madeTaskId: 'new', madeKey: 'ACME-9', commentId: 'c1' } },
    ]);
    expect(events.filter((e) => e.event === 'comment:updated')).toEqual([{ projectId: 'p1', event: 'comment:updated', payload: { taskId: 't1', id: 'c1' } }]);
  });

  it('a comment that is gone and one on a task the person can’t open answer the same, and nothing is made', async () => {
    const gone = await post({ title: 'x', projectId: 'p1', sourceCommentId: 'nope' });
    const hidden = await post({ title: 'x', projectId: 'p1', sourceCommentId: 'c-hidden' });
    expect([gone.statusCode, hidden.statusCode]).toEqual([400, 400]);
    expect(gone.json().error).toMatchObject({ code: 'SOURCE_COMMENT', message: 'The comment was deleted, or you can’t open it any more.' });
    expect(hidden.json().error).toEqual(gone.json().error);
    expect(hidden.body).not.toContain('SEC-9');
    expect(created).toEqual([]);
    expect(recorded).toEqual([]);
  });

  it('a comment of another project is refused', async () => {
    const res = await post({ title: 'x', projectId: 'p1', sourceCommentId: 'c-other' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('The comment is in another project, so the new task can’t be linked to it.');
    expect(created).toEqual([]);
  });

  it('any other new task is as before: no link, no extra line', async () => {
    expect((await post({ title: 'Plain', projectId: 'p1' })).statusCode).toBe(201);
    expect(created[0]).not.toHaveProperty('sourceCommentId');
    expect(recorded.filter((r) => /COMMENT/.test(r.action))).toEqual([]);
    expect(events.filter((e) => e.event === 'comment:updated')).toEqual([]);
  });

  it('a client account can’t', async () => {
    expect((await post({ title: 'x', projectId: 'p1', sourceCommentId: 'c1' }, ['CLIENT'])).statusCode).toBe(403);
    expect(created).toEqual([]);
  });
});

describe('the links both ways', () => {
  it('each comment names the tasks made from it that the reader can open, and no other', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/comments', headers: await bearer() });
    const [c1, c2, c3] = res.json().data;
    expect(c1.tasks).toEqual([{ id: 'made', key: 'ACME-7' }, { id: 'made2', key: 'ACME-8' }]);
    expect(c2).not.toHaveProperty('tasks');
    expect(c3).not.toHaveProperty('tasks');
    expect(res.body).not.toContain('SEC-9');
  });

  it('the task names the task its comment is on, only for whoever can open it', async () => {
    const get = async (id: string) => app.inject({ method: 'GET', url: `/api/v1/tasks/${id}`, headers: await bearer() });
    expect((await get('made')).json().data.fromComment).toEqual({ id: 't1', key: 'ACME-1', commentId: 'c1' });
    const hidden = await get('made-hidden');
    expect(hidden.json().data.fromComment).toBeNull();
    expect(hidden.body).not.toContain('SEC-9');
    expect((await get('t1')).json().data.fromComment).toBeNull();
  });
});
