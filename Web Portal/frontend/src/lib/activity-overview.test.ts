import { describe, it, expect } from 'vitest';
import { comparedText, insightText, rangeBefore, trendBars } from './activity-overview';

describe('the trend’s bars', () => {
  it('a bar a day, quiet days too', () => {
    const { unit, bars } = trendBars({ from: '2026-12-15', to: '2026-12-21' }, [{ day: '2026-12-16', count: 4 }], 0);
    expect(unit).toBe('day');
    expect(bars.map((b) => b.count)).toEqual([0, 4, 0, 0, 0, 0, 0]);
  });
  it('a bar a week when the period is long, from the company’s week start; every change is in one', () => {
    const { unit, bars } = trendBars({ from: '2026-10-01', to: '2026-12-21' }, [{ day: '2026-10-01', count: 1 }, { day: '2026-10-03', count: 2 }, { day: '2026-10-04', count: 5 }, { day: '2026-12-21', count: 3 }], 0);
    expect(unit).toBe('week');
    // 1 October 2026 is a Thursday: a short first week, then Sundays.
    expect(bars[0]).toEqual({ from: '2026-10-01', to: '2026-10-03', count: 3 });
    expect(bars[1]).toEqual({ from: '2026-10-04', to: '2026-10-10', count: 5 });
    expect(bars.at(-1)).toEqual({ from: '2026-12-20', to: '2026-12-21', count: 3 });
    expect(bars.reduce((n, b) => n + b.count, 0)).toBe(11);
  });
});

describe('against the days before', () => {
  it('as many days, ending the day before the period', () => {
    expect(rangeBefore({ from: '2026-12-15', to: '2026-12-21' })).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(rangeBefore({ from: '2026-12-21', to: '2026-12-21' })).toEqual({ from: '2026-12-20', to: '2026-12-20' });
  });
  it('in words', () => {
    expect([comparedText(5, 2), comparedText(2, 5), comparedText(3, 3)]).toEqual(['3 more than before', '3 fewer than before', 'Same as before']);
  });
});

describe('insights in words', () => {
  it('one short sentence each', () => {
    expect(insightText({ code: 'OVERDUE', count: 1, of: 6 })).toBe('1 of the 6 tasks worked on is overdue.');
    expect(insightText({ code: 'OVERDUE', count: 2, of: 6 })).toBe('2 of the 6 tasks worked on are overdue.');
    expect(insightText({ code: 'MORE_FINISHED', completed: 4, created: 1 })).toBe('More was finished than created: 4 finished, 1 created.');
    expect(insightText({ code: 'QUIET_PROJECTS', count: 2, of: 5, names: ['Contoso', 'Fabrikam'] })).toBe('2 of 5 active projects had no activity: Contoso and Fabrikam.');
    expect(insightText({ code: 'QUIET_PROJECTS', count: 4, of: 5, names: [] })).toBe('4 of 5 active projects had no activity.');
    expect(insightText({ code: 'BUSIEST_DAY', day: '2026-12-20', count: 6 })).toBe('The busiest day was Sunday 20 Dec, with 6 changes.');
    expect(insightText({ code: 'SOMETHING_NEW' } as never)).toBe('');
  });
});
