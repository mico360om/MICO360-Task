import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { ApiTask } from '../../api/tasks';
import type { ApiComment } from '../../api/comments';
import { memoryOfflineStore } from './db';
import { createOutbox, type NewOutboxItem } from './outbox';
import type { SendResult } from './send';
import { applyChange } from './optimistic';
import { followOutbox } from './follow';
import { forgetCreatedIds, realIdOf } from './created-ids';

const NOW = '2026-12-11T08:00:00.000Z';
const task = (id: string, over: Partial<ApiTask> = {}): ApiTask =>
  ({ id, key: `ACME-${id}`, title: 'Old title', description: null, projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: NOW, updatedAt: NOW, ...over }) as ApiTask;
const answer = (status: number, body: unknown): SendResult => ({ status, body, headers: {} });

function world(reply: (item: unknown) => SendResult = () => answer(200, { data: {} })) {
  const qc = new QueryClient();
  const outbox = createOutbox(memoryOfflineStore(), async (item) => reply(item), { locks: null });
  const stop = followOutbox(qc, outbox, { meId: 'me' });
  /** Queue a change and show it, as runOrQueue does. */
  const make = async (change: NewOutboxItem) => {
    const item = await outbox.add(change);
    applyChange(qc, item, { meId: 'me' });
    await Promise.resolve();
    return item;
  };
  return { qc, outbox, stop, make };
}

afterEach(() => forgetCreatedIds());

describe('followOutbox: a change that will not be sent leaves the screen', () => {
  it('a discarded comment written offline disappears', async () => {
    const w = world();
    w.qc.setQueryData<ApiComment[]>(['comments', 't1'], [{ id: 'cm1', taskId: 't1', userId: 'me', body: 'On it', createdAt: NOW }]);
    const item = await w.make({ kind: 'comment.add', target: { type: 'task', id: 't1' }, payload: { body: 'Done by Friday' }, clientId: 'cl-cm', label: '' });
    expect(w.qc.getQueryData<ApiComment[]>(['comments', 't1'])!.map((c) => c.id)).toEqual(['cm1', 'cl-cm']);
    await w.outbox.discard(item.id);
    expect(w.qc.getQueryData<ApiComment[]>(['comments', 't1'])!.map((c) => c.id)).toEqual(['cm1']);
    w.stop();
  });

  it('a title edit the server refused goes back to what the person saw, unmarked', async () => {
    const w = world(() => answer(403, { error: { code: 'FORBIDDEN', message: 'No' } }));
    w.qc.setQueryData(['task', 't1'], task('t1'));
    w.qc.setQueryData(['my-tasks'], [task('t1')]);
    await w.make({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'New title' }, base: { title: 'Old title' }, label: '' });
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])!.title).toBe('New title');
    await w.outbox.flush();
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])).toMatchObject({ title: 'Old title' });
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])).not.toHaveProperty('offlinePending');
    expect(w.qc.getQueryData<ApiTask[]>(['my-tasks'])![0]!.title).toBe('Old title');
    w.stop();
  });

  it('a "Keep theirs" settles it the same way, and a refused offline-created task goes from the lists', async () => {
    const w = world(() => answer(409, { error: { code: 'EDIT_CONFLICT', message: 'x', clashes: [{ field: 'title', mine: 'New title', theirs: 'Their title', changedBy: null, changedAt: null }], applied: [] } }));
    w.qc.setQueryData(['task', 't1'], task('t1'));
    w.qc.setQueryData(['tasks', 'all'], [task('t1')]);
    const edit = await w.make({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'New title' }, base: { title: 'Old title' }, label: '' });
    await w.outbox.flush();
    // Held as a clash: still mine on screen.
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])!.title).toBe('New title');
    await w.outbox.resolve(edit.id, 'theirs');
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])!.title).toBe('Old title');
    const made = await w.make({ kind: 'task.create', target: { type: 'task', id: 'cl-t' }, payload: { projectId: 'p1', columnId: 'c1', title: 'Order paint' }, clientId: 'cl-t', label: '' });
    expect(w.qc.getQueryData<ApiTask[]>(['tasks', 'all'])!.map((t) => t.id)).toEqual(['cl-t', 't1']);
    await w.outbox.discard(made.id);
    expect(w.qc.getQueryData<ApiTask[]>(['tasks', 'all'])!.map((t) => t.id)).toEqual(['t1']);
    expect(w.qc.getQueryData(['task', 'cl-t'])).toBeUndefined();
    w.stop();
  });
});

