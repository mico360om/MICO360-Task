import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ApiTask } from '../../api/tasks';
import type { ApiChecklist } from '../../api/checklist';
import type { ApiComment } from '../../api/comments';
import type { ApiAssignee } from '../../api/assignees';
import { ApiError } from '../api-client';
import { memoryOfflineStore } from './db';
import { createOutbox, type Outbox } from './outbox';

const env = vi.hoisted(() => ({ mode: 'installed' as 'installed' | 'tab', session: null as null | { userId: string; outbox: Outbox; qc: QueryClient } }));
vi.mock('./mode', () => ({ offlineMode: () => env.mode }));
vi.mock('./sync', () => ({ currentOfflineSession: () => env.session }));

import {
  assigneesAction,
  categoriesAction,
  checklistAddAction,
  checklistRemoveAction,
  checklistUpdateAction,
  commentAddAction,
  commentEditAction,
  newClientId,
  runOrQueue,
  taskCreateAction,
  taskMoveAction,
  taskUpdateAction,
} from './task-actions';

const NOW = '2026-12-11T08:00:00.000Z';
const task = (over: Partial<ApiTask> = {}): ApiTask =>
  ({ id: 't1', key: 'ACME-7', title: 'Fix the gate', description: null, projectId: 'p1', columnId: 'c-todo', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: '2026-12-20T00:00:00.000Z', progress: 0, completedAt: null, createdAt: NOW, updatedAt: NOW, assignees: [{ id: 'u1', name: 'Ann Lee' }], ...over }) as ApiTask;

let qc: QueryClient;
let outbox: Outbox;
let online: ReturnType<typeof vi.spyOn>;

function seed() {
  qc.setQueryData(['task', 't1'], task());
  qc.setQueryData(['my-tasks'], [task()]);
  qc.setQueryData(['columns', 'p1'], [
    { id: 'c-todo', name: 'To do', category: 'TODO', position: 0 },
    { id: 'c-done', name: 'Done', category: 'DONE', position: 1 },
  ]);
  qc.setQueryData<ApiChecklist>(['checklist', 't1'], {
    items: [
      { id: 'i1', taskId: 't1', text: 'Buy hinges', done: false, position: 0, listId: 'l1', parentId: null, depth: 0 },
      { id: 'i2', taskId: 't1', text: 'Fit them', done: false, position: 1, listId: 'l1', parentId: null, depth: 0 },
    ],
    progress: 0,
    lists: [{ id: 'l1', taskId: 't1', title: 'Checklist', position: 0, done: 0, total: 2 }],
  });
  qc.setQueryData<ApiComment[]>(['comments', 't1'], [{ id: 'cm1', taskId: 't1', userId: 'me', body: 'On it', createdAt: NOW }]);
  qc.setQueryData<ApiAssignee[]>(['assignees', 't1'], [{ id: 'u1', username: 'ann', email: 'ann@acme.test', firstName: 'Ann', lastName: 'Lee' }]);
  qc.setQueryData(['directory'], [
    { id: 'u1', username: 'ann', firstName: 'Ann', lastName: 'Lee' },
    { id: 'u2', username: 'bo', firstName: 'Bo', lastName: 'Diaz' },
  ]);
}

beforeEach(() => {
  qc = new QueryClient();
  outbox = createOutbox(memoryOfflineStore(), vi.fn(), { locks: null });
  env.mode = 'installed';
  env.session = { userId: 'me', outbox, qc };
  online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  seed();
});
afterEach(() => vi.restoreAllMocks());

const queued = () => outbox.list();
const network = () => new TypeError('Failed to fetch');

