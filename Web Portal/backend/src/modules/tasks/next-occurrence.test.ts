import { describe, it, expect, vi } from 'vitest';
import { collectNextOccurrences, createNextRepeatNotices, noteNextOccurrence, outsideNextOccurrences, nextRepeatTitle, withNextOccurrences, type NextOccurrence } from './next-occurrence';
import type { TaskRecord } from './task-repository';

const NOW = new Date('2026-12-16T06:00:00Z');
const source = (over: Partial<TaskRecord> = {}): TaskRecord => ({
  id: 't1', key: 'OPS-17', title: 'Inspect the rig', description: null, projectId: 'ops', columnId: 'done', position: 0, priority: 'NORMAL', startDate: null, dueDate: null,
  estimatedHours: null, actualHours: null, progress: 100, createdById: 'creator', completedAt: NOW, recurrenceRule: null, recurrenceParentId: null, boardDate: null,
  version: 2, createdAt: NOW, updatedAt: NOW, ...over,
});
const COPY: NextOccurrence = { id: 'c1', key: 'OPS-18', title: 'Inspect the rig', dueDate: '2026-12-23T00:00:00.000Z', startDate: '2026-12-16T06:00:00.000Z', projectId: 'ops' };

describe('collectNextOccurrences: the copies a request made', () => {
  it('collects the copies noted while the work runs (awaited steps included), in order', async () => {
    const { result, copyIds } = await collectNextOccurrences(async () => {
      await Promise.resolve();
      noteNextOccurrence('c1');
      await new Promise((r) => setTimeout(r, 1));
      noteNextOccurrence('c2');
      return 'saved';
    });
    expect(result).toBe('saved');
    expect(copyIds).toEqual(['c1', 'c2']);
  });

  it('a note outside any request (a sweep) goes nowhere; two requests at once keep their own', async () => {
    noteNextOccurrence('lost');
    const [a, b] = await Promise.all([
      collectNextOccurrences(async () => { await new Promise((r) => setTimeout(r, 2)); noteNextOccurrence('a1'); }),
      collectNextOccurrences(async () => { noteNextOccurrence('b1'); await new Promise((r) => setTimeout(r, 1)); }),
    ]);
    expect(a.copyIds).toEqual(['a1']);
    expect(b.copyIds).toEqual(['b1']);
  });

  it('work started outside the request’s answer (automatic rules) adds nothing to it', async () => {
    let later: Promise<void> = Promise.resolve();
    const { copyIds } = await collectNextOccurrences(async () => {
      outsideNextOccurrences(() => { later = (async () => { await Promise.resolve(); noteNextOccurrence('by-a-rule'); })(); });
      await later;
      noteNextOccurrence('mine');
    });
    expect(copyIds).toEqual(['mine']);
  });

  it('a failed request still throws (its copies are not answered)', async () => {
    await expect(collectNextOccurrences(async () => { noteNextOccurrence('c1'); throw new Error('conflict'); })).rejects.toThrow('conflict');
  });
});

