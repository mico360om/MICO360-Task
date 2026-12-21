import { describe, it, expect } from 'vitest';
import { ACTIVITY_PERIODS, periodFromParams, periodParams, periodRange } from './activity-period';

const TODAY = '2026-12-21';
const read = (q: string) => periodFromParams(new URLSearchParams(q), TODAY);

describe('the Activity page’s period', () => {
  it('Today, the last 7 and 30 days (today included), this month so far, or days of one’s own', () => {
    expect(ACTIVITY_PERIODS.map((p) => p.label)).toEqual(['Today', 'Last 7 days', 'Last 30 days', 'This month', 'Custom']);
    expect(periodRange('today', TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(periodRange('last7', TODAY)).toEqual({ from: '2026-12-15', to: TODAY });
    expect(periodRange('last30', TODAY)).toEqual({ from: '2026-11-22', to: TODAY });
    expect(periodRange('month', TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
  });
  it('is read from the address; anything it can’t show is the last 7 days', () => {
    expect(read('period=today').period).toBe('today');
    expect(read('from=2026-10-01&to=2026-10-31')).toEqual({ period: 'custom', range: { from: '2026-10-01', to: '2026-10-31' } });
    for (const q of ['', 'period=custom', 'period=nonsense', 'from=2026-12-20', 'from=2026-12-20&to=2026-12-10', 'from=2026-12-20&to=2026-12-25', 'from=2025-01-01&to=2026-12-21']) {
      expect(read(q), q).toEqual({ period: 'last7', range: { from: '2026-12-15', to: TODAY } });
    }
  });
  it('goes back into the address, the default left out', () => {
    const shown = { from: '2026-12-15', to: TODAY };
    expect(periodParams('last7', shown)).toEqual({ period: '', from: '', to: '' });
    expect(periodParams('month', shown)).toEqual({ period: 'month', from: '', to: '' });
    expect(periodParams('custom', shown)).toEqual({ period: '', ...shown });
  });
});
