import { describe, it, expect, vi } from 'vitest';
import { createStatusChangeEffects, type StatusEffectsDeps } from './task-status-effects';
import type { TaskRecord } from './task-repository';

const NOW = new Date('2026-10-24T06:00:00Z');
const COLUMNS: Record<string, { name: string; category: string }> = {
  todo: { name: 'To do', category: 'TODO' },
  doing: { name: 'Doing', category: 'IN_PROGRESS' },
  done: { name: 'Finished', category: 'DONE' },
};
const task = (over: Partial<TaskRecord> = {}): TaskRecord => ({
  id: 't1', key: 'OPS-17', title: 'Inspect the rig', description: null, projectId: 'ops', columnId: 'done', position: 0, priority: 'NORMAL', startDate: null, dueDate: null,
  estimatedHours: null, actualHours: null, progress: 100, createdById: 'aisha', completedAt: NOW, recurrenceRule: null, recurrenceParentId: null, boardDate: null,
  version: 2, createdAt: NOW, updatedAt: NOW, ...over,
});

function world(over: Partial<StatusEffectsDeps> = {}) {
  const deps = {
    column: vi.fn(async (id: string) => COLUMNS[id] ?? null),
    nextCopy: vi.fn(async () => ({ id: 'copy1' })),
    announceCopy: vi.fn(async () => {}),
    followActionItems: vi.fn(async () => {}),
    recipients: vi.fn(async () => ['omar']),
    notify: vi.fn(async () => undefined),
    record: vi.fn(async () => undefined),
    onError: vi.fn(),
    ...over,
  };
  return { deps, statusChanged: createStatusChangeEffects(deps) };
}

// 1.23.7: a task reaching Done (not waiting for the team's approval) — or approved there — may be waiting for
// a client's sign-off: the client notices are asked (they check the task is shared and not accepted yet).
describe('ready for a client’s sign-off', () => {
  it('moving into Done, or an approval that finishes it, asks; anything else does not', async () => {
    const w = world({ clientReady: vi.fn(async () => undefined) });
    await w.statusChanged(task(), 'doing', 'aisha');
    expect(w.deps.clientReady).toHaveBeenCalledWith('t1');
    await w.statusChanged(task(), 'done', 'aisha', { approval: 'APPROVED' });
    await w.statusChanged(task(), 'done', 'aisha', { approval: 'SWITCHED_OFF' });
    expect(w.deps.clientReady).toHaveBeenCalledTimes(3);
    await w.statusChanged(task({ columnId: 'done' }), 'doing', 'aisha', { approval: 'REQUESTED' });
    await w.statusChanged(task({ columnId: 'doing', completedAt: null }), 'todo', 'aisha');
    await w.statusChanged(task(), 'done', 'aisha'); // a reorder in Done
    expect(w.deps.clientReady).toHaveBeenCalledTimes(3);
  });

  it('even quietly (a move that sends its own notice), and a failure there is only reported', async () => {
    const w = world({ clientReady: vi.fn(async () => { throw new Error('mail down'); }) });
    await expect(w.statusChanged(task(), 'doing', 'aisha', { notify: false })).resolves.toBeUndefined();
    expect(w.deps.clientReady).toHaveBeenCalledTimes(1);
    expect(w.deps.onError).toHaveBeenCalled();
  });
});

