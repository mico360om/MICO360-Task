import { describe, it, expect, beforeEach } from 'vitest';
import { ForbiddenError } from '../../lib/http-errors';
import { createTaskService, SUPER_URGENT_WORDS } from './task-service';
import type { CreateTaskData, TaskRecord, TaskRepository } from './task-repository';

// SMS alerts (owner, 11 Dec 2026): only administrators, company Managers and the project's managers may set or remove
// Super Urgent; anyone else may still edit the rest of a Super Urgent task. The task stamps when it became Super Urgent.
const NOW = new Date('2026-12-11T08:00:00Z');
const MANAGERS = new Set(['omar', 'admin']);

function world() {
  const rows = new Map<string, TaskRecord>();
  let seq = 0;
  const tasks: TaskRepository = {
    async create(data: CreateTaskData) {
      const rec = {
        id: `t${seq++}`, key: data.key, title: data.title, description: null, projectId: data.projectId, columnId: data.columnId, position: 0, priority: data.priority ?? 'NORMAL',
        startDate: null, dueDate: null, estimatedHours: null, actualHours: null, progress: 0, createdById: data.createdById, completedAt: null, boardDate: null,
        recurrenceRule: null, recurrenceParentId: null, version: 0, createdAt: NOW, updatedAt: NOW, superUrgentAt: data.superUrgentAt ?? null, superUrgentById: data.superUrgentById ?? null,
      } as TaskRecord;
      rows.set(rec.id, rec);
      return { ...rec, columnCategory: 'TODO' };
    },
    async findById(id) {
      const t = rows.get(id);
      return t ? { ...t, columnCategory: 'TODO' } : null;
    },
    async list() { return [...rows.values()]; },
    async update(id, patch) {
      const updated = { ...rows.get(id)!, ...patch, version: rows.get(id)!.version + 1 } as TaskRecord;
      rows.set(id, updated);
      return { ...updated, columnCategory: 'TODO' };
    },
    async softDelete(id) { rows.delete(id); },
    async updateSeries() {},
    async softDeleteSeries() {},
    async countByProject() { return rows.size; },
    async findColumn(columnId) { return { id: columnId, projectId: 'p1', category: 'TODO' }; },
    async reorderInColumn() {},
  };
  const svc = createTaskService({
    tasks,
    projects: { getCodeById: async () => 'RIG', getTaskSettings: async () => ({ defaultDueToday: false }) },
    timeZone: 'Asia/Muscat',
    now: () => NOW,
    superUrgent: { maySet: async (userId) => MANAGERS.has(userId) },
  });
  const make = (by: string, priority?: TaskRecord['priority']) => svc.createTask({ title: 'Pump check', projectId: 'p1', columnId: 'todo', createdById: by, ...(priority ? { priority } : {}) });
  return { svc, rows, make };
}

let w: ReturnType<typeof world>;
beforeEach(() => {
  w = world();
});

