import { describe, it, expect } from 'vitest';
import { importFieldColumns } from './import-task-fields';
import type { TaskFieldDef } from '../tasks/task-fields';

const fields: TaskFieldDef[] = [
  { id: 'site', name: 'Site', type: 'TEXT' },
  { id: 'cost', name: 'Cost', type: 'MONEY', currency: 'OMR' },
  { id: 'po', name: 'PO number', type: 'TEXT' },
  { id: 'old', name: 'Old', type: 'TEXT', archived: true },
];

describe('import columns for task fields', () => {
  it('takes the person’s matches, then unmatched columns named like a field (money with its currency too)', () => {
    const cols = importFieldColumns(fields, ['Title', 'Where', 'Cost (OMR)', 'po  NUMBER', 'Old', 'Site'], ['title', 'field:site', null, null, null, null]);
    expect(cols.map((c) => [c.index, c.field.id])).toEqual([
      [1, 'site'],
      [2, 'cost'],
      [3, 'po'],
    ]);
  });

  it('never uses a column matched to a built-in field, nor an archived field', () => {
    expect(importFieldColumns(fields, ['Site', 'Old'], ['description', null])).toEqual([]);
  });
});
