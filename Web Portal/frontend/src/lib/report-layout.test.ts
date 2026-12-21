import { describe, expect, it } from 'vitest';
import { wholeRow } from './report-layout';

const f = (...types: string[]) => types.map((type) => ({ type }) as { type: 'NUMBER' });

describe('a report section in two columns', () => {
  it('pairs fields in their order; a wide one and one left alone take the whole row', () => {
    expect(wholeRow(f('NUMBER', 'PERCENT', 'LONG_TEXT'))).toEqual([false, false, true]);
    expect(wholeRow(f('NUMBER', 'TABLE', 'LONG_TEXT', 'CHOICE'))).toEqual([true, true, false, false]);
    expect(wholeRow(f('MATRIX', 'AUTO'))).toEqual([true, true]);
    expect(wholeRow([])).toEqual([]);
  });
});
