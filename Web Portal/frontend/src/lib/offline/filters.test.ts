import { describe, it, expect } from 'vitest';
import type { ApiTask } from '../../api/tasks';
import { filterTasksOffline } from './filters';

// The same fixture and expectations as the server's own filter tests (backend task-filter.test.ts and the
// task list's database filters in prisma-task-repository listWhere), so the offline copy answers a list query
// with the rows the server would.
function task(over: Partial<ApiTask>): ApiTask {
  return {
    id: 't',
    key: 'MICO-1',
    title: 'Task',
    description: null,
    projectId: 'p1',
    columnId: 'c1',
    columnCategory: 'TODO',
    position: 0,
    priority: 'NORMAL',
    startDate: null,
    dueDate: null,
    progress: 0,
    completedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  } as ApiTask;
}
const ids = (rows: ApiTask[]) => rows.map((t) => t.id);

describe('filterTasksOffline — filters match server for common params', () => {
  it('returns everything for no params (reset), archived tasks left out as every list does', () => {
    const tasks = [task({ id: 'a' }), task({ id: 'b' }), task({ id: 'gone', archivedAt: '2026-02-01T00:00:00.000Z' })];
    expect(ids(filterTasksOffline(tasks, {}))).toEqual(['a', 'b']);
  });

  it('search text across title, description and key (case-insensitive)', () => {
    const tasks = [
      task({ id: 'a', title: 'Ship the invoice' }),
      task({ id: 'b', description: 'about the INVOICE flow' }),
      task({ id: 'c', key: 'INVOICE-9' }),
      task({ id: 'd', title: 'unrelated' }),
    ];
    expect(ids(filterTasksOffline(tasks, { q: 'invoice' }))).toEqual(['a', 'b', 'c']);
  });

  it('a task number however it is typed, now or before it moved', () => {
    const tasks = [task({ id: 'a', key: 'MICO-142' }), task({ id: 'b', key: 'MICO-1420' }), task({ id: 'c', key: 'OPS-17', formerKeys: ['RIG-4'] }), task({ id: 'd', key: 'HR2-14' })];
    const q = (text: string) => ids(filterTasksOffline(tasks, { q: text }));
    for (const text of ['MICO-142', 'mico142', 'mico 142', 'MICO_142', '#MICO-142']) expect(q(text), text).toEqual(text === 'MICO-142' ? ['a', 'b'] : ['a']);
    expect(q('rig 4')).toEqual(['c']);
    expect(q('HR214')).toEqual(['d']);
    expect(q('142')).toEqual(['a', 'b']);
  });

  it('Arabic spelling variants match, as the server folds them', () => {
    const tasks = [task({ id: 'a', title: 'مراجعة الأسعار' }), task({ id: 'b', title: 'other' })];
    expect(ids(filterTasksOffline(tasks, { q: 'الاسعار' }))).toEqual(['a']);
  });

  it('project, status (column category) and assignee', () => {
    const tasks = [
      task({ id: 'a', projectId: 'p1', columnCategory: 'IN_PROGRESS', assignees: [{ id: 'u1', name: 'Ana' }] }),
      task({ id: 'b', projectId: 'p1', columnCategory: 'TODO', assignees: [{ id: 'u1', name: 'Ana' }] }),
      task({ id: 'c', projectId: 'p2', columnCategory: 'IN_PROGRESS', assignees: [{ id: 'u1', name: 'Ana' }] }),
      task({ id: 'd', projectId: 'p1', columnCategory: 'IN_PROGRESS', assignees: [{ id: 'u2', name: 'Ben' }] }),
      task({ id: 'e', projectId: 'p1', columnCategory: null, assignees: [{ id: 'u1', name: 'Ana' }] }),
    ];
    expect(ids(filterTasksOffline(tasks, { projectId: 'p1', status: ['IN_PROGRESS'], assigneeId: 'u1' }))).toEqual(['a']);
    expect(ids(filterTasksOffline(tasks, { status: 'IN_PROGRESS,TODO' }))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('due range: on/after and on/before; tasks without a due date leave either', () => {
    const tasks = [
      task({ id: 'past', dueDate: '2026-09-01T00:00:00.000Z' }),
      task({ id: 'future', dueDate: '2026-12-01T00:00:00.000Z' }),
      task({ id: 'nodue', dueDate: null }),
    ];
    expect(ids(filterTasksOffline(tasks, { dueAfter: '2026-10-01T00:00:00.000Z' }))).toEqual(['future']);
    expect(ids(filterTasksOffline(tasks, { dueBefore: '2026-10-01T00:00:00.000Z' }))).toEqual(['past']);
    expect(ids(filterTasksOffline(tasks, { dueAfter: '2026-09-01T00:00:00.000Z', dueBefore: '2026-12-01T00:00:00.000Z' }))).toEqual(['future', 'past']); // same position and time: by id, as the server orders
  });

  it('keeps the list order the server gives (position, then when made, then id)', () => {
    const tasks = [
      task({ id: 'z', position: 1, createdAt: '2026-01-01T00:00:00.000Z' }),
      task({ id: 'b', position: 0, createdAt: '2026-01-02T00:00:00.000Z' }),
      task({ id: 'a', position: 0, createdAt: '2026-01-02T00:00:00.000Z' }),
      task({ id: 'y', position: 0, createdAt: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(ids(filterTasksOffline(tasks, {}))).toEqual(['y', 'a', 'b', 'z']);
  });
});
