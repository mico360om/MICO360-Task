import { describe, expect, it } from 'vitest';
import { balanceWorkload, type BalancePerson, type BalanceTask } from './workload-balance';

const person = (id: string, due: number, limit = 10): BalancePerson => ({ id, name: id[0]!.toUpperCase() + id.slice(1), due, limit });
const task = (key: string, who: string[], over: Partial<BalanceTask> = {}): BalanceTask => ({ id: `t-${key}`, key, title: `Task ${key}`, version: 1, assigneeIds: who, due: '2027-01-25', daysLate: 0, ...over });

describe('workload suggestions', () => {
  it('nothing to suggest when everyone fits', () => {
    expect(balanceWorkload([person('sara', 5), person('omar', 3)], [task('NW-1', ['sara'])])).toEqual({ overloaded: [], suggestions: [], noRoom: [] });
  });

  it('someone over the limit hands tasks to the teammate with most room until they fit, late work first', () => {
    const people = [person('sara', 12), person('omar', 8), person('layla', 2)];
    const tasks = [task('NW-1', ['sara'], { due: '2027-01-28' }), task('NW-2', ['sara'], { due: '2027-01-15', daysLate: 3 }), task('NW-3', ['sara']), task('NW-4', ['omar'])];
    const b = balanceWorkload(people, tasks);
    expect(b.overloaded).toEqual([{ userId: 'sara', name: 'Sara', why: '12 open tasks due in the next 10 working days (limit 10)' }]);
    expect(b.suggestions.map((s) => [s.key, s.from.id, s.to.id])).toEqual([
      ['NW-2', 'sara', 'layla'],
      ['NW-3', 'sara', 'layla'],
    ]);
    expect(b.suggestions[0]!.reason).toBe('Sara: 12 open tasks due in the next 10 working days (limit 10). Layla has 2 open tasks due in the next 10 working days (limit 10).');
  });

  it('a pile of late work here (3+) is lightened to 2 late tasks', () => {
    const tasks = ['NW-1', 'NW-2', 'NW-3', 'NW-4'].map((k, i) => task(k, ['sara'], { daysLate: i + 1 }));
    const b = balanceWorkload([person('sara', 4), person('omar', 1)], tasks);
    expect(b.overloaded[0]!.why).toBe('4 late tasks in this project');
    expect(b.suggestions.map((s) => s.key)).toEqual(['NW-4', 'NW-3']);
  });

  it('away until a day: every task due by then (and late ones) moves; nothing goes to the away person', () => {
    const tasks = [task('NW-1', ['omar'], { due: '2027-01-21' }), task('NW-2', ['omar'], { due: '2027-02-10' }), task('NW-3', ['sara'])];
    const b = balanceWorkload([person('sara', 1), person('omar', 2)], tasks, { away: { userId: 'omar', until: '2027-01-31' } });
    expect(b.overloaded).toEqual([{ userId: 'omar', name: 'Omar', why: 'Away until 31 Jan' }]);
    expect(b.suggestions.map((s) => [s.key, s.to.id])).toEqual([['NW-1', 'sara']]);
  });

  it('never suggests someone already on the task, or someone with no room', () => {
    const b = balanceWorkload([person('sara', 15), person('omar', 10)], [task('NW-1', ['sara', 'omar']), task('NW-2', ['sara'])]);
    expect(b.suggestions).toEqual([]);
    expect(b.noRoom.map((n) => n.key)).toEqual(['NW-1', 'NW-2']);
  });

  it('a handover picked from an early warning: only those tasks', () => {
    const tasks = [task('NW-1', ['sara']), task('NW-2', ['sara']), task('NW-3', ['sara'])];
    const b = balanceWorkload([person('sara', 3), person('omar', 0)], tasks, { focus: { userId: 'sara', taskIds: ['t-NW-1', 't-NW-3'] } });
    expect(b.suggestions.map((s) => s.key)).toEqual(['NW-1', 'NW-3']);
  });
});
