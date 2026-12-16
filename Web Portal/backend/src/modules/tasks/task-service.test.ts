import { describe, it, expect, beforeEach } from 'vitest';
import { createTaskService } from './task-service';
import { TaskKeyConflictError, TaskVersionConflictError, type ColumnInfo, type CreateTaskData, type TaskRecord, type TaskRepository, type ProjectLookup } from './task-repository';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';

// Columns c1/c2/done belong to p1; x1 belongs to p2.
const COLUMNS: Record<string, ColumnInfo> = {
  c1: { id: 'c1', projectId: 'p1', category: 'TODO' },
  c2: { id: 'c2', projectId: 'p1', category: 'IN_PROGRESS' },
  done: { id: 'done', projectId: 'p1', category: 'DONE' },
  done2: { id: 'done2', projectId: 'p1', category: 'DONE' },
  x1: { id: 'x1', projectId: 'p2', category: 'TODO' },
};

function inMemory(projectCodes: Record<string, string>, dueTodayProjects: Set<string> = new Set()) {
  const rows = new Map<string, TaskRecord>();
  const takenKeys = new Set<string>();
  let seq = 0;
  const withCategory = (t: TaskRecord): TaskRecord => ({ ...t, columnCategory: COLUMNS[t.columnId]?.category ?? null });
  const tasks: TaskRepository = {
    async create(data: CreateTaskData) {
      if (takenKeys.has(data.key)) throw new TaskKeyConflictError(data.key);
      takenKeys.add(data.key);
      const now = new Date();
      const rec: TaskRecord = {
        id: `t${seq++}`,
        key: data.key,
        title: data.title,
        description: data.description ?? null,
        projectId: data.projectId,
        columnId: data.columnId,
        position: 0,
        priority: data.priority ?? 'NORMAL',
        startDate: data.startDate ?? null,
        dueDate: data.dueDate ?? null,
        estimatedHours: data.estimatedHours ?? null,
        actualHours: null,
        progress: data.progress ?? 0,
        createdById: data.createdById,
        completedAt: data.completedAt ?? null,
        boardDate: data.boardDate ?? null,
        recurrenceRule: data.recurrenceRule ?? null,
        recurrenceParentId: data.recurrenceParentId ?? null,
        version: 0,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(rec.id, rec);
      return withCategory(rec);
    },
    async findById(id) {
      const t = rows.get(id);
      return t ? withCategory(t) : null;
    },
    async list(filter) {
      return [...rows.values()].filter((t) => (filter.projectId ? t.projectId === filter.projectId : true) && (filter.columnId ? t.columnId === filter.columnId : true)).map(withCategory);
    },
    async update(id, patch) {
      const cur = rows.get(id)!;
      const updated = { ...cur, ...patch, version: cur.version + 1, updatedAt: new Date() };
      rows.set(id, updated);
      return withCategory(updated);
    },
    async softDelete(id) {
      rows.delete(id);
    },
    async updateSeries(seriesId, patch, opts = {}) {
      for (const [mid, row] of rows) {
        if (row.id !== seriesId && row.recurrenceParentId !== seriesId) continue;
        if (opts.excludeId === row.id) continue;
        if (opts.projectId && row.projectId !== opts.projectId) continue;
        if (opts.openOnly && (row.completedAt || COLUMNS[row.columnId]?.category === 'DONE')) continue;
        rows.set(mid, { ...row, ...patch, version: row.version + 1, updatedAt: new Date() });
      }
    },
    async softDeleteSeries(seriesId, _mark, opts = {}) {
      for (const [mid, row] of [...rows]) {
        if (opts.projectId && row.projectId !== opts.projectId) continue;
        if (row.id === seriesId || row.recurrenceParentId === seriesId) rows.delete(mid);
      }
    },
    async countByProject(projectId) {
      return [...rows.values()].filter((t) => t.projectId === projectId).length;
    },
    async findColumn(columnId) {
      return COLUMNS[columnId] ?? null;
    },
    async reorderInColumn(columnId, orderedIds) {
      orderedIds.forEach((id, index) => {
        const row = rows.get(id);
        if (row && row.columnId === columnId) rows.set(id, { ...row, position: index });
      });
    },
  };
  const projects: ProjectLookup = {
    async getCodeById(projectId) {
      return projectCodes[projectId] ?? null;
    },
    async getTaskSettings(projectId) {
      return projectCodes[projectId] ? { defaultDueToday: dueTodayProjects.has(projectId) } : null;
    },
  };
  return { tasks, projects, takenKeys, rows };
}

let mem: ReturnType<typeof inMemory>;
let svc: ReturnType<typeof createTaskService>;
beforeEach(() => {
  mem = inMemory({ p1: 'MICO', p2: 'RIG' });
  svc = createTaskService({ tasks: mem.tasks, projects: mem.projects, timeZone: 'Asia/Muscat' });
});

const base = { title: 'Prepare report', projectId: 'p1', columnId: 'c1', createdById: 'admin' };

describe('TaskService — deleting puts tasks in the Recycle Bin', () => {
  it('a delete says who, when and when it will be erased; one task alone has no batch', async () => {
    const at = new Date('2026-11-03T06:00:00Z');
    const marks: unknown[] = [];
    const tasks = { ...mem.tasks, async softDelete(id: string, mark?: unknown) { marks.push([id, mark]); } };
    const s = createTaskService({ tasks, projects: mem.projects, timeZone: 'Asia/Muscat', now: () => at });
    const t = await s.createTask(base);
    expect(await s.deleteTask(t.id, 'one', 'sara')).toEqual({ ids: [t.id], batchId: null });
    expect(marks).toEqual([[t.id, { by: 'sara', at, expiresAt: new Date('2027-01-02T20:00:00.000Z'), batchId: null }]]);
  });

  it('the entire series goes as one batch (they restore together), and says which tasks went', async () => {
    const seen: unknown[] = [];
    const tasks = { ...mem.tasks, async softDeleteSeries(seriesId: string, mark?: { batchId: string | null }) { seen.push([seriesId, mark?.batchId]); return ['a', 'b']; } };
    const s = createTaskService({ tasks, projects: mem.projects, timeZone: 'Asia/Muscat' });
    const origin = await s.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    const r = await s.deleteTask(origin.id, 'series', 'sara');
    expect(r.ids).toEqual(['a', 'b']);
    expect(r.batchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen).toEqual([[origin.id, r.batchId]]);
  });
});

describe('TaskService', () => {
  it('reorders a column by re-sequencing task positions', async () => {
    const a = await svc.createTask(base);
    const b = await svc.createTask(base);
    const c = await svc.createTask(base);
    await svc.reorderColumn('c1', [c.id, a.id, b.id]); // new order: c, a, b
    expect((await svc.getTask(c.id)).position).toBe(0);
    expect((await svc.getTask(a.id)).position).toBe(1);
    expect((await svc.getTask(b.id)).position).toBe(2);
  });

  it('reorder only touches tasks of the given column', async () => {
    const a = await svc.createTask(base);
    const other = await svc.createTask({ ...base, columnId: 'c2' });
    await svc.updateTask(other.id, { position: 7 });
    await svc.reorderColumn('c1', [other.id, a.id]);
    expect((await svc.getTask(other.id)).position).toBe(7); // not in c1 → untouched
    expect((await svc.getTask(a.id)).position).toBe(1);
  });

  it('deletes the whole recurring series with scope "series", leaving unrelated tasks', async () => {
    const origin = await svc.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    const inst2 = await svc.createTask({ ...base, recurrenceParentId: origin.id });
    const inst3 = await svc.createTask({ ...base, recurrenceParentId: origin.id });
    const other = await svc.createTask(base);
    await svc.deleteTask(inst2.id, 'series');
    await expect(svc.getTask(origin.id)).rejects.toThrow();
    await expect(svc.getTask(inst2.id)).rejects.toThrow();
    await expect(svc.getTask(inst3.id)).rejects.toThrow();
    expect((await svc.getTask(other.id)).id).toBe(other.id);
  });

  // 1.34.1 (review 7 Dec 2026, row 5): a copy moved to another project is that project's — "entire series"
  // from the first board never renames or deletes it.
  it('entire-series edits and deletes stay in the task’s own project', async () => {
    const origin = await svc.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    const here = await svc.createTask({ ...base, recurrenceParentId: origin.id });
    const moved = await svc.createTask({ ...base, projectId: 'p2', columnId: 'x1', recurrenceParentId: origin.id });
    await svc.updateTask(here.id, { title: 'Renamed' }, undefined, 'series');
    expect((await svc.getTask(origin.id)).title).toBe('Renamed');
    expect((await svc.getTask(moved.id)).title).toBe('Prepare report');
    await svc.deleteTask(here.id, 'series');
    await expect(svc.getTask(origin.id)).rejects.toThrow();
    expect((await svc.getTask(moved.id)).id).toBe(moved.id);
  });

  it('refuses a repeat on an earlier copy of a series (it would start a second, parallel series)', async () => {
    const earlier = await svc.createTask({ ...base, recurrenceParentId: 'origin' });
    const head = await svc.createTask({ ...base, recurrenceParentId: 'origin' });
    const tasks = { ...mem.tasks, findById: async (id: string) => {
      const t = await mem.tasks.findById(id);
      return t ? { ...t, recurrenceNextId: id === earlier.id ? head.id : null } : null;
    } };
    const guarded = createTaskService({ tasks, projects: mem.projects });
    await expect(guarded.updateTask(earlier.id, { recurrenceRule: { freq: 'DAILY', interval: 1 } })).rejects.toMatchObject({ code: 'RECURRENCE_NOT_NEWEST' });
    // Other edits, and clearing the rule, are fine.
    await expect(guarded.updateTask(earlier.id, { title: 'Renamed' })).resolves.toMatchObject({ title: 'Renamed' });
    await expect(guarded.updateTask(earlier.id, { recurrenceRule: null })).resolves.toBeTruthy();
    // The newest copy can turn its repeat back on after it was switched off.
    await expect(guarded.updateTask(head.id, { recurrenceRule: { freq: 'WEEKLY', interval: 1 } })).resolves.toMatchObject({ recurrenceRule: { freq: 'WEEKLY', interval: 1 } });
  });

  it('deletes only this occurrence with the default scope', async () => {
    const origin = await svc.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    const inst2 = await svc.createTask({ ...base, recurrenceParentId: origin.id });
    await svc.deleteTask(inst2.id);
    await expect(svc.getTask(inst2.id)).rejects.toThrow();
    expect((await svc.getTask(origin.id)).id).toBe(origin.id);
  });

  it('tells the recurrence hook before deleting just one task (so the series can carry on), never for the whole series', async () => {
    const seen: { id: string; live: boolean }[] = [];
    const withHook = createTaskService({
      tasks: mem.tasks,
      projects: mem.projects,
      onDeleting: async (task) => { seen.push({ id: task.id, live: Boolean(await mem.tasks.findById(task.id)) }); },
    });
    const head = await withHook.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    await withHook.deleteTask(head.id);
    // Called with the task while it still exists.
    expect(seen).toEqual([{ id: head.id, live: true }]);
    const other = await withHook.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    await withHook.deleteTask(other.id, 'series');
    expect(seen).toHaveLength(1);
  });

  it('applies an edit to the whole series with scope "series", leaving unrelated tasks', async () => {
    const origin = await svc.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    const inst2 = await svc.createTask({ ...base, recurrenceParentId: origin.id });
    const other = await svc.createTask(base);
    await svc.updateTask(inst2.id, { priority: 'URGENT' }, undefined, 'series');
    expect((await svc.getTask(origin.id)).priority).toBe('URGENT');
    expect((await svc.getTask(inst2.id)).priority).toBe('URGENT');
    expect((await svc.getTask(other.id)).priority).toBe('NORMAL');
  });

  it('a series edit copies only shared fields to other occurrences and never touches completed ones', async () => {
    const origin = await svc.createTask({ ...base, dueDate: new Date('2026-09-07T00:00:00Z'), recurrenceRule: { freq: 'WEEKLY', interval: 1 } });
    await svc.moveTask(origin.id, 'done'); // completed occurrence (history)
    const current = await svc.createTask({ ...base, dueDate: new Date('2026-09-14T00:00:00Z'), recurrenceParentId: origin.id });
    const future = await svc.createTask({ ...base, dueDate: new Date('2026-09-21T00:00:00Z'), recurrenceParentId: origin.id });

    await svc.updateTask(current.id, { title: 'Fixed typo', dueDate: new Date('2026-09-15T00:00:00Z') }, undefined, 'series');

    const [o, c, f] = await Promise.all([svc.getTask(origin.id), svc.getTask(current.id), svc.getTask(future.id)]);
    expect(c.title).toBe('Fixed typo');
    expect(c.dueDate?.toISOString()).toBe('2026-09-15T00:00:00.000Z'); // the edited occurrence gets everything
    expect(f.title).toBe('Fixed typo');
    expect(f.dueDate?.toISOString()).toBe('2026-09-21T00:00:00.000Z'); // …others keep their own dates
    expect(o.title).toBe('Prepare report'); // completed history is untouched
  });

  it('applies an edit to only this occurrence with the default scope', async () => {
    const origin = await svc.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 1 } });
    const inst2 = await svc.createTask({ ...base, recurrenceParentId: origin.id });
    await svc.updateTask(inst2.id, { priority: 'URGENT' });
    expect((await svc.getTask(inst2.id)).priority).toBe('URGENT');
    expect((await svc.getTask(origin.id)).priority).toBe('NORMAL');
  });

  it('generates a sequential key from the project code', async () => {
    const t1 = await svc.createTask(base);
    const t2 = await svc.createTask(base);
    expect(t1.key).toBe('MICO-1');
    expect(t2.key).toBe('MICO-2');
  });

  it('moves on to the next key number when a concurrent create took it', async () => {
    mem.takenKeys.add('MICO-1'); // e.g. a simultaneous create won the race for MICO-1
    const t = await svc.createTask(base);
    expect(t.key).toBe('MICO-2');
  });

  it('gives up with a 409 when every attempted key is taken', async () => {
    for (let i = 1; i <= 5; i++) mem.takenKeys.add(`MICO-${i}`);
    await expect(svc.createTask(base)).rejects.toMatchObject({ code: 'TASK_KEY_CONFLICT' });
    await expect(svc.createTask(base)).rejects.toBeInstanceOf(ConflictError);
  });

  it('throws NotFound when the project does not exist', async () => {
    await expect(svc.createTask({ ...base, projectId: 'ghost' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws NotFound when getting an unknown task', async () => {
    await expect(svc.getTask('nope')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('updates task fields', async () => {
    const t = await svc.createTask(base);
    const updated = await svc.updateTask(t.id, { title: 'Prepare monthly report', progress: 50 });
    expect(updated.title).toBe('Prepare monthly report');
    expect(updated.progress).toBe(50);
  });

  it('moves a task to another column', async () => {
    const t = await svc.createTask(base);
    const moved = await svc.moveTask(t.id, 'c2');
    expect(moved.columnId).toBe('c2');
  });

  it('marks a task complete when moved into a DONE column and re-opens it when moved out', async () => {
    const fixed = new Date('2026-09-08T10:00:00.000Z');
    const svc2 = createTaskService({ tasks: mem.tasks, projects: mem.projects, now: () => fixed });
    const t = await svc2.createTask(base);
    expect(t.completedAt).toBeNull();

    const done = await svc2.moveTask(t.id, 'done');
    expect(done.completedAt).toEqual(fixed);
    expect(done.progress).toBe(100);

    const reopened = await svc2.moveTask(t.id, 'c1');
    expect(reopened.completedAt).toBeNull();
  });

  it('16 Dec: an old task reopened weeks later comes back onto today’s board (it stayed on the day it was finished)', async () => {
    let clock = new Date('2026-11-10T08:00:00.000Z');
    const s = createTaskService({ tasks: mem.tasks, projects: mem.projects, timeZone: 'Asia/Muscat', now: () => clock });
    const t = await s.createTask({ ...base, dueDate: new Date('2026-12-19T00:00:00.000Z') });
    const done = await s.moveTask(t.id, 'done');
    expect(done.boardDate).toEqual(new Date('2026-11-10T12:00:00.000Z'));
    clock = new Date('2026-12-16T05:00:00.000Z');
    const reopened = await s.moveTask(t.id, 'c2');
    expect(reopened.completedAt).toBeNull();
    expect(reopened.boardDate).toEqual(new Date('2026-12-16T12:00:00.000Z')); // today's board, Muscat time
  });

  it('keeps the completion time when a completed task is moved within (or between) Done columns', async () => {
    let clock = new Date('2026-09-08T10:00:00.000Z');
    const svc2 = createTaskService({ tasks: mem.tasks, projects: mem.projects, now: () => clock });
    const t = await svc2.createTask(base);
    await svc2.moveTask(t.id, 'done');
    clock = new Date('2026-09-20T10:00:00.000Z');
    const reordered = await svc2.moveTask(t.id, 'done', 3);
    expect(reordered.completedAt?.toISOString()).toBe('2026-09-08T10:00:00.000Z');
    const otherDone = await svc2.moveTask(t.id, 'done2');
    expect(otherDone.completedAt?.toISOString()).toBe('2026-09-08T10:00:00.000Z');
  });

  it('a re-opened task is no longer shown as 100% done: progress follows its checklist (0 without one)', async () => {
    const t = await svc.createTask({ title: 'Reopen me', projectId: 'p1', columnId: 'c1', createdById: 'u1' });
    expect((await svc.moveTask(t.id, 'done')).progress).toBe(100);
    expect((await svc.moveTask(t.id, 'c1')).progress).toBe(0);

    // With a checklist that is half done, re-opening goes back to 50%.
    const withList = createTaskService({ tasks: mem.tasks, projects: mem.projects, checklistPercent: async () => 50 });
    await withList.moveTask(t.id, 'done');
    expect((await withList.moveTask(t.id, 'c1')).progress).toBe(50);
  });

  it('moving an unfinished task between open columns leaves its progress alone', async () => {
    const withList = createTaskService({ tasks: mem.tasks, projects: mem.projects, checklistPercent: async () => 50 });
    const t = await withList.createTask({ title: 'Just moving', projectId: 'p1', columnId: 'c1', createdById: 'u1' });
    await mem.tasks.update(t.id, { progress: 30 });
    expect((await withList.moveTask(t.id, 'c2')).progress).toBe(30);
  });

  it('completes a task created straight into a DONE column', async () => {
    const fixed = new Date('2026-09-08T10:00:00.000Z');
    const svc2 = createTaskService({ tasks: mem.tasks, projects: mem.projects, now: () => fixed });
    const t = await svc2.createTask({ ...base, columnId: 'done' });
    expect(t.completedAt).toEqual(fixed);
    expect(t.progress).toBe(100);
  });

  it('rejects a column from another project on create, move and update', async () => {
    await expect(svc.createTask({ ...base, columnId: 'x1' })).rejects.toBeInstanceOf(ValidationError);
    await expect(svc.createTask({ ...base, columnId: 'ghost' })).rejects.toBeInstanceOf(ValidationError);
    const t = await svc.createTask(base);
    await expect(svc.moveTask(t.id, 'x1')).rejects.toBeInstanceOf(ValidationError);
    await expect(svc.updateTask(t.id, { columnId: 'x1' })).rejects.toBeInstanceOf(ValidationError);
    expect((await svc.getTask(t.id)).columnId).toBe('c1');
  });

  it('treats a column change through update as a move (completion + onMoved)', async () => {
    const moves: { to: string; from: string; actor?: string }[] = [];
    const fixed = new Date('2026-09-08T10:00:00.000Z');
    const svc2 = createTaskService({
      tasks: mem.tasks,
      projects: mem.projects,
      now: () => fixed,
      onMoved: (task, from, actor) => { moves.push({ to: task.columnId, from, actor }); },
    });
    const t = await svc2.createTask(base);
    const done = await svc2.updateTask(t.id, { columnId: 'done', title: 'Wrapped up' }, undefined, 'one', 'u1');
    expect(done.completedAt).toEqual(fixed);
    expect(done.title).toBe('Wrapped up');
    expect(moves).toEqual([{ to: 'done', from: 'c1', actor: 'u1' }]);
    await svc2.updateTask(t.id, { title: 'No move' });
    expect(moves).toHaveLength(1); // no column change → no move hook
  });

  it('lists tasks filtered by project', async () => {
    await svc.createTask(base);
    await svc.createTask(base);
    expect(await svc.listTasks({ projectId: 'p1' })).toHaveLength(2);
    expect(await svc.listTasks({ projectId: 'other' })).toHaveLength(0);
  });

  it('soft-deletes a task', async () => {
    const t = await svc.createTask(base);
    await svc.deleteTask(t.id);
    await expect(svc.getTask(t.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('auto-sets the start date to the creation time when none is provided', async () => {
    const fixed = new Date('2026-09-08T10:00:00.000Z');
    const withClock = createTaskService({ tasks: mem.tasks, projects: mem.projects, now: () => fixed });
    const t = await withClock.createTask(base);
    expect(t.startDate).toEqual(fixed);
  });

  it('keeps an explicitly provided start date instead of auto-setting it', async () => {
    const explicit = new Date('2026-01-01T00:00:00.000Z');
    const t = await svc.createTask({ ...base, startDate: explicit });
    expect(t.startDate).toEqual(explicit);
  });

  it('rejects a start date after the due date (create and update)', async () => {
    await expect(
      svc.createTask({ ...base, startDate: new Date('2026-09-10T00:00:00Z'), dueDate: new Date('2026-09-09T00:00:00Z') }),
    ).rejects.toBeInstanceOf(ValidationError);
    const t = await svc.createTask({ ...base, startDate: new Date('2026-09-01T00:00:00Z'), dueDate: new Date('2026-09-09T00:00:00Z') });
    await expect(svc.updateTask(t.id, { dueDate: new Date('2026-08-30T00:00:00Z') })).rejects.toBeInstanceOf(ValidationError);
    // Same day is fine.
    await expect(svc.updateTask(t.id, { dueDate: new Date('2026-09-01T00:00:00Z') })).resolves.toBeTruthy();
  });

  it('defaults the start date to the due day when the task is created already past due', async () => {
    const fixed = new Date('2026-09-08T10:00:00.000Z');
    const withClock = createTaskService({ tasks: mem.tasks, projects: mem.projects, now: () => fixed, timeZone: 'Asia/Muscat' });
    const t = await withClock.createTask({ ...base, dueDate: new Date('2026-09-05T00:00:00Z') });
    expect(t.startDate?.toISOString()).toBe('2026-09-05T00:00:00.000Z');
  });

  it('still allows editing other fields of a legacy task whose dates are out of order', async () => {
    const t = await svc.createTask(base);
    mem.rows.set(t.id, { ...mem.rows.get(t.id)!, startDate: new Date('2026-09-10T00:00:00Z'), dueDate: new Date('2026-09-01T00:00:00Z') });
    // The drawer re-sends the unchanged due date with every save.
    await expect(svc.updateTask(t.id, { title: 'ok', dueDate: new Date('2026-09-01T00:00:00Z') })).resolves.toMatchObject({ title: 'ok' });
  });

  it('stores a due date as its calendar day (UTC midnight), reading timestamps in company time', async () => {
    // 22:00 UTC on the 29th is 02:00 on the 30th in Muscat → due the 30th.
    const t = await svc.createTask({ ...base, dueDate: new Date('2026-09-29T22:00:00Z') });
    expect(t.dueDate?.toISOString()).toBe('2026-09-30T00:00:00.000Z');
    const plain = await svc.createTask({ ...base, dueDate: new Date('2026-09-30T00:00:00Z') });
    expect(plain.dueDate?.toISOString()).toBe('2026-09-30T00:00:00.000Z');
  });

  it('stores a valid recurrence rule on create', async () => {
    const t = await svc.createTask({ ...base, recurrenceRule: { freq: 'WEEKLY', interval: 1, weekdays: [1] } });
    expect(t.recurrenceRule).toEqual({ freq: 'WEEKLY', interval: 1, weekdays: [1] });
  });

  it('pins a monthly series to its first due day (anchor) so month-end dates don’t drift', async () => {
    const t = await svc.createTask({ ...base, dueDate: new Date('2026-01-31T00:00:00Z'), recurrenceRule: { freq: 'MONTHLY', interval: 1 } });
    expect(t.recurrenceRule).toEqual({ freq: 'MONTHLY', interval: 1, anchorDay: 31 });
  });

  it('rejects an invalid recurrence rule on create', async () => {
    await expect(svc.createTask({ ...base, recurrenceRule: { freq: 'DAILY', interval: 0 } })).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects an invalid recurrence rule on update', async () => {
    const t = await svc.createTask(base);
    await expect(svc.updateTask(t.id, { recurrenceRule: { freq: 'MONTHLY', interval: 1, dayOfMonth: 40 } })).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects a stale update via optimistic concurrency (version mismatch)', async () => {
    const t = await svc.createTask(base); // version 0
    await expect(svc.updateTask(t.id, { title: 'x' }, 5)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('passes the expected version to the save, and answers an edit that lost the race as a conflict', async () => {
    const t = await svc.createTask(base); // version 0
    const seen: Array<number | undefined> = [];
    // Another edit lands between the check and the save: the save refuses (as the database does).
    const racing = createTaskService({
      tasks: { ...mem.tasks, update: async (id, _patch, opts) => { seen.push(opts?.expectedVersion); throw new TaskVersionConflictError(id); } },
      projects: mem.projects,
    });
    await expect(racing.updateTask(t.id, { title: 'Mine' }, 0)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(seen).toEqual([0]);
  });

  it('changes the rest of a repeating series only once the edit itself is saved', async () => {
    const origin = await svc.createTask({ ...base, title: 'Weekly check', recurrenceRule: { freq: 'WEEKLY', interval: 1 } });
    let seriesTouched = false;
    const racing = createTaskService({
      tasks: {
        ...mem.tasks,
        update: async (id) => { throw new TaskVersionConflictError(id); },
        updateSeries: async () => { seriesTouched = true; },
      },
      projects: mem.projects,
    });
    await expect(racing.updateTask(origin.id, { title: 'Weekly safety check' }, origin.version, 'series')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(seriesTouched).toBe(false);
  });

  it('allows an update when the expected version matches (or is omitted)', async () => {
    const t = await svc.createTask(base); // version 0
    const ok = await svc.updateTask(t.id, { title: 'Fresh' }, 0);
    expect(ok.title).toBe('Fresh');
    const ok2 = await svc.updateTask(t.id, { title: 'Fresher' }); // no expectedVersion → allowed
    expect(ok2.title).toBe('Fresher');
  });

  it('fires onUpdated with the task before and after an edit, and who made it', async () => {
    const calls: { before: string; after: string; actor?: string }[] = [];
    const withHook = createTaskService({
      tasks: mem.tasks,
      projects: mem.projects,
      onUpdated: (before, after, actor) => { calls.push({ before: before.title, after: after.title, actor }); },
    });
    const t = await withHook.createTask({ ...base, title: 'Old' });
    await withHook.updateTask(t.id, { title: 'New' }, undefined, 'one', 'u2');
    expect(calls).toEqual([{ before: 'Old', after: 'New', actor: 'u2' }]);
  });

  it('fires the onMoved hook with the moved task', async () => {
    const moves: string[] = [];
    const withHook = createTaskService({ tasks: mem.tasks, projects: mem.projects, onMoved: (task) => { moves.push(task.columnId); } });
    const t = await withHook.createTask(base);
    await withHook.moveTask(t.id, 'done');
    expect(moves).toEqual(['done']);
  });

  it('exposes the company time zone it works in', () => {
    expect(svc.timeZone).toBe('Asia/Muscat');
  });
});

describe('TaskService — a project whose new tasks are due today', () => {
  // 01:30 on 23 Oct in Muscat — still the 22nd in UTC: "today" is the company's day.
  const NOW = new Date('2026-10-22T21:30:00Z');
  const TODAY = '2026-10-23T00:00:00.000Z';
  let dueMem: ReturnType<typeof inMemory>;
  let due: ReturnType<typeof createTaskService>;
  beforeEach(() => {
    dueMem = inMemory({ p1: 'MICO', p2: 'RIG' }, new Set(['p1'])); // p1 has the setting, p2 doesn't
    due = createTaskService({ tasks: dueMem.tasks, projects: dueMem.projects, timeZone: 'Asia/Muscat', now: () => NOW });
  });

  it('a task created without a due date is due today, the company’s calendar day', async () => {
    const t = await due.createTask(base);
    expect(t.dueDate?.toISOString()).toBe(TODAY);
  });

  it('keeps a due date someone picked', async () => {
    const t = await due.createTask({ ...base, dueDate: new Date('2026-11-05T00:00:00Z') });
    expect(t.dueDate?.toISOString()).toBe('2026-11-05T00:00:00.000Z');
  });

  it('a project without the setting leaves the task undated', async () => {
    const t = await due.createTask({ ...base, projectId: 'p2', columnId: 'x1' });
    expect(t.dueDate).toBeNull();
  });

  it('clearing the date later, within the project, leaves it with no date', async () => {
    const t = await due.createTask(base);
    expect((await due.updateTask(t.id, { dueDate: null })).dueDate).toBeNull();
    expect((await due.updateTask(t.id, { title: 'Still undated' })).dueDate).toBeNull();
    expect((await due.moveTask(t.id, 'c2')).dueDate).toBeNull();
  });

  it('a monthly repeat added without a date repeats from today', async () => {
    const t = await due.createTask({ ...base, recurrenceRule: { freq: 'MONTHLY', interval: 1 } });
    expect(t.dueDate?.toISOString()).toBe(TODAY);
    expect(t.recurrenceRule).toEqual({ freq: 'MONTHLY', interval: 1, anchorDay: 23 });
  });

  it('a task that only starts on a later day waits on that day’s board and is due on it (never before it starts)', async () => {
    // Tasks scheduled for the future: its start day's board — and the project's "due today" is that day.
    const t = await due.createTask({ ...base, startDate: new Date('2026-10-25T00:00:00Z') });
    expect(t.boardDate?.toISOString()).toBe('2026-10-25T12:00:00.000Z');
    expect(t.dueDate?.toISOString()).toBe('2026-10-25T00:00:00.000Z');
  });

  it('a later start than the board day it was added to keeps no date (it can’t be due before it starts)', async () => {
    const t = await due.createTask({ ...base, boardDate: new Date('2026-10-24T12:00:00Z'), startDate: new Date('2026-10-25T00:00:00Z') });
    expect(t.boardDate?.toISOString()).toBe('2026-10-24T12:00:00.000Z');
    expect(t.dueDate).toBeNull();
  });

  it('a task added to a later day’s board is due on that day, not today — and stays on that board', async () => {
    const t = await due.createTask({ ...base, boardDate: new Date('2026-10-27T12:00:00Z') });
    expect(t.dueDate?.toISOString()).toBe('2026-10-27T00:00:00.000Z');
    expect(t.boardDate?.toISOString()).toBe('2026-10-27T12:00:00.000Z');
    expect(t.startDate).toEqual(NOW);
  });

  it('a monthly repeat added to a later day’s board repeats from that day', async () => {
    const t = await due.createTask({ ...base, boardDate: new Date('2026-10-27T12:00:00Z'), recurrenceRule: { freq: 'MONTHLY', interval: 1 } });
    expect(t.recurrenceRule).toEqual({ freq: 'MONTHLY', interval: 1, anchorDay: 27 });
  });

  it('a task added to a past day’s board is due today, so it never starts overdue', async () => {
    const t = await due.createTask({ ...base, boardDate: new Date('2026-10-20T12:00:00Z') });
    expect(t.dueDate?.toISOString()).toBe(TODAY);
    expect(t.startDate).toEqual(NOW);
  });
});

describe('TaskService — tasks scheduled for the future', () => {
  // 10:00 on 10 Nov 2026 in Muscat.
  const NOW = new Date('2026-11-10T06:00:00Z');
  const anchor = (key: string) => `${key}T12:00:00.000Z`;
  let m: ReturnType<typeof inMemory>;
  let s: ReturnType<typeof createTaskService>;
  let clock = NOW;
  beforeEach(() => {
    clock = NOW;
    m = inMemory({ p1: 'MICO', p2: 'RIG' });
    s = createTaskService({ tasks: m.tasks, projects: m.projects, timeZone: 'Asia/Muscat', now: () => clock });
  });

  it('a start date later than today puts the new task on its start day’s board (it waits)', async () => {
    // As the Android app and the extension send it: a start date, no board day.
    const t = await s.createTask({ ...base, startDate: new Date('2026-11-20') });
    expect(t.boardDate?.toISOString()).toBe(anchor('2026-11-20'));
    expect(t.startDate?.toISOString()).toBe('2026-11-20T00:00:00.000Z');
  });

  it('no start date, or one today or earlier: today’s board, as before', async () => {
    expect((await s.createTask(base)).boardDate?.toISOString()).toBe(anchor('2026-11-10'));
    expect((await s.createTask({ ...base, startDate: new Date('2026-11-10') })).boardDate?.toISOString()).toBe(anchor('2026-11-10'));
    expect((await s.createTask({ ...base, startDate: new Date('2026-11-03') })).boardDate?.toISOString()).toBe(anchor('2026-11-10'));
  });

  it('a board day given explicitly still wins', async () => {
    const t = await s.createTask({ ...base, startDate: new Date('2026-11-20'), boardDate: new Date(anchor('2026-11-18')) });
    expect(t.boardDate?.toISOString()).toBe(anchor('2026-11-18'));
  });

  it('just after midnight in Muscat (still yesterday in UTC), a start “today” is today’s board', async () => {
    clock = new Date('2026-11-10T20:30:00Z'); // 00:30 on 11 Nov in Muscat
    const t = await s.createTask({ ...base, startDate: new Date('2026-11-11') });
    expect(t.boardDate?.toISOString()).toBe(anchor('2026-11-11'));
  });

  describe('editing the start date', () => {
    it('a not-started task whose start moves later goes to that day’s board', async () => {
      const t = await s.createTask(base);
      const after = await s.updateTask(t.id, { startDate: new Date('2026-11-25') });
      expect(after.boardDate?.toISOString()).toBe(anchor('2026-11-25'));
    });

    it('a waiting task whose start moves to another later day follows it; moved to today or earlier, it comes onto today’s board', async () => {
      const t = await s.createTask({ ...base, startDate: new Date('2026-11-20') });
      expect((await s.updateTask(t.id, { startDate: new Date('2026-11-22') })).boardDate?.toISOString()).toBe(anchor('2026-11-22'));
      expect((await s.updateTask(t.id, { startDate: new Date('2026-11-05') })).boardDate?.toISOString()).toBe(anchor('2026-11-10'));
    });

    it('clearing a waiting task’s start brings it onto today’s board', async () => {
      const t = await s.createTask({ ...base, startDate: new Date('2026-11-20') });
      expect((await s.updateTask(t.id, { startDate: null })).boardDate?.toISOString()).toBe(anchor('2026-11-10'));
    });

    it('a task already under way stays where it is', async () => {
      const t = await s.createTask({ ...base, columnId: 'c2' });
      const after = await s.updateTask(t.id, { startDate: new Date('2026-11-25') });
      expect(after.boardDate?.toISOString()).toBe(anchor('2026-11-10'));
      expect(after.startDate?.toISOString()).toBe('2026-11-25T00:00:00.000Z');
    });

    it('a done task stays where it is', async () => {
      const t = await s.createTask({ ...base, columnId: 'done' });
      const after = await s.updateTask(t.id, { startDate: new Date('2026-11-25'), dueDate: new Date('2026-11-26') });
      expect(after.boardDate?.toISOString()).toBe(anchor('2026-11-10'));
    });

    it('an edit that leaves the start day as it was (an app sending every field) doesn’t move the task', async () => {
      const t = await s.createTask({ ...base, startDate: new Date('2026-11-20'), boardDate: new Date(anchor('2026-11-18')) });
      const after = await s.updateTask(t.id, { title: 'Renamed', startDate: new Date('2026-11-20') });
      expect(after.boardDate?.toISOString()).toBe(anchor('2026-11-18'));
    });

    it('a start moved later together with a move under way stays where it is', async () => {
      const t = await s.createTask(base);
      const after = await s.updateTask(t.id, { startDate: new Date('2026-11-25'), columnId: 'c2' });
      expect(after.boardDate?.toISOString()).toBe(anchor('2026-11-10'));
      expect(after.columnId).toBe('c2');
    });
  });
});
