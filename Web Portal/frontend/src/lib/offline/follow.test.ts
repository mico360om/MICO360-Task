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

describe('followOutbox: meeting notes, action items and attendance (Task 12)', () => {
  const note = (id: string, body: string) => ({ id, meetingId: 'm1', authorId: 'u2', type: 'DISCUSSION', body, bodyFormat: 'RICH', highlighted: false, createdAt: NOW, editedAt: null, version: 1 });

  it('a read of the meeting’s notes landing later puts the waiting edit and the new note back on top', async () => {
    const w = world();
    w.qc.setQueryData(['meeting', 'm1', 'notes'], [note('n1', '<p>Old</p>')]);
    await w.make({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: '<p>Mine</p>', format: 'RICH', baseVersion: 1 }, base: { body: '<p>Old</p>', format: 'RICH' }, label: '' });
    await w.make({ kind: 'note.add', target: { type: 'meeting', id: 'm1' }, payload: { body: '<p>New</p>', format: 'RICH' }, clientId: 'cl-n', label: '' });
    await w.qc.fetchQuery({ queryKey: ['meeting', 'm1', 'notes'], queryFn: async () => [note('n1', '<p>Theirs</p>')], staleTime: 0 });
    const shown = w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'notes'])!;
    expect(shown.map((n) => [n.id, n.body, n.offlinePending])).toEqual([['n1', '<p>Mine</p>', true], ['cl-n', '<p>New</p>', true]]);
    // Another meeting's read leaves these alone.
    w.qc.setQueryData(['meeting', 'm1', 'notes'], [note('n1', '<p>Server</p>')]);
    await w.qc.fetchQuery({ queryKey: ['meeting', 'm2', 'notes'], queryFn: async () => [] });
    expect(w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'notes'])![0]!.body).toBe('<p>Server</p>');
    w.stop();
  });

  it('an action item made offline becomes the server’s when sent; a refused attendance goes back to what was seen', async () => {
    let n = 0;
    const w = world(() => (++n === 1 ? answer(201, { data: { id: 'a-real', meetingId: 'm1', description: 'Order rebar', status: 'OPEN' } }) : answer(403, { error: { code: 'FORBIDDEN', message: 'No' } })));
    w.qc.setQueryData(['meeting', 'm1', 'action-items'], []);
    w.qc.setQueryData(['meeting', 'm1', 'attendees'], [{ id: 'at1', meetingId: 'm1', attendance: 'INVITED' }]);
    await w.make({ kind: 'actionItem.add', target: { type: 'meeting', id: 'm1' }, payload: { description: 'Order rebar' }, clientId: 'cl-a', label: '' });
    await w.make({ kind: 'attendance.set', target: { type: 'meeting', id: 'm1' }, payload: { attendeeId: 'at1', attendance: 'PRESENT' }, base: { attendance: 'INVITED' }, label: '' });
    expect(w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'attendees'])![0]!.attendance).toBe('PRESENT');
    await w.outbox.flush();
    expect(w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'action-items'])!.map((i) => i.id)).toEqual(['a-real']);
    expect(realIdOf('cl-a')).toBe('a-real');
    expect(w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'attendees'])![0]).toMatchObject({ attendance: 'INVITED' });
    w.stop();
  });
});

describe('followOutbox: a sent meeting change takes the server’s answer (fix round 1)', () => {
  const note = (id: string, body: string, version: number) => ({ id, meetingId: 'm1', authorId: 'me', type: 'DISCUSSION', body, bodyFormat: 'RICH', highlighted: false, createdAt: NOW, editedAt: null, version });

  it('the note shows the server’s version and cleaned words, unmarked; a later waiting edit stays on top', async () => {
    let n = 0;
    const w = world(() => (++n === 1 ? answer(200, { data: note('n1', '<p class="x">A</p>', 4) }) : answer(0, null)));
    w.qc.setQueryData(['meeting', 'm1', 'notes'], [note('n1', '<p>Was</p>', 3), note('n2', '<p>Other</p>', 1)]);
    await w.make({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: '<p>A</p>', format: 'RICH', baseVersion: 3 }, base: { body: '<p>Was</p>', format: 'RICH' }, label: '' });
    await w.make({ kind: 'note.edit', target: { type: 'note', id: 'n2' }, payload: { meetingId: 'm1', highlighted: true, baseVersion: 1 }, base: { highlighted: false }, label: '' });
    await w.outbox.flush();
    const [n1, n2] = w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'notes'])!;
    expect(n1).toMatchObject({ body: '<p class="x">A</p>', version: 4 });
    expect(n1).not.toHaveProperty('offlinePending');
    expect(n2).toMatchObject({ highlighted: true, offlinePending: true });
    w.stop();
  });

  it('a newer copy already cached (a later version) is not overwritten by an older answer (fix round 2)', async () => {
    const w = world(() => answer(200, { data: note('n1', '<p>Mine</p>', 4) }));
    w.qc.setQueryData(['meeting', 'm1', 'notes'], [note('n1', '<p>Was</p>', 3)]);
    await w.make({ kind: 'note.edit', target: { type: 'note', id: 'n1' }, payload: { meetingId: 'm1', body: '<p>Mine</p>', format: 'RICH', baseVersion: 3 }, base: { body: '<p>Was</p>', format: 'RICH' }, label: '' });
    // A refresh brought a colleague's later edit while mine was on its way.
    w.qc.setQueryData(['meeting', 'm1', 'notes'], [note('n1', '<p>Theirs after</p>', 5)]);
    await w.outbox.flush();
    expect(w.qc.getQueryData<Array<Record<string, unknown>>>(['meeting', 'm1', 'notes'])![0]).toMatchObject({ body: '<p>Theirs after</p>', version: 5 });
    w.stop();
  });

  it('an action item’s update: the server’s row (its version) in every list', async () => {
    const row = { id: 'a1', meetingId: 'm1', description: 'Crane', status: 'OPEN', version: 2 };
    const w = world(() => answer(200, { data: { ...row, status: 'COMPLETED', version: 3, completedAt: NOW } }));
    w.qc.setQueryData(['meeting', 'm1', 'action-items'], [row]);
    w.qc.setQueryData(['my-action-items', 'open'], [row]);
    await w.make({ kind: 'actionItem.update', target: { type: 'actionItem', id: 'a1' }, payload: { meetingId: 'm1', status: 'COMPLETED', baseVersion: 2 }, base: { status: 'OPEN' }, label: '' });
    await w.outbox.flush();
    for (const key of [['meeting', 'm1', 'action-items'], ['my-action-items', 'open']]) {
      const [r] = w.qc.getQueryData<Array<Record<string, unknown>>>(key)!;
      expect(r).toMatchObject({ status: 'COMPLETED', version: 3 });
      expect(r).not.toHaveProperty('offlinePending');
    }
    w.stop();
  });
});
