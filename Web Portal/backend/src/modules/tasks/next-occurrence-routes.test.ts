import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { noteNextOccurrence, type NextOccurrence } from './next-occurrence';
import type { TaskRecord } from './task-repository';
import type { TaskService } from './task-service';

/**
 * 16 Dec 2026: the answer of a move, an edit, an approval and a bulk change carries the next copy of a repeating
 * task the change made (`nextOccurrence`, a new field — the task is still `data`), null when none was made.
 */
const tokenService = createTokenService({
  accessSecret: 'recur-access',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshSecret: 'recur-refresh',
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

const NOW = new Date('2026-12-16T06:00:00Z');
const TASK = { id: 't1', key: 'OPS-17', title: 'Weekly rig check', projectId: 'p1', columnId: 'done', version: 3, completedAt: NOW } as unknown as TaskRecord;
const COPY: NextOccurrence = { id: 'c1', key: 'OPS-18', title: 'Weekly rig check', dueDate: '2026-12-23T00:00:00.000Z', startDate: '2026-12-16T06:00:00.000Z', projectId: 'p1' };

/** A task service whose changes make a copy when `makes` says so (as the status effects would). */
function fakeService(makes: { copy: boolean }) {
  const change = async () => {
    await Promise.resolve();
    if (makes.copy) noteNextOccurrence('c1');
    return TASK;
  };
  return {
    getTask: vi.fn(async () => TASK),
    moveTask: vi.fn(change),
    updateTask: vi.fn(change),
    updateTaskWithBase: vi.fn(async () => ({ task: await change(), clashes: [], applied: ['columnId'] })),
    approveTask: vi.fn(change),
    sendBackTask: vi.fn(async () => TASK),
  } as unknown as TaskService;
}

async function make(makes: { copy: boolean }, load: ((ids: string[]) => Promise<NextOccurrence[]>) | null = async (ids) => ids.map(() => COPY)) {
  const taskService = fakeService(makes);
  const bulk = {
    run: vi.fn(async () => {
      if (makes.copy) noteNextOccurrence('c1');
      return { bulkId: 'b1', done: ['t1'], failed: [] };
    }),
    undo: vi.fn(async () => ({ undone: [] })),
  };
  const app = await buildApp({
    authService,
    tokenService,
    taskService,
    approvalSource: { list: async () => [], canApproveAny: async () => true, details: async () => ({}) } as never,
    taskBulkService: bulk as never,
    ...(load ? { nextOccurrences: load } : {}),
  });
  const headers = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'u1', roles: ['ADMIN'] })).accessToken}` };
  return { app, headers };
}

describe('nextOccurrence in the answers', () => {
  it('a move into Done that made the next copy answers it beside the task', async () => {
    const { app, headers } = await make({ copy: true });
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/t1/move', headers, payload: { columnId: 'done' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: expect.objectContaining({ id: 't1', key: 'OPS-17' }), nextOccurrence: COPY });
  });

  it('a move that made none answers null (the field is always there)', async () => {
    const { app, headers } = await make({ copy: false });
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/t1/move', headers, payload: { columnId: 'done' } });
    expect(res.json().nextOccurrence).toBeNull();
    expect(res.json().data.id).toBe('t1');
  });

  it('an edit (the task panel’s status, a tick on My Tasks) and an offline edit with a base answer it too', async () => {
    const { app, headers } = await make({ copy: true });
    const put = await app.inject({ method: 'PUT', url: '/api/v1/tasks/t1', headers, payload: { columnId: 'done' } });
    expect(put.json().nextOccurrence).toEqual(COPY);
    const based = await app.inject({ method: 'PUT', url: '/api/v1/tasks/t1', headers, payload: { columnId: 'done', base: { columnId: 'c1' } } });
    expect(based.json().nextOccurrence).toEqual(COPY);
  });

  it('an approval that finishes it answers it', async () => {
    const { app, headers } = await make({ copy: true });
    const res = await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/approve', headers, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().nextOccurrence).toEqual(COPY);
  });

  it('a bulk change answers every copy it made (nextOccurrences in its result)', async () => {
    const { app, headers } = await make({ copy: true });
    const res = await app.inject({ method: 'POST', url: '/api/v1/tasks/bulk', headers, payload: { taskIds: ['t1'], action: { type: 'status', status: 'DONE' } } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(expect.objectContaining({ bulkId: 'b1', nextOccurrences: [COPY] }));
  });

  it('without a loader (an older wiring): null, never an error', async () => {
    const { app, headers } = await make({ copy: true }, null);
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/tasks/t1/move', headers, payload: { columnId: 'done' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().nextOccurrence).toBeNull();
  });
});
