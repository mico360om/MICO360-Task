import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ApiTask } from '../../api/tasks';
import type { OutboxItem } from './outbox';
import { applyChange, clearWaitingMarks, reapplyPending } from './optimistic';

const NOW = '2026-12-11T08:00:00.000Z';
const task = (id: string, over: Partial<ApiTask> = {}): ApiTask =>
  ({ id, key: `ACME-${id}`, title: `Task ${id}`, description: null, projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: NOW, updatedAt: NOW, ...over }) as ApiTask;
const columns = [
  { id: 'c1', name: 'To do', category: 'TODO', position: 0 },
  { id: 'c2', name: 'Done', category: 'DONE', position: 1 },
];
type View = { columns: Array<{ id: string; tasks: Array<{ key: string; title: string }> }>; tasks: ApiTask[]; apiColumns: typeof columns; idByKey: Record<string, string> };

function boardView(qc: QueryClient, tasks: ApiTask[]) {
  qc.setQueryData(['board', 'p1', '2026-12-11'], { columns: [], idByKey: {}, apiColumns: columns, tasks });
  // composed as the page does it
  applyChange(qc, { kind: 'task.update', target: { type: 'task', id: tasks[0]!.id }, payload: {} });
  clearWaitingMarks(qc);
}

describe('optimistic changes on the board page’s own view', () => {
  it('a task made offline shows as a card in its column', () => {
    const qc = new QueryClient();
    boardView(qc, [task('1')]);
    applyChange(qc, { kind: 'task.create', target: { type: 'task', id: 'cl-1' }, clientId: 'cl-1', payload: { projectId: 'p1', columnId: 'c2', title: 'Order paint' } });
    const view = qc.getQueryData<View>(['board', 'p1', '2026-12-11'])!;
    expect(view.columns.find((c) => c.id === 'c2')!.tasks.map((t) => t.title)).toEqual(['Order paint']);
    expect(view.idByKey['…']).toBe('cl-1');
  });

  it('a card edited offline shows its new title; a move the board already placed keeps its place', () => {
    const qc = new QueryClient();
    boardView(qc, [task('1'), task('2')]);
    applyChange(qc, { kind: 'task.update', target: { type: 'task', id: '1' }, payload: { title: 'Renamed' } });
    let view = qc.getQueryData<View>(['board', 'p1', '2026-12-11'])!;
    expect(view.columns[0]!.tasks.map((t) => t.title)).toEqual(['Renamed', 'Task 2']);
    // The board's drag put card 2 first in Done already: the move doesn't rebuild over it.
    const placed = { ...view, columns: [{ ...view.columns[0]!, tasks: [view.columns[0]!.tasks[0]!] }, { ...view.columns[1]!, tasks: [view.columns[0]!.tasks[1]!] }] };
    qc.setQueryData(['board', 'p1', '2026-12-11'], placed);
    const before = qc.getQueryData<View>(['board', 'p1', '2026-12-11'])!.columns;
    applyChange(qc, { kind: 'task.move', target: { type: 'task', id: '2' }, payload: { columnId: 'c2' } });
    view = qc.getQueryData<View>(['board', 'p1', '2026-12-11'])!;
    expect(view.columns).toBe(before);
    expect(view.columns[1]!.tasks.map((t) => t.key)).toEqual(['ACME-2']);
    expect(view.tasks.find((t) => t.id === '2')).toMatchObject({ columnId: 'c2', columnCategory: 'DONE', offlinePending: true });
  });
});

