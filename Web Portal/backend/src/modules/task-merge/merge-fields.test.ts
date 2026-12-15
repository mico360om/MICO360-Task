import { describe, it, expect } from 'vitest';
import { fieldDifferences, mergedFieldValues, type MergeFieldTask } from './merge-fields';

const field = (id: string, name: string, type = 'TEXT') => ({ id, name, type: type as 'TEXT', options: null, currency: type === 'MONEY' ? 'OMR' : null, archived: false });
const fields = [field('cost', 'Cost', 'MONEY'), field('site', 'Site'), field('po', 'PO number')];
// Main task first; values already in the final project's fields.
const tasks: MergeFieldTask[] = [
  { id: 'm', key: 'NWF-1', values: { cost: '10.000', site: 'Yard' } },
  { id: 'a', key: 'NWF-2', values: { cost: '25.500', site: 'Yard', po: 'PO-9' } },
  { id: 'b', key: 'NWF-3', values: { cost: '10.000', po: 'PO-7' } },
];

describe('merge: task fields the tasks differ in (custom task fields, 15 Dec 2026)', () => {
  it('lists each field with two or more different values, one option per value (the main task’s first), with the tasks that have it', () => {
    expect(fieldDifferences(fields, tasks)).toEqual([
      { fieldId: 'cost', label: 'Cost', options: [{ value: 'm', label: '10.000 OMR', keys: ['NWF-1', 'NWF-3'] }, { value: 'a', label: '25.500 OMR', keys: ['NWF-2'] }] },
      { fieldId: 'po', label: 'PO number', options: [{ value: 'a', label: 'PO-9', keys: ['NWF-2'] }, { value: 'b', label: 'PO-7', keys: ['NWF-3'] }] },
    ]);
  });
  it('keeps the chosen task’s value; else the main task’s; an empty field takes the first other task’s', () => {
    expect(mergedFieldValues(fields, tasks, {})).toEqual({ ok: true, values: { cost: '10.000', site: 'Yard', po: 'PO-9' } });
    expect(mergedFieldValues(fields, tasks, { cost: 'a', po: 'b' })).toEqual({ ok: true, values: { cost: '25.500', site: 'Yard', po: 'PO-7' } });
  });
  it('refuses a choice of a task outside the merge, or one without a value for that field', () => {
    expect(mergedFieldValues(fields, tasks, { cost: 'zzz' })).toEqual({ ok: false, field: 'Cost' });
    expect(mergedFieldValues(fields, tasks, { site: 'b' })).toEqual({ ok: false, field: 'Site' });
  });
});
