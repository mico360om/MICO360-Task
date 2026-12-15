import { describe, expect, it } from 'vitest';
import { earlyWarnings, type WarningFacts, type WarningTask } from './early-warnings';

const task = (key: string, over: Partial<WarningTask> = {}): WarningTask => ({ id: `t-${key}`, key, title: `Task ${key}`, assigneeIds: ['sara'], category: 'TODO', slips: 0, quietDays: 1, ...over });
const facts = (over: Partial<WarningFacts> = {}): WarningFacts => ({ projectStatus: 'ACTIVE', idleDays: 0, managerIds: ['pm'], tasks: [], loads: [], ...over });
const names: Record<string, string> = { sara: 'Sara Ali', omar: 'Omar Said', pm: 'Hana PM' };
const nameOf = (id: string) => names[id] ?? id;

describe('early warnings', () => {
  it('nothing to say about a calm project', () => {
    expect(earlyWarnings(facts({ tasks: [task('NW-1'), task('NW-2')] }), nameOf)).toEqual([]);
  });

  it('3 tasks keep slipping, all with one person: handover, ask for an update, review meeting', () => {
    const tasks = [task('NW-1', { slips: 2 }), task('NW-2', { slips: 1 }), task('NW-3', { slips: 1 }), task('NW-4')];
    const [w, ...rest] = earlyWarnings(facts({ tasks }), nameOf);
    expect(rest).toEqual([]);
    expect(w).toMatchObject({ code: 'SLIPPING_PERSON', level: 'AMBER', title: '3 tasks keep slipping, all assigned to Sara Ali', personIds: ['sara'] });
    expect(w!.detail).toBe('Their due dates were moved later 4 times in the last 60 days (NW-1, NW-2, NW-3).');
    expect(w!.actions.map((a) => a.kind)).toEqual(['handover', 'nudge', 'meeting']);
    expect(w!.actions[2]).toEqual({ kind: 'meeting', attendeeIds: ['sara', 'pm'], title: 'Review: slipping tasks with Sara Ali' });
  });

  it('slipping spread over people is one warning with a review meeting', () => {
    const tasks = [task('NW-1', { slips: 1 }), task('NW-2', { slips: 1, assigneeIds: ['omar'] }), task('NW-3', { slips: 1, assigneeIds: [] })];
    const [w] = earlyWarnings(facts({ tasks }), nameOf);
    expect(w).toMatchObject({ code: 'SLIPPING', title: '3 tasks keep slipping', personIds: ['sara', 'omar'] });
    expect(w!.actions[0]).toEqual({ kind: 'meeting', attendeeIds: ['sara', 'omar', 'pm'], title: 'Review: slipping tasks' });
  });

  it('tasks in progress with no update for 10 days; to-do tasks waiting are not stale', () => {
    const tasks = [task('NW-1', { category: 'IN_PROGRESS', quietDays: 12 }), task('NW-2', { category: 'REVIEW', quietDays: 15, assigneeIds: ['omar'] }), task('NW-3', { category: 'TODO', quietDays: 40 })];
    const [w] = earlyWarnings(facts({ tasks }), nameOf);
    expect(w).toMatchObject({ code: 'STALE', title: '2 tasks in progress with no update for 10+ days', taskIds: ['t-NW-2', 't-NW-1'] });
    expect(w!.detail).toBe('The quietest, NW-2, hasn’t changed for 15 days (NW-2, NW-1).');
    expect(w!.actions).toEqual([{ kind: 'nudge', userIds: ['omar', 'sara'], taskIds: ['t-NW-2', 't-NW-1'] }]);
  });

  it('no updates in 10 days (active projects only); red at 20', () => {
    expect(earlyWarnings(facts({ idleDays: 10 }), nameOf)[0]).toMatchObject({ code: 'NO_UPDATES', level: 'AMBER', title: 'No updates in 10 days' });
    expect(earlyWarnings(facts({ idleDays: 21 }), nameOf)[0]!.level).toBe('RED');
    expect(earlyWarnings(facts({ idleDays: 30, projectStatus: 'ON_HOLD' }), nameOf)).toEqual([]);
  });

  it('someone over the limit with work in this project: workload suggestions', () => {
    const tasks = [task('NW-1'), task('NW-2', { assigneeIds: ['omar'] })];
    const ws = earlyWarnings(facts({ tasks, loads: [{ userId: 'sara', due: 14, limit: 10 }, { userId: 'omar', due: 5, limit: 10 }] }), nameOf);
    expect(ws).toHaveLength(1);
    expect(ws[0]).toMatchObject({ code: 'OVERLOADED', title: 'Sara Ali has more work than fits', detail: '14 open tasks due in the next 10 working days, against a limit of 10; 1 of them is in this project.' });
    expect(ws[0]!.actions).toEqual([{ kind: 'handover', userId: 'sara', taskIds: ['t-NW-1'] }]);
  });

  it('red warnings come first', () => {
    const tasks = [task('NW-1', { category: 'IN_PROGRESS', quietDays: 11 })];
    const ws = earlyWarnings(facts({ tasks, idleDays: 25 }), nameOf);
    expect(ws.map((w) => w.code)).toEqual(['NO_UPDATES', 'STALE']);
  });
});
