import { describe, expect, it } from 'vitest';
import { compareValue, ragOf, trendSeries } from './compare-rules';

describe('compareValue', () => {
  it('higher is better', () => {
    expect(compareValue(12, 10, 'HIGHER')).toEqual({ change: 2, arrow: 'up', good: true });
    expect(compareValue(8, 10, 'HIGHER')).toEqual({ change: -2, arrow: 'down', good: false });
  });
  it('lower is better', () => {
    expect(compareValue(8, 10, 'LOWER')).toEqual({ change: -2, arrow: 'down', good: true });
    expect(compareValue(12, 10, 'LOWER').good).toBe(false);
  });
  it('same, unknown and undirected', () => {
    expect(compareValue(10, 10, 'HIGHER')).toEqual({ change: 0, arrow: 'same', good: null });
    expect(compareValue(null, 10, 'HIGHER')).toEqual({ change: null, arrow: null, good: null });
    expect(compareValue(10, null)).toEqual({ change: null, arrow: null, good: null });
    expect(compareValue(11, 10)).toEqual({ change: 1, arrow: 'up', good: null });
    expect(compareValue(0.3, 0.1, 'HIGHER').change).toBe(0.2);
  });
});

describe('ragOf', () => {
  it('higher is better', () => {
    expect(ragOf(100, 100, 'HIGHER')).toBe('green');
    expect(ragOf(90, 100, 'HIGHER')).toBe('amber');
    expect(ragOf(89, 100, 'HIGHER')).toBe('red');
  });
  it('lower is better', () => {
    expect(ragOf(100, 100, 'LOWER')).toBe('green');
    expect(ragOf(110, 100, 'LOWER')).toBe('amber');
    expect(ragOf(111, 100, 'LOWER')).toBe('red');
  });
  it('null without a value or target', () => {
    expect(ragOf(null, 10, 'HIGHER')).toBeNull();
    expect(ragOf(5, null, 'HIGHER')).toBeNull();
  });
});

describe('trendSeries', () => {
  const reports = [
    { month: '2026-10', answers: { f_rev: 10 }, figures: { tasks: { finished: 4 } } },
    { month: '2026-11', answers: { f_rev: '12.5' }, figures: { tasks: { finished: 6 } } },
    { month: '2027-01', answers: { f_rev: 'n/a' }, figures: null },
  ];
  const months = ['2026-10', '2026-11', '2026-12', '2027-01'];
  it('follows a field id across versions where the label changed', () => {
    // the frozen structures label f_rev differently; only the id is used
    expect(trendSeries(reports, 'f_rev', months)).toEqual([10, 12.5, null, null]);
  });
  it('reads auto figures', () => {
    expect(trendSeries(reports, 'auto:tasks.finished', months)).toEqual([4, 6, null, null]);
    expect(trendSeries(reports, 'auto:risks.open', months)).toEqual([null, null, null, null]);
  });
});
