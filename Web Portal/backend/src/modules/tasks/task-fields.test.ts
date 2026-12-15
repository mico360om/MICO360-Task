import { describe, it, expect } from 'vitest';
import {
  checkFieldDefinition,
  currencyDecimals,
  fieldChangeText,
  fieldMatchesFilter,
  fieldNameKey,
  fieldNumber,
  fieldTransferPlan,
  formatFieldValue,
  parseFieldValue,
  type TaskFieldDef,
} from './task-fields';

const f = (type: TaskFieldDef['type'], extra: Partial<TaskFieldDef> = {}): TaskFieldDef => ({ id: `f-${type}`, name: type, type, ...extra });
const ok = (v: string | null) => ({ ok: true, value: v });

describe('task field values', () => {
  it('reads empty as no value, for every type', () => {
    for (const t of ['TEXT', 'LONG_TEXT', 'NUMBER', 'MONEY', 'DATE', 'DROPDOWN', 'YES_NO', 'LINK'] as const) {
      expect(parseFieldValue(f(t), '  ')).toEqual(ok(null));
      expect(parseFieldValue(f(t), null)).toEqual(ok(null));
    }
  });

  it('keeps text on one line and long text as written', () => {
    expect(parseFieldValue(f('TEXT'), '  Rig   3 \n north ')).toEqual(ok('Rig 3 north'));
    expect(parseFieldValue(f('TEXT'), 'x'.repeat(201)).ok).toBe(false);
    expect(parseFieldValue(f('LONG_TEXT'), ' line 1\nline 2 ')).toEqual(ok('line 1\nline 2'));
  });

  it('reads numbers with thousands commas and refuses words', () => {
    expect(parseFieldValue(f('NUMBER'), '1,250.50')).toEqual(ok('1250.5'));
    expect(parseFieldValue(f('NUMBER'), 42)).toEqual(ok('42'));
    expect(parseFieldValue(f('NUMBER'), '-3')).toEqual(ok('-3'));
    expect(parseFieldValue(f('NUMBER'), 'twelve')).toMatchObject({ ok: false, problem: expect.stringContaining('number') });
  });

  it('keeps money to its currency’s decimals (OMR has 3) and drops the currency written with it', () => {
    expect(parseFieldValue(f('MONEY'), '150')).toEqual(ok('150.000'));
    expect(parseFieldValue(f('MONEY'), 'OMR 1,234.5678')).toEqual(ok('1234.568'));
    expect(parseFieldValue(f('MONEY', { currency: 'USD' }), '$12.5')).toEqual(ok('12.50'));
    expect(currencyDecimals('omr')).toBe(3);
    expect(currencyDecimals('JPY')).toBe(0);
    expect(currencyDecimals('EUR')).toBe(2);
  });

  it('reads dates as a calendar day, day first when written with slashes', () => {
    expect(parseFieldValue(f('DATE'), '2026-12-15')).toEqual(ok('2026-12-15'));
    expect(parseFieldValue(f('DATE'), '5/1/2027')).toEqual(ok('2027-01-05'));
    expect(parseFieldValue(f('DATE'), new Date(Date.UTC(2026, 11, 15)))).toEqual(ok('2026-12-15'));
    expect(parseFieldValue(f('DATE'), '2026-02-30').ok).toBe(false);
  });

  it('takes a dropdown option whatever its case, and refuses one that is not there', () => {
    const d = f('DROPDOWN', { options: [{ id: 'a', label: 'Rig 3' }, { id: 'b', label: 'Yard' }] });
    expect(parseFieldValue(d, 'rig  3')).toEqual(ok('Rig 3'));
    expect(parseFieldValue(d, 'Office')).toMatchObject({ ok: false, problem: expect.stringContaining('Rig 3') });
  });

  it('reads yes and no in several ways', () => {
    for (const v of ['yes', 'Y', 'true', true, '1']) expect(parseFieldValue(f('YES_NO'), v)).toEqual(ok('yes'));
    for (const v of ['no', 'N', 'false', false, '0']) expect(parseFieldValue(f('YES_NO'), v)).toEqual(ok('no'));
    expect(parseFieldValue(f('YES_NO'), 'maybe').ok).toBe(false);
  });

  it('accepts web links only (adding https:// to a bare address)', () => {
    expect(parseFieldValue(f('LINK'), 'contoso.com/po/12')).toEqual(ok('https://contoso.com/po/12'));
    expect(parseFieldValue(f('LINK'), 'http://fabrikam.example/x')).toEqual(ok('http://fabrikam.example/x'));
    expect(parseFieldValue(f('LINK'), 'javascript:alert(1)').ok).toBe(false);
    expect(parseFieldValue(f('LINK'), 'not a link').ok).toBe(false);
  });

  it('shows values in plain words', () => {
    expect(formatFieldValue(f('MONEY'), '150.000')).toBe('150.000 OMR');
    expect(formatFieldValue(f('NUMBER'), '1250.5')).toBe('1,250.5');
    expect(formatFieldValue(f('DATE'), '2026-12-15')).toBe('15 Dec 2026');
    expect(formatFieldValue(f('YES_NO'), 'yes')).toBe('Yes');
    expect(formatFieldValue(f('TEXT'), null)).toBe('');
    expect(fieldNumber(f('MONEY'), '150.000')).toBe(150);
    expect(fieldNumber(f('TEXT'), '150')).toBeNull();
  });

  it('words the history line', () => {
    const cost = f('MONEY', { name: 'Cost' });
    expect(fieldChangeText(cost, '120.000', '150.000')).toBe('changed Cost from 120.000 OMR to 150.000 OMR');
    expect(fieldChangeText(f('TEXT', { name: 'Site' }), null, 'Rig 3')).toBe('set Site to Rig 3');
    expect(fieldChangeText(f('TEXT', { name: 'PO number' }), 'PO-1', null)).toBe('cleared PO number');
    expect(fieldChangeText(f('LONG_TEXT', { name: 'Notes' }), 'a', 'b')).toBe('changed Notes');
  });
});

