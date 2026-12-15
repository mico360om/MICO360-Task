import { describe, it, expect } from 'vitest';
import { templateTaskFields } from './template-task-fields';

describe('templateTaskFields: a template’s task fields, read defensively (custom task fields, 15 Dec 2026)', () => {
  it('keeps good fields in order with their settings', () => {
    const list = templateTaskFields([
      { name: 'Site', type: 'DROPDOWN', options: [{ id: 'o1', label: 'Rig 3' }, { id: 'o2', label: 'Yard' }], required: true, showOnCard: true },
      { name: 'Cost', type: 'MONEY', currency: 'usd', helpText: 'Before tax', clientVisible: true },
    ]);
    expect(list).toEqual([
      { name: 'Site', type: 'DROPDOWN', options: [{ id: 'o1', label: 'Rig 3' }, { id: 'o2', label: 'Yard' }], currency: null, required: true, helpText: null, showOnCard: true, clientVisible: false },
      { name: 'Cost', type: 'MONEY', options: null, currency: 'USD', required: false, helpText: 'Before tax', showOnCard: false, clientVisible: true },
    ]);
  });
  it('drops broken entries, a name used twice, and anything over the limits (2 on cards, 25 fields)', () => {
    expect(templateTaskFields(null)).toEqual([]);
    expect(templateTaskFields('x')).toEqual([]);
    const list = templateTaskFields([
      { name: '', type: 'TEXT' },
      { name: 'Odd', type: 'COLOUR' },
      { name: 'Pick', type: 'DROPDOWN', options: [] },
      { name: 'A', type: 'TEXT', showOnCard: true },
      { name: ' a ', type: 'NUMBER' },
      { name: 'B', type: 'TEXT', showOnCard: true },
      { name: 'C', type: 'TEXT', showOnCard: true },
      ...Array.from({ length: 30 }, (_, i) => ({ name: `F${i}`, type: 'TEXT' })),
    ]);
    expect(list.map((f) => f.name).slice(0, 4)).toEqual(['A', 'B', 'C', 'F0']);
    expect(list.filter((f) => f.showOnCard).map((f) => f.name)).toEqual(['A', 'B']);
    expect(list).toHaveLength(25);
  });
});
