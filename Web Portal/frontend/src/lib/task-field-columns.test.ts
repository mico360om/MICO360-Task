import { describe, expect, it } from 'vitest';
import { activeFieldFilter, fieldCellText, fieldColumns, fieldSortValue, matchesFieldFilters } from './task-field-columns';
import { requestFor } from './offline/send';
import type { OutboxItem } from './offline/outbox';
import { buildTaskTimeline } from './task-history-extra';
import type { TaskFieldDef } from './task-fields';

const costA: TaskFieldDef = { id: 'ca', name: 'Cost', type: 'MONEY', currency: 'OMR' };
const costB: TaskFieldDef = { id: 'cb', name: 'cost', type: 'MONEY', currency: 'OMR' };
const siteA: TaskFieldDef = { id: 'sa', name: 'Site', type: 'DROPDOWN', options: [{ id: '1', label: 'Rig 3' }, { id: '2', label: 'Yard' }] };
const old: TaskFieldDef = { id: 'oa', name: 'Old', type: 'TEXT', archived: true };
const cols = fieldColumns(new Map([['A', [costA, siteA, old]], ['B', [costB]]]));
const cost = cols.find((c) => c.name === 'Cost (OMR)')!;
const site = cols.find((c) => c.name === 'Site')!;

describe('custom task field columns and filters', () => {
  it('one column per name and type across projects; archived fields have none', () => {
    expect(cols.map((c) => c.name)).toEqual(['Cost (OMR)', 'Site']);
    expect([...cost.byProject.keys()]).toEqual(['A', 'B']);
  });
  it('each task reads its own project’s field; money sorts by amount', () => {
    const a = { projectId: 'A', fields: { ca: '150.000', sa: 'Yard' } };
    const b = { projectId: 'B', fields: { cb: '98765.000' } };
    expect(fieldCellText(cost, a)).toBe('150.000 OMR');
    expect(fieldCellText(cost, b)).toBe('98,765.000 OMR');
    expect(fieldSortValue(cost, b)).toBe(98765);
    expect(fieldCellText(site, b)).toBe('');
  });
  it('filters: a range, a pick, and a task whose project lacks the field never passes', () => {
    const a = { projectId: 'A', fields: { ca: '150.000', sa: 'Yard' } };
    const b = { projectId: 'B', fields: { cb: '98765.000' } };
    expect(matchesFieldFilters(a, cols, { [cost.id]: { kind: 'range', from: '100', to: '200' } })).toBe(true);
    expect(matchesFieldFilters(b, cols, { [cost.id]: { kind: 'range', from: '100', to: '200' } })).toBe(false);
    expect(matchesFieldFilters(a, cols, { [site.id]: { kind: 'pick', values: ['Yard'] } })).toBe(true);
    expect(matchesFieldFilters(b, cols, { [site.id]: { kind: 'pick', values: ['Yard'] } })).toBe(false);
    expect(activeFieldFilter({ kind: 'text', contains: '  ' })).toBe(false);
  });
});

describe('custom task fields elsewhere', () => {
  it('an offline change is sent as PUT /tasks/:id/fields', () => {
    const it0 = { id: 'o1', kind: 'fields.set', target: { type: 'task', id: 't1' }, payload: { values: { ca: '1.000' } }, base: {} } as unknown as OutboxItem;
    expect(requestFor(it0)).toMatchObject({ method: 'PUT', path: '/tasks/t1/fields', body: { values: { ca: '1.000' } } });
  });
  it('history shows the server’s words for a field change, one line each', () => {
    const items = buildTaskTimeline([
      { id: '2', action: 'FIELD_CHANGED', actorName: 'Omar', createdAt: new Date().toISOString(), meta: { text: 'changed Cost from 120.000 OMR to 150.000 OMR' } },
      { id: '1', action: 'FIELD_CHANGED', actorName: 'Omar', createdAt: new Date().toISOString(), meta: { text: 'set Site to Rig 3' } },
    ]);
    expect(items.map((i) => i.text)).toEqual(['changed Cost from 120.000 OMR to 150.000 OMR', 'set Site to Rig 3']);
  });
});