describe('What a status change does', () => {
  it('completing a repeating task: its next copy, its action items, a notice to its followers and a timeline line', async () => {
    const w = world();
    await w.statusChanged(task({ recurrenceRule: { freq: 'WEEKLY', interval: 1 } }), 'doing', 'aisha');
    expect(w.deps.nextCopy).toHaveBeenCalledTimes(1);
    expect(w.deps.announceCopy).toHaveBeenCalledWith('copy1', 'ops');
    expect(w.deps.followActionItems).toHaveBeenCalledWith('t1', true, 'aisha');
    expect(w.deps.recipients).toHaveBeenCalledWith('t1', 'aisha');
    expect(w.deps.notify).toHaveBeenCalledWith({ userId: 'omar', type: 'TASK_STATUS', title: 'Task moved to Finished', body: 'OPS-17 · Inspect the rig', entityType: 'task', entityId: 't1' });
    expect(w.deps.record).toHaveBeenCalledWith({ taskId: 't1', projectId: 'ops', userId: 'aisha', action: 'COMPLETED', meta: { from: 'Doing', to: 'Finished' } });
  });

  it('review fix #14: a next copy that fails is reported, and the rest of the completion goes on (the hourly sweep makes the copy)', async () => {
    const failed = vi.fn();
    const w = world({ nextCopy: vi.fn(async () => Promise.reject(new Error('pool timeout'))), onCopyFailed: failed });
    await expect(w.statusChanged(task({ recurrenceRule: { freq: 'WEEKLY', interval: 1 } }), 'doing', 'aisha')).resolves.toBeUndefined();
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: 'pool timeout' }), 't1');
    expect(w.deps.announceCopy).not.toHaveBeenCalled();
    expect(w.deps.followActionItems).toHaveBeenCalledWith('t1', true, 'aisha');
    expect(w.deps.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Task moved to Finished' }));
  });

  it('re-opening, and a plain move between open columns', async () => {
    const w = world();
    await w.statusChanged(task({ columnId: 'todo', completedAt: null }), 'done', 'aisha');
    expect(w.deps.followActionItems).toHaveBeenCalledWith('t1', false, 'aisha');
    expect(w.deps.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'REOPENED', meta: { from: 'Finished', to: 'To do' } }));
    await w.statusChanged(task({ columnId: 'doing', completedAt: null }), 'todo', 'aisha');
    expect(w.deps.followActionItems).toHaveBeenCalledTimes(1);
    expect(w.deps.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'MOVED', meta: { from: 'To do', to: 'Doing' } }));
    expect(w.deps.nextCopy).not.toHaveBeenCalled();
  });

  // Security review (Dec 2026): the person who moved the task is handed on, so the items a tracked action
  // item was copied from close only where they may change them; with no person (a sweep), none of them do.
  it('hands the person who moved the task to the action items; none when no one is named', async () => {
    const w = world();
    await w.statusChanged(task(), 'doing', 'aisha');
    expect(w.deps.followActionItems).toHaveBeenLastCalledWith('t1', true, 'aisha');
    await w.statusChanged(task(), 'doing');
    expect(w.deps.followActionItems).toHaveBeenLastCalledWith('t1', true, undefined);
  });

  it('quietly (a move to another project, which sends its own one notice): everything but the notice', async () => {
    const w = world();
    await w.statusChanged(task({ recurrenceRule: { freq: 'WEEKLY', interval: 1 } }), 'doing', 'aisha', { notify: false });
    expect(w.deps.notify).not.toHaveBeenCalled();
    expect(w.deps.nextCopy).toHaveBeenCalledTimes(1);
    expect(w.deps.followActionItems).toHaveBeenCalledWith('t1', true, 'aisha');
    expect(w.deps.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'COMPLETED' }));
  });

  it('a reorder within a column is no status change; action items that can’t follow are reported, the rest goes on', async () => {
    const w = world({ followActionItems: vi.fn(async () => Promise.reject(new Error('down'))) });
    await w.statusChanged(task(), 'done', 'aisha');
    expect(w.deps.record).not.toHaveBeenCalled();
    await w.statusChanged(task(), 'doing', 'aisha');
    expect(w.deps.onError).toHaveBeenCalledWith(expect.any(Error), 't1');
    expect(w.deps.notify).toHaveBeenCalledTimes(1);
    expect(w.deps.record).toHaveBeenCalledTimes(1);
  });

  it('without someone who did it (the system), no timeline line', async () => {
    const w = world();
    await w.statusChanged(task(), 'doing');
    expect(w.deps.record).not.toHaveBeenCalled();
    expect(w.deps.recipients).toHaveBeenCalledWith('t1', undefined);
  });
});

// 16 Dec 2026 (owner): a repeating task moved to Done makes its next occurrence at once, and the person who
// finished it is told — copyMade writes the timeline lines, sends the notices and hands the copy to the answer.
describe('The next occurrence of a repeating task', () => {
  const weekly = { recurrenceRule: { freq: 'WEEKLY' as const, interval: 1 } };
  const twoDone = { ...COLUMNS, archive: { name: 'Archive', category: 'DONE' } };

  it('completing it: the copy is made, shown, and copyMade hears the copy, the finished task and who finished it', async () => {
    const copyMade = vi.fn(async () => undefined);
    const w = world({ copyMade });
    const t = task(weekly);
    await w.statusChanged(t, 'doing', 'aisha');
    expect(w.deps.announceCopy).toHaveBeenCalledWith('copy1', 'ops');
    expect(copyMade).toHaveBeenCalledWith('copy1', t, 'aisha');
  });

  it('quietly too (a move to another project, a merge): the copy is a new task, its people are still told', async () => {
    const copyMade = vi.fn(async () => undefined);
    const w = world({ copyMade });
    await w.statusChanged(task(weekly), 'doing', 'aisha', { notify: false });
    expect(copyMade).toHaveBeenCalledTimes(1);
  });

  it('merely moved between Done columns: no copy (it was finished already)', async () => {
    const copyMade = vi.fn(async () => undefined);
    const w = world({ copyMade, column: vi.fn(async (id: string) => twoDone[id as keyof typeof twoDone] ?? null) });
    await w.statusChanged(task({ ...weekly, columnId: 'archive' }), 'done', 'aisha');
    expect(w.deps.nextCopy).not.toHaveBeenCalled();
    expect(copyMade).not.toHaveBeenCalled();
  });

  it('none made (its copy already exists, or the series ended): nothing to tell', async () => {
    const copyMade = vi.fn(async () => undefined);
    const w = world({ copyMade, nextCopy: vi.fn(async () => null) });
    await w.statusChanged(task(weekly), 'doing', 'aisha');
    expect(w.deps.announceCopy).not.toHaveBeenCalled();
    expect(copyMade).not.toHaveBeenCalled();
  });

  it('sent for approval (waits in Review): no copy yet; approved into Done: the copy', async () => {
    const copyMade = vi.fn(async () => undefined);
    const cols = { ...COLUMNS, review: { name: 'Review', category: 'REVIEW' } };
    const w = world({ copyMade, column: vi.fn(async (id: string) => cols[id as keyof typeof cols] ?? null) });
    await w.statusChanged(task({ ...weekly, columnId: 'review', completedAt: null }), 'doing', 'sara', { approval: 'REQUESTED' });
    expect(w.deps.nextCopy).not.toHaveBeenCalled();
    const approved = task(weekly);
    await w.statusChanged(approved, 'review', 'omar', { approval: 'APPROVED', requestedById: 'sara' });
    expect(copyMade).toHaveBeenCalledWith('copy1', approved, 'omar');
  });

  it('a failure telling about the copy is only reported: the completion and its copy stand', async () => {
    const w = world({ copyMade: vi.fn(async () => Promise.reject(new Error('bell down'))) });
    await expect(w.statusChanged(task(weekly), 'doing', 'aisha')).resolves.toBeUndefined();
    expect(w.deps.onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'bell down' }), 't1');
    expect(w.deps.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Task moved to Finished' }));
  });
});