describe('task field definitions', () => {
  it('cleans a name, keeps the type’s own settings and refuses what doesn’t fit', () => {
    expect(checkFieldDefinition({ name: '  PO   number ', type: 'TEXT' })).toMatchObject({ ok: true, field: { name: 'PO number', type: 'TEXT', currency: null, options: null } });
    expect(checkFieldDefinition({ name: 'Cost', type: 'MONEY' })).toMatchObject({ ok: true, field: { currency: 'OMR' } });
    expect(checkFieldDefinition({ name: 'Cost', type: 'MONEY', currency: 'usd' })).toMatchObject({ ok: true, field: { currency: 'USD' } });
    expect(checkFieldDefinition({ name: 'Cost', type: 'MONEY', currency: 'dollars' }).ok).toBe(false);
    expect(checkFieldDefinition({ name: '', type: 'TEXT' }).ok).toBe(false);
    expect(checkFieldDefinition({ name: 'X', type: 'COLOUR' as never }).ok).toBe(false);
    expect(checkFieldDefinition({ name: 'Site', type: 'DROPDOWN', options: [] }).ok).toBe(false);
    const many = Array.from({ length: 51 }, (_, i) => ({ id: `o${i}`, label: `Option ${i}` }));
    expect(checkFieldDefinition({ name: 'Site', type: 'DROPDOWN', options: many }).ok).toBe(false);
    expect(checkFieldDefinition({ name: 'Site', type: 'DROPDOWN', options: [{ label: 'Yard' }, { label: 'yard' }] }).ok).toBe(false);
    const r = checkFieldDefinition({ name: 'Site', type: 'DROPDOWN', options: [{ label: ' Yard ' }, { id: 'keep', label: 'Rig 3' }] });
    expect(r.ok && r.field.options?.map((o) => o.label)).toEqual(['Yard', 'Rig 3']);
    expect(r.ok && r.field.options?.[1]?.id).toBe('keep');
    expect(r.ok && r.field.options?.[0]?.id).toMatch(/\w+/);
  });

  it('compares names case and spaces aside', () => {
    expect(fieldNameKey(' PO  Number')).toBe(fieldNameKey('po number'));
  });
});

describe('moving values to another project', () => {
  it('keeps a value where the new project has a live field of the same name and type', () => {
    const from = [f('TEXT', { id: 'a', name: 'Site' }), f('MONEY', { id: 'b', name: 'Cost' }), f('TEXT', { id: 'c', name: 'PO number' }), f('DROPDOWN', { id: 'd', name: 'Zone', options: [{ id: '1', label: 'North' }] })];
    const to = [
      f('TEXT', { id: 'x', name: 'site' }),
      f('NUMBER', { id: 'y', name: 'Cost' }),
      f('DROPDOWN', { id: 'z', name: 'Zone', options: [{ id: '9', label: 'South' }] }),
      f('TEXT', { id: 'w', name: 'PO number', archived: true }),
    ];
    const plan = fieldTransferPlan(from, to, { a: 'Rig 3', b: '1.000', c: 'PO-7', d: 'North' });
    expect(plan.keep).toEqual([{ fromId: 'a', toId: 'x', value: 'Rig 3' }]);
    expect(plan.drop).toEqual(['Cost', 'PO number', 'Zone']);
  });
});

describe('field filters', () => {
  it('matches text, ranges, picks and yes/no', () => {
    expect(fieldMatchesFilter(f('TEXT'), 'Rig 3 north', { kind: 'text', contains: 'RIG' })).toBe(true);
    expect(fieldMatchesFilter(f('TEXT'), null, { kind: 'text', contains: 'rig' })).toBe(false);
    expect(fieldMatchesFilter(f('MONEY'), '150.000', { kind: 'range', from: '100', to: '200' })).toBe(true);
    expect(fieldMatchesFilter(f('MONEY'), '250.000', { kind: 'range', to: '200' })).toBe(false);
    expect(fieldMatchesFilter(f('DATE'), '2026-12-15', { kind: 'range', from: '2026-12-01', to: '2026-12-31' })).toBe(true);
    expect(fieldMatchesFilter(f('DATE'), '2027-01-01', { kind: 'range', to: '2026-12-31' })).toBe(false);
    expect(fieldMatchesFilter(f('DROPDOWN'), 'Yard', { kind: 'pick', values: ['Yard', 'Rig 3'] })).toBe(true);
    expect(fieldMatchesFilter(f('YES_NO'), null, { kind: 'pick', values: ['no'] })).toBe(false);
    expect(fieldMatchesFilter(f('YES_NO'), 'yes', { kind: 'pick', values: ['yes'] })).toBe(true);
  });
});
