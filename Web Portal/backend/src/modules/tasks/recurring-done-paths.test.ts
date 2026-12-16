import { describe, it, expect } from 'vitest';
import { createTaskService } from './task-service';
import { createStatusChangeEffects } from './task-status-effects';
import { collectNextOccurrences, createNextRepeatNotices, toNextOccurrence } from './next-occurrence';
import { TaskVersionConflictError, type ColumnInfo, type CreateTaskData, type TaskRecord, type TaskRepository } from './task-repository';
import type { RecurrenceRule } from './recurrence';

/**
 * 16 Dec 2026 (owner: "when a recurring task is moved to Done, automatically create the next occurrence"): every way
 * a task reaches Done goes through the task service, whose status change makes the next copy (task-status-effects →
 * nextCopy) and hands it to the request's answer (next-occurrence). The routes and wirings that finish a task call
 * these three: moveTask (board drag, My Tasks / dashboard tick, calendar Complete, inspection offer, bulk "Done",
 * automatic rule "move to Done", the client portal, offline replay, Android / extension), updateTask with a column (task
 * panel status, table view, MICO AI update_task) and approveTask. Here they run over memory with the real status effects.
 */
const NOW = new Date('2026-12-16T06:00:00Z');
const COLUMNS: (ColumnInfo & { position: number; enabled: boolean; name: string })[] = [
  { id: 'todo', projectId: 'p1', category: 'TODO', position: 0, enabled: true, name: 'To do' },
  { id: 'rev', projectId: 'p1', category: 'REVIEW', position: 1, enabled: true, name: 'Review' },
  { id: 'done', projectId: 'p1', category: 'DONE', position: 2, enabled: true, name: 'Done' },
  { id: 'filed', projectId: 'p1', category: 'DONE', position: 3, enabled: true, name: 'Filed' },
];
const WEEKLY: RecurrenceRule = { freq: 'WEEKLY', interval: 1 };
const ON_SCHEDULE: RecurrenceRule = { freq: 'WEEKLY', interval: 1, createNext: 'ON_SCHEDULE' };

function world() {
  const rows = new Map<string, TaskRecord>();
  let seq = 0;
  const cat = (id: string) => COLUMNS.find((c) => c.id === id)?.category ?? null;
  const view = (t: TaskRecord): TaskRecord => ({ ...t, columnCategory: cat(t.columnId) });
  const tasks: TaskRepository = {
    async create(data: CreateTaskData) {
      const rec = {
        id: `t${seq++}`, key: data.key, title: data.title, description: null, projectId: data.projectId, columnId: data.columnId, position: 0, priority: 'NORMAL',
        startDate: null, dueDate: data.dueDate ?? null, estimatedHours: null, actualHours: null, progress: 0, createdById: data.createdById, completedAt: data.completedAt ?? null,
        boardDate: null, recurrenceRule: data.recurrenceRule ?? null, recurrenceParentId: null, version: 0, createdAt: NOW, updatedAt: NOW,
        needsApproval: data.needsApproval ?? false, approvalRequestedAt: null, approvalRequestedById: null, approvedAt: null, approvedById: null,
      } as TaskRecord;
      rows.set(rec.id, rec);
      return view(rec);
    },
    async findById(id) { const t = rows.get(id); return t ? view(t) : null; },
    async list() { return [...rows.values()].map(view); },
    async update(id, patch, opts) {
      const cur = rows.get(id)!;
      if (opts?.expectedVersion !== undefined && cur.version !== opts.expectedVersion) throw new TaskVersionConflictError(id);
      const next = { ...cur, ...patch, version: cur.version + 1 } as TaskRecord;
      rows.set(id, next);
      return view(next);
    },
    async softDelete(id) { rows.delete(id); },
    async updateSeries() {},
    async softDeleteSeries() {},
    async countByProject(p) { return [...rows.values()].filter((t) => t.projectId === p).length; },
    async findColumn(id) { const c = COLUMNS.find((x) => x.id === id); return c ? { id: c.id, projectId: c.projectId, category: c.category } : null; },
    async reorderInColumn() {},
  };

  /** The port's one-copy-per-task guard and moving the rule forward, as prisma-recurrence-port does. */
  const sources = new Set<string>();
  const copies: TaskRecord[] = [];
  async function nextCopy(task: TaskRecord): Promise<{ id: string } | null> {
    const fresh = rows.get(task.id)!;
    if (!fresh.recurrenceRule || sources.has(task.id)) return null;
    sources.add(task.id);
    const copy = await tasks.create({ key: `RIG-${100 + copies.length}`, title: fresh.title, projectId: fresh.projectId, columnId: 'todo', createdById: fresh.createdById, recurrenceRule: fresh.recurrenceRule, dueDate: new Date('2026-12-23T00:00:00Z') } as CreateTaskData);
    rows.set(task.id, { ...fresh, recurrenceRule: null });
    copies.push(copy);
    return { id: copy.id };
  }
  const notices: { userId: string; title: string; entityId: string }[] = [];
  const lines: { taskId: string; action: string }[] = [];
  const statusChanged = createStatusChangeEffects({
    column: async (id) => { const c = COLUMNS.find((x) => x.id === id); return c ? { name: c.name, category: c.category } : null; },
    nextCopy,
    announceCopy: async () => {},
    copyMade: createNextRepeatNotices({
      copyOf: async (id) => { const t = rows.get(id); return t ? toNextOccurrence(t) : null; },
      recipients: async () => [],
      canOpen: async (_id, ids) => ids,
      notify: async (n) => { notices.push(n); },
      record: async (e) => { lines.push(e); },
      timeZone: 'UTC',
    }),
    followActionItems: async () => {},
    recipients: async () => [],
    notify: async () => undefined,
    record: async (e) => { lines.push(e); },
  });
  const svc = createTaskService({
    tasks,
    projects: { async getCodeById() { return 'RIG'; }, async getTaskSettings() { return { defaultDueToday: false }; } },
    timeZone: 'UTC',
    now: () => NOW,
    approvals: { canApprove: async (u) => u === 'omar', columnsOf: async (p) => COLUMNS.filter((c) => c.projectId === p) },
    onMoved: (task, prev, actor, extra) => statusChanged(task, prev, actor, extra ?? {}),
  });
  const make = (rule: RecurrenceRule = WEEKLY, o: { needsApproval?: boolean } = {}) =>
    svc.createTask({ title: 'Weekly rig check', projectId: 'p1', columnId: 'todo', createdById: 'sara', recurrenceRule: rule, dueDate: new Date('2026-12-16T00:00:00Z'), ...o });
  return { svc, rows, copies, notices, lines, make };
}