describe('A change made offline', () => {
  it('writes its timeline line at the time it was made, with when it was sent', async () => {
    const w = world();
    const madeAt = new Date('2026-10-19T09:00:00Z');
    const sentAt = new Date('2026-10-21T06:00:00Z');
    await w.statusChanged(task(), 'doing', 'aisha', { madeAt, sentAt });
    expect(w.deps.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'COMPLETED', createdAt: madeAt, sentAt }));
  });
  it('an online change adds neither', async () => {
    const record = vi.fn(async (_entry: Record<string, unknown>) => undefined);
    const w = world({ record });
    await w.statusChanged(task(), 'doing', 'aisha');
    const entry = record.mock.calls[0]![0];
    expect(entry).not.toHaveProperty('createdAt');
    expect(entry).not.toHaveProperty('sentAt');
  });
});

// Task dependencies (18 Dec 2026): a finished task may leave the tasks waiting on it ready to start.
describe('a finished task tells the tasks waiting on it', () => {
  it('into Done (or approved there): asked, with who finished it; a move, a reopen or a request for approval: not', async () => {
    const w = world({ blockerFinished: vi.fn(async () => undefined) });
    await w.statusChanged(task(), 'doing', 'aisha');
    expect(w.deps.blockerFinished).toHaveBeenCalledWith('t1', 'aisha');
    await w.statusChanged(task(), 'done', 'aisha', { approval: 'APPROVED' });
    expect(w.deps.blockerFinished).toHaveBeenCalledTimes(2);
    await w.statusChanged(task({ columnId: 'done' }), 'doing', 'aisha', { approval: 'REQUESTED' });
    await w.statusChanged(task({ columnId: 'doing', completedAt: null }), 'todo', 'aisha');
    await w.statusChanged(task({ columnId: 'todo', completedAt: null }), 'done', 'aisha');
    expect(w.deps.blockerFinished).toHaveBeenCalledTimes(2);
  });

  it('a failure there is only reported (the completion stands)', async () => {
    const w = world({ blockerFinished: vi.fn(async () => { throw new Error('db'); }) });
    await expect(w.statusChanged(task(), 'doing', 'aisha')).resolves.toBeUndefined();
    expect(w.deps.onError).toHaveBeenCalled();
  });
});

// Review (18 Dec 2026): a finished task open again holds the tasks waiting on it back again — they may be told again later.
describe('a finished task reopened clears the waiting tasks\' ready mark', () => {
  it('out of Done into an open column: asked; into Done, or between open columns: not', async () => {
    const w = world({ blockerReopened: vi.fn(async () => undefined) });
    await w.statusChanged(task({ columnId: 'doing', completedAt: null }), 'done', 'aisha');
    expect(w.deps.blockerReopened).toHaveBeenCalledWith('t1');
    await w.statusChanged(task(), 'doing', 'aisha');
    await w.statusChanged(task({ columnId: 'doing', completedAt: null }), 'todo', 'aisha');
    expect(w.deps.blockerReopened).toHaveBeenCalledTimes(1);
  });

  it('a failure there is only reported (the reopen stands)', async () => {
    const w = world({ blockerReopened: vi.fn(async () => { throw new Error('db'); }) });
    await expect(w.statusChanged(task({ columnId: 'doing', completedAt: null }), 'done', 'aisha')).resolves.toBeUndefined();
    expect(w.deps.onError).toHaveBeenCalled();
  });
});