describe('runOrQueue: when it queues, and when it does not', () => {
  it('installed + offline: queued, the cache changed at once, the online call never made', async () => {
    const call = vi.fn();
    const apply = vi.fn();
    const r = await runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'x' }, online: call, apply, label: 'Edit' });
    expect(r).toBe('queued');
    expect(call).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledWith(qc);
    expect(await queued()).toHaveLength(1);
  });

  it('installed + the request fails with no connection: queued instead of failing', async () => {
    online.mockReturnValue(true);
    const call = vi.fn().mockRejectedValue(network());
    const r = await runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'x' }, online: call, apply: vi.fn(), label: 'Edit' });
    expect(r).toBe('queued');
    expect(call).toHaveBeenCalledTimes(1);
    expect(await queued()).toHaveLength(1);
  });

  it('installed + online: an error that is not a lost connection (a bug, a parse failure) is the page’s, as before', async () => {
    online.mockReturnValue(true);
    const bug = new Error('Cannot read properties of undefined');
    await expect(runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'x' }, online: () => Promise.reject(bug), apply: vi.fn(), label: 'Edit' })).rejects.toBe(bug);
    const cut = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
    expect(await runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'y' }, online: () => Promise.reject(cut), apply: vi.fn(), label: 'Edit' })).toBe('queued');
    expect((await queued()).map((i) => i.payload)).toEqual([{ title: 'y' }]);
  });

  it('installed + online: the old call exactly as today (its answer, its refusal), nothing queued or applied', async () => {
    online.mockReturnValue(true);
    const apply = vi.fn();
    const answer = task({ title: 'Saved' });
    expect(await runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: {}, online: async () => answer, apply, label: 'Edit' })).toBe(answer);
    const refusal = new ApiError(403, 'FORBIDDEN', 'No');
    await expect(runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: {}, online: () => Promise.reject(refusal), apply, label: 'Edit' })).rejects.toBe(refusal);
    expect(apply).not.toHaveBeenCalled();
    expect(await queued()).toEqual([]);
  });

  it('a normal tab never queues: offline the call is made and its failure is the page’s, as today', async () => {
    env.mode = 'tab';
    const fail = network();
    const call = vi.fn().mockRejectedValue(fail);
    const apply = vi.fn();
    await expect(runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: {}, online: call, apply, label: 'Edit' })).rejects.toBe(fail);
    expect(call).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    expect(await queued()).toEqual([]);
  });

  it('installed but no offline copy here (turned off, not opened): the old call', async () => {
    env.session = null;
    const fail = network();
    await expect(runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: {}, online: () => Promise.reject(fail), apply: vi.fn(), label: 'Edit' })).rejects.toBe(fail);
  });

  it('the device can’t keep the change (storage full): says so, and nothing changes on screen', async () => {
    vi.spyOn(outbox, 'add').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    const apply = vi.fn();
    await expect(runOrQueue({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: {}, online: vi.fn(), apply, label: 'Edit' })).rejects.toThrow('Can’t save offline on this device');
    expect(apply).not.toHaveBeenCalled();
  });

  it('client ids fit the server’s X-Client-Id rule', () => {
    const id = newClientId();
    expect(id).toMatch(/^[A-Za-z0-9_.:-]{1,40}$/);
    expect(newClientId()).not.toBe(id);
  });
});

