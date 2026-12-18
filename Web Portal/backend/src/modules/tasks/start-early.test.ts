import { describe, it, expect } from 'vitest';
import { isStart, startCheckOf, StartEarlyError, START_EARLY_CODE, visibleEarlier, startedEarlyMeta, type EarlierTask } from './start-early';

const earlier = (id: string, key: string): EarlierTask => ({ id, key, title: `Task ${key}`, projectId: 'p1', status: 'To Do', category: 'TODO', dueDate: null, assignees: ['Contoso Worker'] });

describe('isStart: from a not-started stage into work, review or done', () => {
  it.each([
    ['TODO', 'IN_PROGRESS', true],
    ['BACKLOG', 'IN_PROGRESS', true],
    ['TODO', 'REVIEW', true],
    ['BACKLOG', 'DONE', true],
    ['TODO', 'BLOCKED', false],
    ['BACKLOG', 'TODO', false],
    ['TODO', 'TODO', false],
    ['IN_PROGRESS', 'DONE', false],
    // Owner (18 Dec 2026): Blocked counts as not started — leaving it for work, review or done is a start.
    ['BLOCKED', 'IN_PROGRESS', true],
    ['BLOCKED', 'REVIEW', true],
    ['BLOCKED', 'DONE', true],
    ['BLOCKED', 'TODO', false],
    ['BACKLOG', 'BLOCKED', false],
    ['IN_PROGRESS', 'BLOCKED', false],
    [null, 'IN_PROGRESS', false],
  ])('%s → %s: %s', (from, to, expected) => {
    expect(isStart(from, to as string)).toBe(expected);
  });
});

describe('startCheckOf: the website opts in with a header', () => {
  it('reads ask and confirmed; anything else is no opt-in', () => {
    expect(startCheckOf('ask')).toBe('ask');
    expect(startCheckOf('confirmed')).toBe('confirmed');
    expect(startCheckOf('CONFIRMED')).toBe('confirmed');
    expect(startCheckOf(undefined)).toBeUndefined();
    expect(startCheckOf('yes')).toBeUndefined();
    expect(startCheckOf(['ask'])).toBeUndefined();
  });
});

describe('StartEarlyError', () => {
  it('a 409 that names nothing until a route filters it for the reader', () => {
    const e = new StartEarlyError([earlier('a', 'MICO-12'), earlier('b', 'MICO-14')]);
    expect(e.status).toBe(409);
    expect(e.code).toBe(START_EARLY_CODE);
    expect(e.details).toEqual({ tasks: [], hidden: 2 });
    expect(e.earlier.map((x) => x.key)).toEqual(['MICO-12', 'MICO-14']);
  });
});

describe('visibleEarlier: hidden earlier tasks are counted, never named', () => {
  it('names the ones the reader can open and counts the rest', async () => {
    const r = await visibleEarlier([earlier('a', 'MICO-12'), earlier('b', 'RIG-3')], async (id) => id === 'a');
    expect(r.hidden).toBe(1);
    expect(r.tasks).toEqual([{ id: 'a', key: 'MICO-12', title: 'Task MICO-12', status: 'To Do', category: 'TODO', dueDate: null, assignees: ['Contoso Worker'] }]);
  });

  it('a failed check counts as hidden', async () => {
    const r = await visibleEarlier([earlier('a', 'MICO-12')], async () => { throw new Error('down'); });
    expect(r).toEqual({ tasks: [], hidden: 1 });
  });
});

describe('startedEarlyMeta', () => {
  it('keeps each earlier task’s id and key (the reader filter drops the hidden ones)', () => {
    expect(startedEarlyMeta([earlier('a', 'MICO-12'), earlier('b', 'MICO-14')])).toEqual({ earlier: [{ id: 'a', key: 'MICO-12' }, { id: 'b', key: 'MICO-14' }] });
  });
});
