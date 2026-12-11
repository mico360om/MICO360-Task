import { describe, it, expect } from 'vitest';
import { EditConflictError, nameClashes, splitClashes } from './clash';

describe('splitClashes — field by field', () => {
  it('different fields both apply', () => {
    // Someone else changed the priority; I changed the title from what I saw.
    const current = { title: 'Inspect', priority: 'HIGH' };
    const r = splitClashes(current, { title: 'Inspect' }, { title: 'Inspect the rig' });
    expect(r.clashes).toEqual([]);
    expect(r.apply).toEqual({ title: 'Inspect the rig' });
  });

  it('same field changed → clash, other fields applied', () => {
    const current = { title: 'Their title', priority: 'NORMAL' };
    const r = splitClashes(current, { title: 'Inspect', priority: 'NORMAL' }, { title: 'My title', priority: 'URGENT' });
    expect(r.apply).toEqual({ priority: 'URGENT' });
    expect(r.clashes).toEqual([{ field: 'title', mine: 'My title', theirs: 'Their title', changedBy: null, changedAt: null }]);
  });

  it('same field changed to the same value → no clash', () => {
    const r = splitClashes({ title: 'Same' }, { title: 'Old' }, { title: 'Same' });
    expect(r.clashes).toEqual([]);
    expect(r.apply).toEqual({ title: 'Same' });
  });

  it('a field sent without a base value is applied as today', () => {
    const r = splitClashes({ title: 'Theirs' }, {}, { title: 'Mine' });
    expect(r).toEqual({ apply: { title: 'Mine' }, clashes: [] });
  });

  it('null and missing are the same; a Date compares with its ISO text', () => {
    const at = new Date('2026-12-07T09:30:00.000Z');
    const r = splitClashes({ estimatedHours: null, startDate: at }, { estimatedHours: undefined, startDate: '2026-12-07T09:30:00.000Z' }, { estimatedHours: 3, startDate: new Date('2026-12-08T09:30:00Z') });
    expect(r.clashes).toEqual([]);
    expect(Object.keys(r.apply)).toEqual(['estimatedHours', 'startDate']);
  });

  it('minute fields ignore seconds; day fields compare the calendar day', () => {
    const kinds = { startDate: 'minute', dueDate: 'day' } as const;
    const current = { startDate: new Date('2026-12-07T09:30:41.000Z'), dueDate: new Date('2026-12-10T00:00:00.000Z') };
    const r = splitClashes(current, { startDate: '2026-12-07T09:30:00.000Z', dueDate: '2026-12-10' }, { startDate: new Date('2026-12-07T10:00:00Z'), dueDate: new Date('2026-12-11T00:00:00Z') }, { kinds });
    expect(r.clashes).toEqual([]);
    const other = splitClashes(current, { dueDate: '2026-12-09T00:00:00.000Z' }, { dueDate: new Date('2026-12-11T00:00:00Z') }, { kinds });
    expect(other.clashes).toEqual([{ field: 'dueDate', mine: '2026-12-11T00:00:00.000Z', theirs: '2026-12-10T00:00:00.000Z', changedBy: null, changedAt: null }]);
  });

  it('html fields compare trimmed text (empty = none); json fields compare whatever the key order', () => {
    const kinds = { description: 'html', recurrenceRule: 'json' } as const;
    const r = splitClashes(
      { description: '<p>Hi</p>\n', recurrenceRule: { interval: 1, freq: 'DAILY' } },
      { description: '<p>Hi</p>', recurrenceRule: { freq: 'DAILY', interval: 1, until: null } },
      { description: '', recurrenceRule: null },
      { kinds },
    );
    expect(r.clashes).toEqual([]);
    expect(r.apply).toEqual({ description: '', recurrenceRule: null });
  });
});

describe('EditConflictError and names', () => {
  it('carries the clashes and what was applied, as a 409 EDIT_CONFLICT', () => {
    const err = new EditConflictError([{ field: 'title', mine: 'a', theirs: 'b', changedBy: null, changedAt: null }], ['priority']);
    expect(err.status).toBe(409);
    expect(err.code).toBe('EDIT_CONFLICT');
    expect(err.applied).toEqual(['priority']);
  });

  it('fills in the names of the people who changed a field', async () => {
    const clashes = [{ field: 'body', mine: 'a', theirs: 'b', changedBy: { id: 'u2', name: '' }, changedAt: '2026-12-07T09:30:00.000Z' }];
    await nameClashes(clashes, async (ids) => new Map(ids.map((id) => [id, 'Mariam Said'])));
    expect(clashes[0]!.changedBy).toEqual({ id: 'u2', name: 'Mariam Said' });
  });
});