describe('each kind: offline → queued with what the server needs, and the cache shows it "Waiting to send"', () => {
  it('task.update: the fields changed, base = each as the person saw it', async () => {
    const online = vi.fn();
    expect(await runOrQueue(taskUpdateAction('t1', { title: 'Fix the north gate', dueDate: null }, online))).toBe('queued');
    expect(online).not.toHaveBeenCalled();
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'Fix the north gate', dueDate: null }, base: { title: 'Fix the gate', dueDate: '2026-12-20T00:00:00.000Z' } });
    expect(item!.label).toContain('ACME-7');
    expect(qc.getQueryData(['task', 't1'])).toMatchObject({ title: 'Fix the north gate', dueDate: null, offlinePending: true });
    expect(qc.getQueryData<ApiTask[]>(['my-tasks'])![0]).toMatchObject({ title: 'Fix the north gate', offlinePending: true });
  });

  it('task.move: the column, and the status shown from the cached columns', async () => {
    expect(await runOrQueue(taskMoveAction('t1', 'c-done', vi.fn()))).toBe('queued');
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'task.move', target: { type: 'task', id: 't1' }, payload: { columnId: 'c-done' } });
    expect(item!.base).toBeUndefined();
    expect(qc.getQueryData(['task', 't1'])).toMatchObject({ columnId: 'c-done', columnCategory: 'DONE', offlinePending: true });
  });

  it('task.create: its own client id (target and X-Client-Id), the form’s key, and it shows at once under that id', async () => {
    qc.setQueryData(['tasks', 'all'], [task()]);
    const input = { projectId: 'p1', columnId: 'c-todo', title: 'Order paint', assigneeIds: ['me'] };
    expect(await runOrQueue(taskCreateAction(input, { clientId: 'cl-task-1', idempotencyKey: 'form-key-1' }, vi.fn()))).toBe('queued');
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'task.create', target: { type: 'task', id: 'cl-task-1' }, clientId: 'cl-task-1', idempotencyKey: 'form-key-1', payload: input });
    expect(qc.getQueryData(['task', 'cl-task-1'])).toMatchObject({ id: 'cl-task-1', title: 'Order paint', projectId: 'p1', offlinePending: true });
    expect(qc.getQueryData<ApiTask[]>(['tasks', 'all'])!.map((t) => t.id)).toEqual(['cl-task-1', 't1']);
    expect(qc.getQueryData<ApiTask[]>(['my-tasks'])!.map((t) => t.id)).toContain('cl-task-1');
  });

  it('checklist.add: a client id, the place, and the item shown after the one it was added after', async () => {
    expect(await runOrQueue(checklistAddAction('t1', 'Paint them', { listId: 'l1', afterId: 'i1' }, 'cl-item-1', vi.fn()))).toBe('queued');
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'checklist.add', target: { type: 'task', id: 't1' }, clientId: 'cl-item-1', payload: { text: 'Paint them', listId: 'l1', afterId: 'i1' } });
    const list = qc.getQueryData<ApiChecklist>(['checklist', 't1'])!;
    expect(list.items.map((i) => i.id)).toEqual(['i1', 'cl-item-1', 'i2']);
    expect(list.items[1]).toMatchObject({ text: 'Paint them', done: false, offlinePending: true });
  });

  it('checklist.update (tick, rename): the field, base as seen, the task it is on as a routing id', async () => {
    await runOrQueue(checklistUpdateAction('t1', 'i1', { done: true }, vi.fn()));
    await runOrQueue(checklistUpdateAction('t1', 'i2', { text: 'Fit the hinges' }, vi.fn()));
    const [tick, rename] = await queued();
    expect(tick).toMatchObject({ kind: 'checklist.update', target: { type: 'checklistItem', id: 'i1' }, payload: { taskId: 't1', done: true }, base: { done: false } });
    expect(rename).toMatchObject({ payload: { taskId: 't1', text: 'Fit the hinges' }, base: { text: 'Fit them' } });
    const items = qc.getQueryData<ApiChecklist>(['checklist', 't1'])!.items;
    expect(items[0]).toMatchObject({ done: true, offlinePending: true });
    expect(items[1]).toMatchObject({ text: 'Fit the hinges', offlinePending: true });
  });

  it('checklist.remove: gone from the list at once (with what is under it)', async () => {
    qc.setQueryData<ApiChecklist>(['checklist', 't1'], (c) => ({ ...c!, items: [...c!.items, { id: 'i3', taskId: 't1', text: 'Sub', done: false, position: 0, listId: 'l1', parentId: 'i1', depth: 1 }] }));
    await runOrQueue(checklistRemoveAction('t1', 'i1', vi.fn()));
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'checklist.remove', target: { type: 'checklistItem', id: 'i1' }, payload: { taskId: 't1' } });
    expect(qc.getQueryData<ApiChecklist>(['checklist', 't1'])!.items.map((i) => i.id)).toEqual(['i2']);
  });

  it('comment.add: a client id, a reply’s parent, and the comment shown as mine', async () => {
    expect(await runOrQueue(commentAddAction('t1', 'Done by Friday', { parentId: 'cm1' }, 'cl-cm-1', vi.fn()))).toBe('queued');
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'comment.add', target: { type: 'task', id: 't1' }, clientId: 'cl-cm-1', payload: { body: 'Done by Friday', parentId: 'cm1' } });
    expect(qc.getQueryData<ApiComment[]>(['comments', 't1'])!.at(-1)).toMatchObject({ id: 'cl-cm-1', userId: 'me', body: 'Done by Friday', parentId: 'cm1', offlinePending: true });
  });

  it('comment.edit: the text, base = the text as seen', async () => {
    await runOrQueue(commentEditAction('t1', 'cm1', 'On it now', vi.fn()));
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'comment.edit', target: { type: 'comment', id: 'cm1' }, payload: { taskId: 't1', body: 'On it now' }, base: { body: 'On it' } });
    expect(qc.getQueryData<ApiComment[]>(['comments', 't1'])![0]).toMatchObject({ body: 'On it now', offlinePending: true });
  });

  it('assignees.merge: add/remove as a diff, base = the people before', async () => {
    await runOrQueue(assigneesAction('t1', { add: ['u2'], remove: ['u1'] }, vi.fn()));
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'assignees.merge', target: { type: 'task', id: 't1' }, payload: { add: ['u2'], remove: ['u1'] }, base: ['u1'] });
    expect(qc.getQueryData<ApiAssignee[]>(['assignees', 't1'])!.map((a) => a.id)).toEqual(['u2']);
    expect(qc.getQueryData<ApiTask>(['task', 't1'])!.assignees).toEqual([{ id: 'u2', name: 'Bo Diaz', avatarUrl: null }]);
  });

  it('categories.merge: add/remove as a diff, base = the categories before; shown at once', async () => {
    qc.setQueryData(['task', 't1'], { ...task(), categories: [{ id: 'k1', name: 'Civil', color: 'teal', retired: false }] });
    qc.setQueryData(['categories', 'p1'], { requireCategory: false, canManage: false, categories: [{ id: 'k1', name: 'Civil', color: 'teal' }, { id: 'k2', name: 'HSE', color: 'red' }] });
    await runOrQueue(categoriesAction('t1', { add: ['k2'], remove: ['k1'] }, vi.fn()));
    const [item] = await queued();
    expect(item).toMatchObject({ kind: 'categories.merge', target: { type: 'task', id: 't1' }, payload: { add: ['k2'], remove: ['k1'] }, base: ['k1'] });
    expect(qc.getQueryData<ApiTask>(['task', 't1'])!.categories!.map((c) => c.name)).toEqual(['HSE']);
  });

  it('a second offline edit’s base is what the person saw then (the first one’s change)', async () => {
    await runOrQueue(taskUpdateAction('t1', { title: 'One' }, vi.fn()));
    await runOrQueue(taskUpdateAction('t1', { title: 'Two' }, vi.fn()));
    expect((await queued()).map((i) => i.base)).toEqual([{ title: 'Fix the gate' }, { title: 'One' }]);
  });
});

