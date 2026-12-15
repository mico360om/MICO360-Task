import { describe, expect, it } from 'vitest';
import { fieldEdits, formFields } from './task-field-form';
import type { TaskFieldDef } from './task-fields';

const site: TaskFieldDef = { id: 's', name: 'Site', type: 'TEXT', required: true };
const cost: TaskFieldDef = { id: 'c', name: 'Cost', type: 'MONEY', currency: 'OMR' };
const old: TaskFieldDef = { id: 'o', name: 'Old', type: 'TEXT', archived: true, required: true };

describe('task form fields', () => {
  it('sends only changed values, in their stored form, and clears with null', () => {
    expect(fieldEdits([site, cost], { s: 'Rig 3', c: '150' }, { s: 'Rig 3', c: '120.000' })).toEqual({ values: { c: '150.000' }, problems: {} });
    expect(fieldEdits([site, cost], { s: 'Rig 3', c: '' }, { s: 'Rig 3', c: '120.000' })).toEqual({ values: { c: null }, problems: {} });
  });
  it('names a Required field left empty and a value that does not fit; an archived Required field is never asked', () => {
    const r = fieldEdits([site, cost, old], { c: 'lots' }, {});
    expect(Object.keys(r.problems).sort()).toEqual(['c', 's']);
    expect(r.problems.s).toBe('Fill in Site.');
  });
  it('shows an archived field only while the task has a value in it', () => {
    expect(formFields([site, old], {}).map((f) => f.id)).toEqual(['s']);
    expect(formFields([site, old], { o: 'x' }).map((f) => f.id)).toEqual(['s', 'o']);
  });
});
