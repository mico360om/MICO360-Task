/** Monthly reports (design §8): month-on-month comparison, traffic-light colours and trend series. Pure. */

export type Better = 'HIGHER' | 'LOWER';
export type Arrow = 'up' | 'down' | 'same';

export interface Comparison {
  change: number | null;
  arrow: Arrow | null;
  /** Whether the change is an improvement; null when it is unchanged, unknown or the field has no better direction. */
  good: boolean | null;
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

export function compareValue(now: number | null, last: number | null, better?: Better): Comparison {
  if (now === null || last === null) return { change: null, arrow: null, good: null };
  const change = round(now - last);
  if (change === 0) return { change: 0, arrow: 'same', good: null };
  const up = change > 0;
  return { change, arrow: up ? 'up' : 'down', good: better ? (better === 'HIGHER') === up : null };
}

/** Green when the value meets the target, amber within 10 % of it, red otherwise. */
export function ragOf(value: number | null, target: number | null | undefined, better: Better): 'green' | 'amber' | 'red' | null {
  if (value === null || target === null || target === undefined) return null;
  if (better === 'HIGHER') {
    if (value >= target) return 'green';
    return value >= target - Math.abs(target) * 0.1 ? 'amber' : 'red';
  }
  if (value <= target) return 'green';
  return value <= target + Math.abs(target) * 0.1 ? 'amber' : 'red';
}

const numeric = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};

export interface TrendReport {
  month: string;
  answers: Record<string, unknown> | null;
  figures: Record<string, unknown> | null;
}

/**
 * One number per month for a field id (read from the answers, so a renamed field keeps its history), or for
 * 'auto:<block>.<name>' (read from figures[block][name], e.g. 'auto:tasks.finished'). Null where nothing was reported.
 */
export function trendSeries(reports: TrendReport[], key: string, months: string[]): (number | null)[] {
  const byMonth = new Map(reports.map((r) => [r.month, r]));
  let auto: [string, string] | null = null;
  if (key.startsWith('auto:')) {
    const [block, ...rest] = key.slice(5).split('.');
    auto = [block ?? '', rest.join('.')];
  }
  return months.map((m) => {
    const r = byMonth.get(m);
    if (!r) return null;
    if (auto) {
      const b = r.figures?.[auto[0]];
      return b && typeof b === 'object' ? numeric((b as Record<string, unknown>)[auto[1]]) : null;
    }
    return numeric(r.answers?.[key]);
  });
}
