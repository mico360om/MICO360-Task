import { describe, it, expect } from 'vitest';
import { earlierOf, hiddenLine, startBeforeEarlierText } from './earlier-tasks';

// Task dependencies (18 Dec 2026): the earlier tasks as the website shows them, and the task form's date warning.

const dayOf = (iso: string) => iso.slice(0, 10);

describe('earlierOf: the server’s list, read defensively', () => {
  it('keeps what it knows; anything odd is dropped; a bad hidden count is 0', () => {
    expect(earlierOf({ tasks: [{ id: 'b1', key: 'RIG-2', title: 'Pour', status: 'To do', assignees: ['Sara', 3], dueDate: '2026-12-20T00:00:00.000Z' }, { nope: 1 }, null], hidden: 2 })).toEqual({
      tasks: [{ id: 'b1', key: 'RIG-2', title: 'Pour', status: 'To do', assignees: ['Sara'], dueDate: '2026-12-20T00:00:00.000Z' }],
      hidden: 2,
    });
    expect(earlierOf(undefined)).toEqual({ tasks: [], hidden: 0 });
    expect(earlierOf({ tasks: 'x', hidden: -1 })).toEqual({ tasks: [], hidden: 0 });
  });

  it('the hidden ones: counted, never named', () => {
    expect(hiddenLine(1, false)).toBe('1 earlier task you can’t see isn’t finished yet.');
    expect(hiddenLine(3, true)).toBe('3 more earlier tasks you can’t see aren’t finished either.');
  });
});

describe('the task form’s date warning (it never stops a save)', () => {
  const list = (rows: { key: string; dueDate: string | null }[], hidden = 0) => ({ tasks: rows.map((r) => ({ id: r.key, title: '', status: '', assignees: [], ...r })), hidden });

  it('a Start date before an unfinished earlier task’s due day names the latest one', () => {
    const text = startBeforeEarlierText('2026-12-18', list([{ key: 'RIG-2', dueDate: '2026-12-20T00:00:00Z' }, { key: 'RIG-3', dueDate: '2026-12-24T00:00:00Z' }, { key: 'RIG-4', dueDate: null }]), dayOf, '2026-12-18');
    expect(text).toMatch(/^It starts before RIG-3 is due \(.*24.*\), and RIG-3 isn’t finished yet\.$/);
  });

  it('none: on or after every due day, no due days, no Start date, or only hidden earlier tasks', () => {
    expect(startBeforeEarlierText('2026-12-20', list([{ key: 'RIG-2', dueDate: '2026-12-20T00:00:00Z' }]), dayOf, '2026-12-18')).toBeNull();
    expect(startBeforeEarlierText('2026-12-18', list([{ key: 'RIG-2', dueDate: null }]), dayOf, '2026-12-18')).toBeNull();
    expect(startBeforeEarlierText('', list([{ key: 'RIG-2', dueDate: '2026-12-20T00:00:00Z' }]), dayOf, '2026-12-18')).toBeNull();
    expect(startBeforeEarlierText('2026-12-18', list([], 3), dayOf, '2026-12-18')).toBeNull();
  });
});
