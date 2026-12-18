import { describe, it, expect, beforeEach } from 'vitest';
import { createReadyToStart, READY_NOTICE, READY_TITLE, type ReadyPorts } from './ready-to-start';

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

  it('once only: a blocker reopened and finished again sends nothing more', async () => {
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
