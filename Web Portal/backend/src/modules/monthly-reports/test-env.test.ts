import { describe, expect, it } from 'vitest';
import { monthlyReportClock, monthlyReportSpreadMs, monthlyReportTestEnv } from './test-env';

const REAL = Date.UTC(2026, 11, 21, 6, 0);
const DAY = 24 * 3600_000;
const vars = { MONTHLY_REPORTS_CLOCK_OFFSET_MS: String(-6 * DAY), MONTHLY_REPORTS_SWEEP_MS: '3000', MONTHLY_REPORTS_SPREAD_MS: '0' };

describe('monthly reports test-only settings', () => {
  it('a test server moves the clock and runs the sweep often, with no spread', () => {
    expect(monthlyReportClock('development', vars, () => REAL)().toISOString()).toBe('2026-12-15T06:00:00.000Z');
    expect(monthlyReportTestEnv('MONTHLY_REPORTS_SWEEP_MS', 'test', vars)).toBe(3000);
    expect(monthlyReportSpreadMs('development', vars)).toBe(0);
  });

  it('production ignores all three: the real clock, the default sweep and spread', () => {
    expect(monthlyReportClock('production', vars, () => REAL)().getTime()).toBe(REAL);
    expect(monthlyReportTestEnv('MONTHLY_REPORTS_CLOCK_OFFSET_MS', 'production', vars)).toBe(0);
    expect(monthlyReportTestEnv('MONTHLY_REPORTS_SWEEP_MS', 'production', vars)).toBe(0);
    expect(monthlyReportSpreadMs('production', vars)).toBe(120_000);
  });

  it('missing or not a number → no change', () => {
    expect(monthlyReportClock('development', {}, () => REAL)().getTime()).toBe(REAL);
    expect(monthlyReportTestEnv('MONTHLY_REPORTS_SWEEP_MS', 'development', { MONTHLY_REPORTS_SWEEP_MS: 'soon' })).toBe(0);
    expect(monthlyReportSpreadMs('development', {})).toBe(120_000);
  });
});
