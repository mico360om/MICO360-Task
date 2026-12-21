/**
 * Monthly reports (design §7 "Test-only env"): the settings a TEST server may use to move the monthly-report clock and
 * to run the cycle sweep often and without pauses. All are ignored when NODE_ENV=production.
 *
 *   MONTHLY_REPORTS_CLOCK_OFFSET_MS   added to the clock of the setup, report and management services and the sweep
 *   MONTHLY_REPORTS_SWEEP_MS          how often the sweep runs (default 15 min, first run after 3)
 *   MONTHLY_REPORTS_PDF_MAX_KB        the largest PDF the management email carries (default 10 MB), to test one too large
 *   MONTHLY_REPORTS_SPREAD_MS         the spread of a batch of reminders (default 120 000; 0 = no pauses)
 */
export type MonthlyReportTestVar = 'MONTHLY_REPORTS_CLOCK_OFFSET_MS' | 'MONTHLY_REPORTS_SWEEP_MS' | 'MONTHLY_REPORTS_SPREAD_MS' | 'MONTHLY_REPORTS_PDF_MAX_KB';
type Vars = Record<string, string | undefined>;

/** The number a test setting holds; 0 when it is missing, not a number, or the server is in production. */
export function monthlyReportTestEnv(name: MonthlyReportTestVar, nodeEnv: string, vars: Vars = process.env): number {
  if (nodeEnv === 'production') return 0;
  return Number(vars[name] ?? 0) || 0;
}

/** The monthly-report clock: the real time, moved by MONTHLY_REPORTS_CLOCK_OFFSET_MS on a test server only. */
export function monthlyReportClock(nodeEnv: string, vars: Vars = process.env, real: () => number = Date.now): () => Date {
  const offset = monthlyReportTestEnv('MONTHLY_REPORTS_CLOCK_OFFSET_MS', nodeEnv, vars);
  return () => new Date(real() + offset);
}

/** The reminders' spread: 2 minutes, or MONTHLY_REPORTS_SPREAD_MS (0 allowed) on a test server. */
export function monthlyReportSpreadMs(nodeEnv: string, vars: Vars = process.env): number {
  return nodeEnv !== 'production' && vars.MONTHLY_REPORTS_SPREAD_MS !== undefined ? monthlyReportTestEnv('MONTHLY_REPORTS_SPREAD_MS', nodeEnv, vars) : 120_000;
}
