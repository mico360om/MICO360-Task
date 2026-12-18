import { describe, it, expect, beforeEach } from 'vitest';
import { createReadyRearm, createReadyToStart, readyAfterArchive, READY_NOTICE, READY_TITLE, type ReadyPorts } from './ready-to-start';

interface Waiting {
  notStarted: boolean;
  unfinished: number;
  assignees: string[];
  claimed: boolean;
}

function setup(waiting: Record<string, Waiting>, blocks: Record<string, string[]>) {
  const sent: { userId: string; type: string; title: string; entityId: string }[] = [];
  const ports: ReadyPorts = {
    waitingOn: async (blockerId) => blocks[blockerId] ?? [],
    state: async (taskId) => (waiting[taskId] ? { notStarted: waiting[taskId]!.notStarted, unfinished: waiting[taskId]!.unfinished, key: `ACME-${taskId}`, title: `Task ${taskId}` } : null),
    claim: async (taskId) => {
      const w = waiting[taskId]!;
      if (w.claimed) return false;
      w.claimed = true;
      return true;
    },
    recipients: async (taskId, actorId) => waiting[taskId]!.assignees.filter((u) => u !== actorId),
    notify: async (n) => { sent.push({ userId: n.userId, type: n.type, title: n.title, entityId: n.entityId }); },
  };
  return { ready: createReadyToStart(ports), sent };
}

let w: Record<string, Waiting>;
beforeEach(() => {
  w = { t1: { notStarted: true, unfinished: 0, assignees: ['sara', 'omar'], claimed: false } };
});

describe('Ready to start: the waiting task’s people are told when its last earlier task is finished', () => {
  it('tells each assignee, with the new notice kind', async () => {
    const { ready, sent } = setup(w, { b1: ['t1'] });
    await ready('b1', 'lead');
    expect(sent).toEqual([
      { userId: 'sara', type: READY_NOTICE, title: READY_TITLE, entityId: 't1' },
      { userId: 'omar', type: READY_NOTICE, title: READY_TITLE, entityId: 't1' },
    ]);
  });

  it('once per time it becomes ready: finished again without being reopened sends nothing more', async () => {
    const { ready, sent } = setup(w, { b1: ['t1'] });
    await ready('b1', 'lead');
    await ready('b1', 'lead');
    expect(sent).toHaveLength(2);
  });

  it('not while another earlier task is still unfinished', async () => {
    w.t1!.unfinished = 1;
    const { ready, sent } = setup(w, { b1: ['t1'] });
    await ready('b1');
    expect(sent).toEqual([]);
    expect(w.t1!.claimed).toBe(false);
  });

  it('not when the waiting task has already started', async () => {
    w.t1!.notStarted = false;
    const { ready, sent } = setup(w, { b1: ['t1'] });
    await ready('b1');
    expect(sent).toEqual([]);
  });

  it('the person who finished it isn’t told about their own task', async () => {
    const { ready, sent } = setup(w, { b1: ['t1'] });
    await ready('b1', 'sara');
    expect(sent.map((s) => s.userId)).toEqual(['omar']);
  });

  it('a failure on one waiting task doesn’t stop the others', async () => {
    w.t2 = { notStarted: true, unfinished: 0, assignees: ['hana'], claimed: false };
    const { ready, sent } = setup(w, { b1: ['gone', 't2'] });
    await ready('b1');
    expect(sent.map((s) => s.userId)).toEqual(['hana']);
  });
});

// Review (18 Dec 2026): the notice is once per time the task becomes ready, not once ever — its mark is cleared when it
// is held back again (a new unfinished earlier task, or a finished one open again).
describe('Ready to start again: the mark is cleared when the task is held back again', () => {
  function rearmSetup(unfinished: Record<string, boolean>, blocks: Record<string, string[]>) {
    const cleared: string[][] = [];
    const errors: unknown[] = [];
    const r = createReadyRearm({
      waitingOn: async (blockerId) => blocks[blockerId] ?? [],
      isUnfinished: async (id) => {
        if (!(id in unfinished)) throw new Error('db');
        return unfinished[id]!;
      },
      rearm: async (ids) => { cleared.push(ids); },
      onError: (err) => errors.push(err),
    });
    return { r, cleared, errors };
  }

  it('a finished earlier task open again (left Done, unarchived, restored): the tasks waiting on it can be told again', async () => {
    const { r, cleared } = rearmSetup({ b1: true }, { b1: ['t1', 't2'] });
    await r.blockerReopened('b1');
    expect(cleared).toEqual([['t1', 't2']]);
  });

  it('…but not when it is still finished (restored or unarchived while Done), nor when nothing waits on it', async () => {
    const { r, cleared } = rearmSetup({ b1: false, b2: true }, { b1: ['t1'] });
    await r.blockerReopened('b1');
    await r.blockerReopened('b2');
    expect(cleared).toEqual([]);
  });

  it('a new earlier task linked: cleared only when that task is unfinished', async () => {
    const { r, cleared } = rearmSetup({ open: true, done: false }, {});
    await r.linked('t1', 'done');
    await r.linked('t1', 'open');
    expect(cleared).toEqual([['t1']]);
  });

  it('a failure is reported, never thrown (the change that caused it stands)', async () => {
    const { r, errors } = rearmSetup({}, {});
    await expect(r.blockerReopened('gone')).resolves.toBeUndefined();
    await expect(r.linked('t1', 'gone')).resolves.toBeUndefined();
    expect(errors).toHaveLength(2);
  });

  it('the whole cycle: told, held back again, ready again: told again', async () => {
    const { ready, sent } = setup(w, { b1: ['t1'] });
    await ready('b1');
    const { r } = rearmSetup({ b1: true }, { b1: ['t1'] });
    // The real store clears the mark; here the fake's claim flag stands for it.
    await r.blockerReopened('b1');
    w.t1!.claimed = false;
    await ready('b1');
    expect(sent).toHaveLength(4);
  });
});

describe('readyAfterArchive (release test 18 Dec: an already finished task archived tells no one)', () => {
  function deps() {
    const calls: string[] = [];
    return {
      calls,
      d: {
        blockerFinished: async (id: string, actorId?: string) => void calls.push(`finished ${id} by ${actorId}`),
        blockerReopened: async (id: string) => void calls.push(`reopened ${id}`),
      },
    };
  }
  it('archiving an unfinished task: the tasks waiting on it may be ready (the archiver left out)', async () => {
    const { calls, d } = deps();
    await readyAfterArchive(d, { id: 'b1', finished: false }, true, 'mona');
    expect(calls).toEqual(['finished b1 by mona']);
  });
  it('archiving a task that was already finished (Done): nothing — they were ready already (no burst on clean-ups)', async () => {
    const { calls, d } = deps();
    await readyAfterArchive(d, { id: 'b1', finished: true }, true, 'mona');
    expect(calls).toEqual([]);
  });
  it('unarchiving: held back again if it is unfinished (the rearm checks)', async () => {
    const { calls, d } = deps();
    await readyAfterArchive(d, { id: 'b1', finished: false }, false, 'mona');
    await readyAfterArchive(d, { id: 'b2', finished: true }, false, 'mona');
    expect(calls).toEqual(['reopened b1', 'reopened b2']);
  });
});