describe('withNextOccurrences: a route’s answer', () => {
  const load = vi.fn(async (ids: string[]) => ids.filter((id) => id !== 'gone').reverse().map((id) => ({ ...COPY, id })));
  it('reads the copies in the order they were made; the first is nextOccurrence', async () => {
    const r = await withNextOccurrences(load, async () => { noteNextOccurrence('c1'); noteNextOccurrence('gone'); noteNextOccurrence('c2'); return 7; });
    expect(r.result).toBe(7);
    expect(r.nextOccurrences.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(r.nextOccurrence?.id).toBe('c1');
  });
  it('none made, no loader, or the read failed: null (the change stands)', async () => {
    expect((await withNextOccurrences(load, async () => 1)).nextOccurrence).toBeNull();
    expect((await withNextOccurrences(undefined, async () => { noteNextOccurrence('c1'); })).nextOccurrence).toBeNull();
    const broken = vi.fn(async () => Promise.reject(new Error('db')));
    expect(await withNextOccurrences(broken, async () => { noteNextOccurrence('c1'); return 'ok'; })).toEqual({ result: 'ok', nextOccurrence: null, nextOccurrences: [] });
  });
});

describe('nextRepeatTitle: the finisher’s notice', () => {
  it('names the new task and its due day', () => {
    expect(nextRepeatTitle(COPY, 'UTC')).toBe('Next repeat created: OPS-18 · Inspect the rig (due 23 Dec 2026)');
  });
  it('without a due day, just the task; a long title is cut', () => {
    expect(nextRepeatTitle({ ...COPY, dueDate: null }, 'UTC')).toBe('Next repeat created: OPS-18 · Inspect the rig');
    expect(nextRepeatTitle({ ...COPY, title: 'x'.repeat(300) }, 'UTC').length).toBeLessThanOrEqual(140);
  });
});

function world(over: { recipients?: string[]; canOpen?: string[]; copy?: NextOccurrence | null } = {}) {
  const deps = {
    copyOf: vi.fn(async () => (over.copy === undefined ? COPY : over.copy)),
    recipients: vi.fn(async () => over.recipients ?? ['omar']),
    canOpen: vi.fn(async (_id: string, ids: string[]) => ids.filter((id) => (over.canOpen ?? ids).includes(id))),
    notify: vi.fn(async () => undefined),
    record: vi.fn(async () => undefined),
    timeZone: 'UTC',
  };
  return { deps, copyMade: createNextRepeatNotices(deps) };
}

describe('createNextRepeatNotices (copyMade): the lines and notices of a next copy', () => {
  it('notes the copy for the answer, writes "created the next repeat" on the finished task, and tells its people and the finisher once each', async () => {
    const w = world({ recipients: ['omar', 'layla'] });
    const { copyIds } = await collectNextOccurrences(() => w.copyMade('c1', source(), 'aisha'));
    expect(copyIds).toEqual(['c1']);
    expect(w.deps.record).toHaveBeenCalledWith({ taskId: 't1', projectId: 'ops', userId: 'aisha', action: 'NEXT_REPEAT_CREATED', meta: { key: 'OPS-18', copyId: 'c1', title: 'Inspect the rig' } });
    expect(w.deps.notify).toHaveBeenCalledTimes(3);
    expect(w.deps.notify).toHaveBeenCalledWith({ userId: 'omar', type: 'TASK_ASSIGNED', title: 'A recurring task is ready', body: 'OPS-18 · Inspect the rig', entityType: 'task', entityId: 'c1' });
    expect(w.deps.notify).toHaveBeenCalledWith({ userId: 'aisha', type: 'TASK_STATUS', title: 'Next repeat created: OPS-18 · Inspect the rig (due 23 Dec 2026)', body: 'OPS-18 · Inspect the rig', entityType: 'task', entityId: 'c1' });
  });

  it('a finisher who is on the new task gets one notice (theirs as one of its people)', async () => {
    const w = world({ recipients: ['aisha', 'omar'] });
    await w.copyMade('c1', source(), 'aisha');
    const toAisha = w.deps.notify.mock.calls.filter((c) => (c as unknown as [{ userId: string }])[0].userId === 'aisha');
    expect(toAisha).toHaveLength(1);
    expect(w.deps.notify).toHaveBeenCalledTimes(2);
  });

  it('a finisher who can’t open the new task (a client) hears nothing of it', async () => {
    const w = world({ recipients: ['omar'], canOpen: [] });
    await w.copyMade('c1', source(), 'client1');
    expect(w.deps.notify).toHaveBeenCalledTimes(1);
  });

  it('with no person (a sweep, the system): the line is the task creator’s, only the new task’s people are told', async () => {
    const w = world();
    await w.copyMade('c1', source(), undefined);
    expect(w.deps.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'creator', action: 'NEXT_REPEAT_CREATED' }));
    expect(w.deps.notify).toHaveBeenCalledTimes(1);
  });

  it('finished by an automatic rule (made as an administrator): only the new task’s people are told', async () => {
    const w = world({ recipients: ['omar'] });
    const copyMade = createNextRepeatNotices({ ...w.deps, byRule: () => true });
    await copyMade('c1', source(), 'admin1');
    expect(w.deps.notify).toHaveBeenCalledTimes(1);
    expect(w.deps.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'omar' }));
  });

  it('a copy gone meanwhile: nothing', async () => {
    const w = world({ copy: null });
    const { copyIds } = await collectNextOccurrences(() => w.copyMade('c1', source(), 'aisha'));
    expect(copyIds).toEqual([]);
    expect(w.deps.notify).not.toHaveBeenCalled();
  });
});
