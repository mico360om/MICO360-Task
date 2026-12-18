import { describe, it, expect, beforeEach } from 'vitest';
import { createTaskService } from './task-service';
import type { ColumnInfo, TaskRecord, TaskRepository, ProjectLookup } from './task-repository';
import { StartEarlyError, type EarlierTask } from './start-early';

const COLUMNS: Record<string, ColumnInfo> = {
  back: { id: 'back', projectId: 'p1', category: 'BACKLOG' },
  todo: { id: 'todo', projectId: 'p1', category: 'TODO' },
  doing: { id: 'doing', projectId: 'p1', category: 'IN_PROGRESS' },
  blk: { id: 'blk', projectId: 'p1', category: 'BLOCKED' },
  rev: { id: 'rev', projectId: 'p1', category: 'REVIEW' },
  done: { id: 'done', projectId: 'p1', category: 'DONE' },
};

function setup(unfinished: EarlierTask[]) {
  const rows = new Map<string, TaskRecord>();
  const withCategory = (t: TaskRecord): TaskRecord => ({ ...t, columnCategory: COLUMNS[t.columnId]?.category ?? null });
  const tasks = {
    async findById(id: string) {
      const t = rows.get(id);
      return t ? withCategory(t) : null;
    },
    async update(id: string, patch: Partial<TaskRecord>) {
      const cur = rows.get(id)!;
      const next = { ...cur, ...patch, version: cur.version + 1 } as TaskRecord;
      rows.set(id, next);
      return withCategory(next);
    },
    async findColumn(id: string) {
      return COLUMNS[id] ?? null;
    },
  } as unknown as TaskRepository;
  const projects: ProjectLookup = { async getCodeById() { return 'ACME'; }, async getTaskSettings() { return { defaultDueToday: false }; } };
  const early: { taskId: string; keys: string[]; actorId?: string }[] = [];
  const asked: string[] = [];
  const add = (id: string, columnId: string, extra: Partial<TaskRecord> = {}) =>
    rows.set(id, { id, key: `ACME-${id}`, title: id, description: null, projectId: 'p1', columnId, position: 0, priority: 'NORMAL', startDate: null, dueDate: null, estimatedHours: null, actualHours: null, progress: 0, createdById: 'u1', completedAt: null, recurrenceRule: null, recurrenceParentId: null, version: 0, createdAt: new Date(), updatedAt: new Date(), ...extra } as TaskRecord);
  const svc = (approvals?: Parameters<typeof createTaskService>[0]['approvals']) =>
    createTaskService({
      tasks,
      projects,
      timeZone: 'Asia/Muscat',
      approvals,
      earlier: { unfinished: async (taskId) => { asked.push(taskId); return unfinished; } },
      onStartedEarly: async (task, list, actorId) => { early.push({ taskId: task.id, keys: list.map((e) => e.key), actorId }); },
    });
  return { rows, add, svc, early, asked };
}

const blocker = (key: string): EarlierTask => ({ id: key, key, title: `Earlier ${key}`, projectId: 'p1', status: 'To Do', category: 'TODO', dueDate: null, assignees: [] });

let s: ReturnType<typeof setup>;
beforeEach(() => {
  s = setup([blocker('ACME-12'), blocker('ACME-14')]);
  s.add('w', 'todo');
});

describe('starting a task whose earlier tasks aren’t finished (warn only)', () => {
  it('asked (the website): 409 with the list, and nothing is saved', async () => {
    const err = await s.svc().moveTask('w', 'doing', undefined, 'u1', { startCheck: 'ask' }).catch((e) => e);
    expect(err).toBeInstanceOf(StartEarlyError);
    expect((err as StartEarlyError).earlier.map((e) => e.key)).toEqual(['ACME-12', 'ACME-14']);
    expect(s.rows.get('w')!.columnId).toBe('todo');
    expect(s.early).toEqual([]);
  });

  it('confirmed (Start anyway): saved, and recorded once', async () => {
    const t = await s.svc().moveTask('w', 'doing', undefined, 'u1', { startCheck: 'confirmed' });
    expect(t.columnId).toBe('doing');
    expect(s.early).toEqual([{ taskId: 'w', keys: ['ACME-12', 'ACME-14'], actorId: 'u1' }]);
  });

  it('not asked (an older app, a rule, an offline replay): saved and recorded', async () => {
    const t = await s.svc().moveTask('w', 'done', undefined, 'u1');
    expect(t.columnId).toBe('done');
    expect(s.early).toHaveLength(1);
  });

  it('an edit that changes the status is checked the same way', async () => {
    await expect(s.svc().updateTask('w', { columnId: 'doing' }, undefined, 'one', 'u1', { startCheck: 'ask' })).rejects.toBeInstanceOf(StartEarlyError);
    const t = await s.svc().updateTask('w', { columnId: 'doing', title: 'Go' }, undefined, 'one', 'u1', { startCheck: 'confirmed' });
    expect(t).toMatchObject({ columnId: 'doing', title: 'Go' });
    expect(s.early).toHaveLength(1);
  });

  it('an edit that leaves the status alone is never checked', async () => {
    await s.svc().updateTask('w', { title: 'New name' }, undefined, 'one', 'u1', { startCheck: 'ask' });
    expect(s.asked).toEqual([]);
  });

  it('moving to Blocked, or between not-started stages, is not a start', async () => {
    s.add('w2', 'back');
    await s.svc().moveTask('w', 'blk', undefined, 'u1', { startCheck: 'ask' });
    await s.svc().moveTask('w2', 'todo', undefined, 'u1', { startCheck: 'ask' });
    expect(s.asked).toEqual([]);
    expect(s.early).toEqual([]);
  });

  it('a task already under way is not checked again', async () => {
    s.add('w3', 'doing');
    await s.svc().moveTask('w3', 'done', undefined, 'u1', { startCheck: 'ask' });
    expect(s.asked).toEqual([]);
  });

  it('nothing unfinished: no warning, no activity line', async () => {
    const clear = setup([]);
    clear.add('w', 'todo');
    await clear.svc().moveTask('w', 'doing', undefined, 'u1', { startCheck: 'ask' });
    expect(clear.early).toEqual([]);
  });

  it('finished by someone who can’t approve, it waits in Review — still a start, still asked', async () => {
    s.add('ap', 'todo', { needsApproval: true } as Partial<TaskRecord>);
    const approvals = { canApprove: async () => false, columnsOf: async () => Object.values(COLUMNS).map((c, i) => ({ id: c.id, category: c.category, position: i, enabled: true })) };
    await expect(s.svc(approvals).moveTask('ap', 'done', undefined, 'u1', { startCheck: 'ask' })).rejects.toBeInstanceOf(StartEarlyError);
    const t = await s.svc(approvals).moveTask('ap', 'done', undefined, 'u1', { startCheck: 'confirmed' });
    expect(t.columnId).toBe('rev');
    expect(s.early).toHaveLength(1);
  });
});