describe('every way a repeating task reaches Done makes its next occurrence at once, and answers it', () => {
  it('a move (board drag, tick, bulk "Done", automatic rule, inspection, client portal, Android / extension)', async () => {
    const w = world();
    const t = await w.make();
    const { copyIds } = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'sara'));
    expect(w.copies).toHaveLength(1);
    expect(copyIds).toEqual([w.copies[0]!.id]);
    expect(w.lines).toContainEqual(expect.objectContaining({ taskId: t.id, action: 'NEXT_REPEAT_CREATED' }));
    expect(w.notices).toContainEqual(expect.objectContaining({ userId: 'sara', entityId: w.copies[0]!.id, title: 'Next repeat created: RIG-100 · Weekly rig check (due 23 Dec 2026)' }));
  });

  it('an offline change replayed later (its time stamped) makes it too', async () => {
    const w = world();
    const t = await w.make();
    const { copyIds } = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'sara', { offline: { madeAt: new Date('2026-12-16T05:00:00Z'), sentAt: NOW } }));
    expect(copyIds).toHaveLength(1);
  });

  it('an edit that changes its column (task panel status, table view, MICO AI)', async () => {
    const w = world();
    const t = await w.make();
    const { copyIds } = await collectNextOccurrences(() => w.svc.updateTask(t.id, { columnId: 'done' }, undefined, 'one', 'sara'));
    expect(copyIds).toHaveLength(1);
  });

  it('an on-schedule series too (moved to Done, the copy comes now)', async () => {
    const w = world();
    const t = await w.make(ON_SCHEDULE);
    const { copyIds } = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'sara'));
    expect(copyIds).toHaveLength(1);
  });

  it('needing approval: none when it is sent for approval, the copy when it is approved', async () => {
    const w = world();
    const t = await w.make(WEEKLY, { needsApproval: true });
    const sent = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'sara'));
    expect(sent.result.columnId).toBe('rev');
    expect(sent.copyIds).toEqual([]);
    const approved = await collectNextOccurrences(() => w.svc.approveTask(t.id, 'omar'));
    expect(approved.copyIds).toHaveLength(1);
    expect(w.copies).toHaveLength(1);
  });

  it('an approver finishing it themselves: the copy at once', async () => {
    const w = world();
    const t = await w.make(WEEKLY, { needsApproval: true });
    const { copyIds } = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'omar'));
    expect(copyIds).toHaveLength(1);
  });

  it('never a second one: moved between Done columns, two quick moves, or reopened and done again', async () => {
    const w = world();
    const t = await w.make();
    await Promise.all([w.svc.moveTask(t.id, 'done', undefined, 'sara'), w.svc.moveTask(t.id, 'done', undefined, 'sara').catch(() => null)]);
    const between = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'filed', undefined, 'sara'));
    expect(between.copyIds).toEqual([]);
    await w.svc.moveTask(t.id, 'todo', undefined, 'sara');
    const again = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'sara'));
    expect(again.copyIds).toEqual([]);
    expect(w.copies).toHaveLength(1);
  });

  it('a task that doesn’t repeat: nothing', async () => {
    const w = world();
    const t = await w.svc.createTask({ title: 'One-off', projectId: 'p1', columnId: 'todo', createdById: 'sara' });
    const { copyIds } = await collectNextOccurrences(() => w.svc.moveTask(t.id, 'done', undefined, 'sara'));
    expect(copyIds).toEqual([]);
  });
});
