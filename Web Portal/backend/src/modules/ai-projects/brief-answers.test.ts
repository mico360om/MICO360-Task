import { describe, it, expect } from 'vitest';
import { referencedTaskRefs, workloadFirst } from './brief-answers';

describe('AI project cards, smaller answers (speed, Dec 2026)', () => {
  it('early warnings name only the tasks a warning or one of its actions points to', () => {
    const warnings = [
      { taskIds: ['t1', 't2'], actions: [{ kind: 'nudge', userIds: ['u1'], taskIds: ['t2', 't3'] }] },
      { taskIds: [], actions: [{ kind: 'meeting' }] },
    ];
    const all = [1, 2, 3, 4, 5].map((i) => ({ id: `t${i}`, key: `ACME-${i}`, title: `Task ${i}` }));
    expect(referencedTaskRefs(warnings, all)).toEqual({ t1: { key: 'ACME-1', title: 'Task 1' }, t2: { key: 'ACME-2', title: 'Task 2' }, t3: { key: 'ACME-3', title: 'Task 3' } });
  });

  it('workload: the first tasks nobody has room for, and how many there are', () => {
    const noRoom = [1, 2, 3, 4].map((i) => ({ taskId: `t${i}`, key: `ACME-${i}`, title: `Task ${i}`, from: 'Sam' }));
    expect(workloadFirst({ overloaded: [], suggestions: [], noRoom }, 2)).toEqual({ overloaded: [], suggestions: [], noRoom: noRoom.slice(0, 2), noRoomTotal: 4 });
    expect(workloadFirst({ overloaded: [], suggestions: [], noRoom }, null)).toEqual({ overloaded: [], suggestions: [], noRoom, noRoomTotal: 4 });
  });
});
