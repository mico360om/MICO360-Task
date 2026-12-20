import { describe, it, expect } from 'vitest';
import { firstProblem, move, newField, retype } from './template-draft';

describe('template draft', () => {
  it('a field turned into automatic figures is no longer required', () => {
    const f = { ...newField('SHORT_TEXT'), label: 'Budget', required: true };
    expect(retype(f, 'AUTO')).toMatchObject({ type: 'AUTO', required: false, block: 'tasks' });
    expect(retype(f, 'NUMBER').required).toBe(true);
  });

  it('moves stop at the ends', () => {
    expect(move(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(move(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
  });

  it('a single choice needs two options, in the server’s words', () => {
    const f = { ...newField('CHOICE'), label: 'Status', options: ['On track'] };
    expect(firstProblem('Contoso', [{ id: 's_a', title: 'A', fields: [f] }])?.text).toBe('“Status” needs at least 2 options.');
  });
});