describe('followOutbox: a server read landing after the sync never hides a waiting change', () => {
  it('the page’s own refetch comes back with the server copy; the waiting edit is put back on top of it', async () => {
    const w = world();
    let release!: () => void;
    const server = vi.fn(() => new Promise<ApiTask>((r) => (release = () => r(task('t1', { title: 'Server title' })))));
    w.qc.setQueryData(['task', 't1'], task('t1'));
    const observer = new QueryObserver(w.qc, { queryKey: ['task', 't1'], queryFn: server, staleTime: Infinity });
    const off = observer.subscribe(() => {});
    await w.make({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'Mine' }, base: { title: 'Old title' }, label: '' });
    // The refetch starts (an invalidation), then lands only later.
    const refetch = w.qc.invalidateQueries({ queryKey: ['task', 't1'] });
    await vi.waitFor(() => expect(server).toHaveBeenCalled());
    release();
    await refetch;
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])).toMatchObject({ title: 'Mine', offlinePending: true });
    off();
    w.stop();
  });
});

describe('followOutbox: only the changes a read covers are put back', () => {
  it('a read of another task leaves this task’s copy alone', async () => {
    const w = world();
    w.qc.setQueryData(['task', 't1'], task('t1'));
    await w.make({ kind: 'task.update', target: { type: 'task', id: 't1' }, payload: { title: 'Mine' }, base: { title: 'Old title' }, label: '' });
    // A page put t1's server copy in by hand (not a read): it stays as it is until t1 itself is read.
    w.qc.setQueryData(['task', 't1'], task('t1', { title: 'Server title' }));
    await w.qc.fetchQuery({ queryKey: ['task', 't2'], queryFn: async () => task('t2') });
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])!.title).toBe('Server title');
    await w.qc.fetchQuery({ queryKey: ['task', 't1'], queryFn: async () => task('t1', { title: 'Server title' }), staleTime: 0 });
    expect(w.qc.getQueryData<ApiTask>(['task', 't1'])!.title).toBe('Mine');
    // A list read covers every task in it.
    w.qc.setQueryData(['task', 't1'], task('t1', { title: 'Server title' }));
    await w.qc.fetchQuery({ queryKey: ['my-tasks'], queryFn: async () => [task('t1', { title: 'Server title' })] });
    expect(w.qc.getQueryData<ApiTask[]>(['my-tasks'])![0]!.title).toBe('Mine');
    w.stop();
  });
});

describe('followOutbox: a create sent becomes the server’s row', () => {
  it('the client id’s rows are swapped for the real one and an open panel can follow it', async () => {
    const w = world(() => answer(201, { data: task('t-real', { title: 'Order paint', key: 'ACME-9' }) }));
    w.qc.setQueryData(['tasks', 'all'], [task('t1')]);
    await w.make({ kind: 'task.create', target: { type: 'task', id: 'cl-t' }, payload: { projectId: 'p1', columnId: 'c1', title: 'Order paint' }, clientId: 'cl-t', label: '' });
    await w.outbox.flush();
    expect(w.qc.getQueryData(['task', 'cl-t'])).toBeUndefined();
    expect(w.qc.getQueryData<ApiTask>(['task', 't-real'])).toMatchObject({ key: 'ACME-9' });
    expect(w.qc.getQueryData<ApiTask[]>(['tasks', 'all'])!.map((t) => t.id)).toEqual(['t-real', 't1']);
    expect(realIdOf('cl-t')).toBe('t-real');
    w.stop();
  });
});