describe('Super Urgent: who may set it', () => {
  it('a copy that keeps the original’s Super Urgent needs no manager (Duplicate)', async () => {
    const t = await w.svc.createTask({ title: 'Pump check', projectId: 'p1', columnId: 'todo', createdById: 'sara', priority: 'SUPER_URGENT', superUrgentKept: true });
    expect(w.rows.get(t.id)).toMatchObject({ priority: 'SUPER_URGENT', superUrgentAt: NOW, superUrgentById: 'sara' });
    expect(w.rows.get(t.id)).not.toHaveProperty('superUrgentKept');
  });

  it('a project manager or an administrator may create a Super Urgent task (stamped)', async () => {
    const t = await w.make('omar', 'SUPER_URGENT');
    expect(w.rows.get(t.id)).toMatchObject({ priority: 'SUPER_URGENT', superUrgentAt: NOW, superUrgentById: 'omar' });
    expect((await w.make('admin', 'SUPER_URGENT')).priority).toBe('SUPER_URGENT');
  });

  it('anyone else is refused in plain words', async () => {
    await expect(w.make('sara', 'SUPER_URGENT')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(w.make('sara', 'SUPER_URGENT')).rejects.toThrow(SUPER_URGENT_WORDS.set);
    expect(SUPER_URGENT_WORDS.set).toBe('Only managers can set Super Urgent.');
    expect((await w.make('sara', 'URGENT')).priority).toBe('URGENT');
  });

  it('setting it on an existing task: managers only', async () => {
    const t = await w.make('sara', 'HIGH');
    await expect(w.svc.updateTask(t.id, { priority: 'SUPER_URGENT' }, undefined, 'one', 'sara')).rejects.toThrow(SUPER_URGENT_WORDS.set);
    const up = await w.svc.updateTask(t.id, { priority: 'SUPER_URGENT' }, undefined, 'one', 'omar');
    expect(up.priority).toBe('SUPER_URGENT');
    expect(w.rows.get(t.id)).toMatchObject({ superUrgentAt: NOW, superUrgentById: 'omar' });
  });

  it('removing it: managers only (and the stamp goes)', async () => {
    const t = await w.make('omar', 'SUPER_URGENT');
    await expect(w.svc.updateTask(t.id, { priority: 'URGENT' }, undefined, 'one', 'sara')).rejects.toThrow(SUPER_URGENT_WORDS.remove);
    await w.svc.updateTask(t.id, { priority: 'URGENT' }, undefined, 'one', 'admin');
    expect(w.rows.get(t.id)).toMatchObject({ priority: 'URGENT', superUrgentAt: null, superUrgentById: null });
  });

  it('anyone who may edit the task can still change its other fields (and send the same priority back)', async () => {
    const t = await w.make('omar', 'SUPER_URGENT');
    const up = await w.svc.updateTask(t.id, { title: 'Pump check (east)', priority: 'SUPER_URGENT' }, undefined, 'one', 'sara');
    expect(up).toMatchObject({ title: 'Pump check (east)', priority: 'SUPER_URGENT' });
    expect((w.rows.get(t.id) as TaskRecord & { superUrgentAt?: Date | null }).superUrgentAt).toEqual(NOW);
  });

  it('a change made by the system (no person) is not checked', async () => {
    const t = await w.make('sara', 'HIGH');
    expect((await w.svc.updateTask(t.id, { priority: 'SUPER_URGENT' })).priority).toBe('SUPER_URGENT');
  });
});

// Offline app (final review, I1): a change made offline and sent late follows the same rule, and is stamped on arrival
// (the SMS sweep's first message and reminders count from the stamp, so a late send can't cause a burst).
describe('Super Urgent: made offline, sent late', () => {
  const madeAt = new Date(NOW.getTime() - 3 * 3600_000);
  const offline = { madeAt, sentAt: NOW };

  it('a manager’s new Super Urgent task made hours ago is stamped when it arrives', async () => {
    const t = await w.svc.createTask({ title: 'Pump check', projectId: 'p1', columnId: 'todo', createdById: 'omar', priority: 'SUPER_URGENT', offline });
    expect(w.rows.get(t.id)).toMatchObject({ superUrgentAt: NOW, superUrgentById: 'omar' });
  });

  it('anyone else’s is refused in the same plain words', async () => {
    await expect(w.svc.createTask({ title: 'Pump check', projectId: 'p1', columnId: 'todo', createdById: 'sara', priority: 'SUPER_URGENT', offline })).rejects.toThrow(SUPER_URGENT_WORDS.set);
    const t = await w.make('sara', 'HIGH');
    await expect(w.svc.updateTask(t.id, { priority: 'SUPER_URGENT' }, undefined, 'one', 'sara', { offline })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a manager’s offline edit to Super Urgent is stamped on arrival', async () => {
    const t = await w.make('sara', 'HIGH');
    await w.svc.updateTask(t.id, { priority: 'SUPER_URGENT' }, undefined, 'one', 'omar', { offline });
    expect(w.rows.get(t.id)).toMatchObject({ superUrgentAt: NOW, superUrgentById: 'omar' });
  });
});