describe('reapplyPending', () => {
  it('takes old marks off, then puts the waiting changes back, oldest first', () => {
    const qc = new QueryClient();
    qc.setQueryData(['task', '1'], { ...task('1'), offlinePending: true });
    qc.setQueryData(['task', '2'], task('2'));
    const item = (id: string, queuedAt: number, title: string, state: OutboxItem['state'] = 'pending') =>
      ({ id, kind: 'task.update', target: { type: 'task', id: '2' }, payload: { title }, madeAt: NOW, syncToken: null, idempotencyKey: id, queuedAt, attempts: 0, state, label: '' }) as OutboxItem;
    reapplyPending(qc, [item('b', 2, 'Second'), item('a', 1, 'First'), item('c', 3, 'Refused', 'failed')]);
    expect(qc.getQueryData(['task', '1'])).not.toHaveProperty('offlinePending');
    expect(qc.getQueryData(['task', '2'])).toMatchObject({ title: 'Second', offlinePending: true });
  });
});
describe('e2e fix 5: things added offline keep their mark through reapplyPending', () => {
  const queued = (kind: OutboxItem['kind'], target: OutboxItem['target'], payload: Record<string, unknown>, clientId: string, i = 1): OutboxItem =>
    ({ id: `o${i}`, kind, target, payload, clientId, madeAt: NOW, syncToken: null, idempotencyKey: `k${i}`, queuedAt: i, attempts: 0, state: 'pending', label: '' }) as OutboxItem;

  it('a checklist item, comment, photo, meeting note and action item added offline are marked again (applied twice, as each sync does)', () => {
    const qc = new QueryClient();
    qc.setQueryData(['checklist', 't1'], { items: [], lists: [{ id: 'l1' }], done: 0, total: 0, progress: 0 });
    qc.setQueryData(['comments', 't1'], []);
    qc.setQueryData(['attachments', 't1'], []);
    qc.setQueryData(['meeting', 'm1'], { id: 'm1', projectId: 'p1' });
    qc.setQueryData(['meeting', 'm1', 'notes'], []);
    qc.setQueryData(['meeting', 'm1', 'action-items'], []);
    const items = [
      queued('checklist.add', { type: 'task', id: 't1' }, { text: 'Seal check' }, 'ci1', 1),
      queued('comment.add', { type: 'task', id: 't1' }, { body: 'Hello' }, 'cm1', 2),
      queued('file.upload', { type: 'task', id: 't1' }, { name: 'photo.png', mimeType: 'image/png', sizeBytes: 3 }, 'f1', 3),
      queued('note.add', { type: 'meeting', id: 'm1' }, { meetingId: 'm1', body: 'A note' }, 'n1', 4),
      queued('actionItem.add', { type: 'meeting', id: 'm1' }, { meetingId: 'm1', description: 'Order valve' }, 'a1', 5),
    ];
    reapplyPending(qc, items, { meId: 'me' });
    reapplyPending(qc, items, { meId: 'me' });
    const marked = (key: unknown[], id: string) => (qc.getQueryData<Array<Record<string, unknown>>>(key) ?? []).filter((r) => r.id === id);
    expect(qc.getQueryData<{ items: Array<Record<string, unknown>> }>(['checklist', 't1'])!.items).toEqual([expect.objectContaining({ id: 'ci1', offlinePending: true })]);
    for (const [key, id] of [[['comments', 't1'], 'cm1'], [['attachments', 't1'], 'f1'], [['meeting', 'm1', 'notes'], 'n1'], [['meeting', 'm1', 'action-items'], 'a1']] as Array<[unknown[], string]>) {
      expect(marked(key, id), id).toEqual([expect.objectContaining({ id, offlinePending: true })]);
    }
  });

  it('a task made offline stays marked in its lists too', () => {
    const qc = new QueryClient();
    qc.setQueryData(['tasks', 'all'], []);
    const it1 = queued('task.create', { type: 'task', id: 'ct1' }, { projectId: 'p1', columnId: 'c1', title: 'Order paint' }, 'ct1');
    reapplyPending(qc, [it1]);
    reapplyPending(qc, [it1]);
    expect(qc.getQueryData<ApiTask[]>(['tasks', 'all'])).toEqual([expect.objectContaining({ id: 'ct1', offlinePending: true })]);
  });

  it('a row the server already has under that id (a later refresh) is marked again only, not changed', () => {
    const qc = new QueryClient();
    qc.setQueryData(['comments', 't1'], [{ id: 'cm1', body: 'As the server cleaned it', userId: 'me' }]);
    reapplyPending(qc, [queued('comment.add', { type: 'task', id: 't1' }, { body: 'Hello' }, 'cm1')], { meId: 'me' });
    expect(qc.getQueryData(['comments', 't1'])).toEqual([{ id: 'cm1', body: 'As the server cleaned it', userId: 'me', offlinePending: true }]);
  });
});

describe('the project page’s slim Overview list (speed, Dec 2026)', () => {
  it('a task made offline shows in the project’s Overview rows too', () => {
    const qc = new QueryClient();
    qc.setQueryData(['project-tasks', 'p1', 'summary'], [task('1')]);
    applyChange(qc, { kind: 'task.create', target: { type: 'task', id: 'cl-9' }, clientId: 'cl-9', payload: { projectId: 'p1', columnId: 'c1', title: 'Order paint' } });
    expect(qc.getQueryData<ApiTask[]>(['project-tasks', 'p1', 'summary'])!.map((t) => t.title)).toEqual(['Order paint', 'Task 1']);
  });
});
