import { describe, it, expect, afterEach } from 'vitest';
import { presetRange, presetOf, rangeFromParams, withRange, rangeWords, rangeDays, MAX_RANGE_DAYS } from './report-range';
import { setLanguage } from './i18n';

// Reports date range (owner, 16 Dec 2026). "Today" in these tests: 16 Dec 2026.
const TODAY = '2026-12-16';

describe('presetRange: the quick choices', () => {
  it('This month: the 1st to today (the default)', () => {
    expect(presetRange('month', TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-16' });
  });
  it('Last month: the whole previous month, across a year end too', () => {
    expect(presetRange('lastMonth', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('lastMonth', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('lastMonth', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
  it('This quarter, This year, Last 30 days: up to today', () => {
    expect(presetRange('quarter', TODAY)).toEqual({ from: '2026-10-01', to: '2026-12-16' });
    expect(presetRange('quarter', '2026-05-02')).toEqual({ from: '2026-04-01', to: '2026-05-02' });
    expect(presetRange('year', TODAY)).toEqual({ from: '2026-01-01', to: '2026-12-16' });
    expect(presetRange('last30', TODAY)).toEqual({ from: '2026-11-17', to: '2026-12-16' });
  });
});

describe('presetOf: which quick choice a range is', () => {
  it('names the matching choice, else none (a custom range)', () => {
    expect(presetOf({ from: '2026-12-01', to: '2026-12-16' }, TODAY)).toBe('month');
    expect(presetOf({ from: '2026-11-01', to: '2026-11-30' }, TODAY)).toBe('lastMonth');
    expect(presetOf({ from: '2026-11-17', to: '2026-12-16' }, TODAY)).toBe('last30');
    expect(presetOf({ from: '2026-12-02', to: '2026-12-16' }, TODAY)).toBeNull();
  });
  it('on the 1st, This month wins over the one-day ranges it equals', () => {
    expect(presetOf({ from: '2026-10-01', to: '2026-10-01' }, '2026-10-01')).toBe('month');
  });
});

describe('the range in the address', () => {
  it('This month is left out; a quick choice is kept by name; a custom range by its days', () => {
    expect(withRange(new URLSearchParams('x=1'), 'month', presetRange('month', TODAY)).toString()).toBe('x=1');
    expect(withRange(new URLSearchParams('from=2026-01-01&to=2026-01-02'), 'lastMonth', presetRange('lastMonth', TODAY)).toString()).toBe('range=lastMonth');
    expect(withRange(new URLSearchParams('range=year'), 'custom', { from: '2026-12-02', to: '2026-12-10' }).toString()).toBe('from=2026-12-02&to=2026-12-10');
  });
  it('reads it back: a name from today, days as they are; anything unusable is This month', () => {
    expect(rangeFromParams(new URLSearchParams(''), TODAY)).toEqual({ choice: 'month', from: '2026-12-01', to: '2026-12-16' });
    expect(rangeFromParams(new URLSearchParams('range=quarter'), TODAY)).toEqual({ choice: 'quarter', from: '2026-10-01', to: '2026-12-16' });
    expect(rangeFromParams(new URLSearchParams('from=2026-12-02&to=2026-12-10'), TODAY)).toEqual({ choice: 'custom', from: '2026-12-02', to: '2026-12-10' });
    // Backwards, in the future, half a date, longer than a year, an unknown name: This month.
    for (const bad of ['from=2026-12-10&to=2026-12-02', 'from=2026-12-01&to=2026-12-20', 'from=2026-12&to=2026-12-10', 'from=2024-01-01&to=2026-12-10', 'range=decade']) {
      expect(rangeFromParams(new URLSearchParams(bad), TODAY), bad).toEqual({ choice: 'month', from: '2026-12-01', to: '2026-12-16' });
    }
  });
  it('counts its days (both ends included) and allows up to a year', () => {
    expect(rangeDays({ from: '2026-12-01', to: '2026-12-16' })).toBe(16);
    expect(MAX_RANGE_DAYS).toBe(366);
  });
});

describe('rangeWords: the range in words', () => {
  afterEach(async () => {
    await setLanguage('en');
  });
  it('"1 Dec – 16 Dec 2026"; the years spelt out when they differ', () => {
    expect(rangeWords({ from: '2026-12-01', to: '2026-12-16' })).toBe('1 Dec – 16 Dec 2026');
    expect(rangeWords({ from: '2025-12-15', to: '2026-01-10' })).toBe('15 Dec 2025 – 10 Jan 2026');
    expect(rangeWords({ from: '2026-12-16', to: '2026-12-16' })).toBe('16 Dec 2026');
  });
  it('in Arabic, Arabic month names', async () => {
    await setLanguage('ar');
    expect(rangeWords({ from: '2026-12-01', to: '2026-12-16' })).toMatch(/ديسمبر/);
  });
});