describe('each kind online, and in a tab: the old call untouched', () => {
  const builders = [
    () => taskUpdateAction('t1', { title: 'x' }, vi.fn().mockResolvedValue('answer')),
    () => taskMoveAction('t1', 'c-done', vi.fn().mockResolvedValue('answer')),
    () => taskCreateAction({ projectId: 'p1', columnId: 'c-todo', title: 'x' }, { clientId: 'cl-1' }, vi.fn().mockResolvedValue('answer')),
    () => checklistAddAction('t1', 'x', {}, 'cl-2', vi.fn().mockResolvedValue('answer')),
    () => checklistUpdateAction('t1', 'i1', { done: true }, vi.fn().mockResolvedValue('answer')),
    () => checklistRemoveAction('t1', 'i1', vi.fn().mockResolvedValue('answer')),
    () => commentAddAction('t1', 'x', undefined, 'cl-3', vi.fn().mockResolvedValue('answer')),
    () => commentEditAction('t1', 'cm1', 'x', vi.fn().mockResolvedValue('answer')),
    () => assigneesAction('t1', { add: ['u2'], remove: [] }, vi.fn().mockResolvedValue('answer')),
  ];

  it('online: the call made once, its answer returned, nothing queued, the cache as it was', async () => {
    online.mockReturnValue(true);
    const before = JSON.stringify(qc.getQueryCache().getAll().map((q) => q.state.data));
    for (const make of builders) {
      const action = make();
      expect(await runOrQueue(action)).toBe('answer');
      expect(action.online).toHaveBeenCalledTimes(1);
    }
    expect(await queued()).toEqual([]);
    expect(JSON.stringify(qc.getQueryCache().getAll().map((q) => q.state.data))).toBe(before);
  });

  it('tab mode, offline: never queued (the call is made, as today)', async () => {
    env.mode = 'tab';
    for (const make of builders) {
      const action = make();
      expect(await runOrQueue(action)).toBe('answer');
      expect(action.online).toHaveBeenCalledTimes(1);
    }
    expect(await queued()).toEqual([]);
  });
});
