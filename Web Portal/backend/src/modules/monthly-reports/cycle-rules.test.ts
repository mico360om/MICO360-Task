import { describe, expect, it } from 'vitest';
import type { WorkCalendar } from '../../lib/working-days';
import { approvalOpensOn, currentCycle, dueOn, figuresMode, openOn } from './cycle-rules';

const FRI_SAT: WorkCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [] };
const MON_FRI: WorkCalendar = { workingDays: [1, 2, 3, 4, 5], holidays: [] };

describe('cycle rules', () => {
  it('clamps the open day to the month length', () => {
    expect(openOn('2027-02', 31)).toBe('2027-02-28');
    expect(openOn('2028-02', 31)).toBe('2028-02-29');
    expect(openOn('2027-03', 20)).toBe('2027-03-20');
  });
  it('moves the due day off a Friday/Saturday weekend and a holiday', () => {
    // 2027-01-01 is a Friday.
    expect(dueOn('2026-12', 1, FRI_SAT)).toBe('2027-01-03');
    expect(dueOn('2026-12', 1, MON_FRI)).toBe('2027-01-01');
    expect(dueOn('2026-12', 1, { ...FRI_SAT, holidays: [{ day: '2027-01-03', name: 'x' }] })).toBe('2027-01-04');
    expect(dueOn('2027-01', 31, MON_FRI)).toBe('2027-03-01'); // Feb 28 2027 is a Sunday
  });
  it('picks the current cycle', () => {
    expect(currentCycle('2027-01-10', 20)).toBe('2026-12');
    expect(currentCycle('2027-01-25', 20)).toBe('2027-01');
    expect(currentCycle('2027-01-20', 20)).toBe('2027-01');
    expect(currentCycle('2027-03-05', 31)).toBe('2027-02');
  });
  it('opens approval on day 2 of the next month', () => {
    expect(approvalOpensOn('2026-12')).toBe('2027-01-02');
    expect(figuresMode('2026-12', '2027-01-01')).toBe('live');
    expect(figuresMode('2026-12', '2027-01-02')).toBe('snapshot');
  });
});
