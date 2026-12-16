import { plural, t } from './i18n';
import { fmtNumber } from './i18n/format';
import type { KpiUnit } from './kpi-format';

/**
 * KPIs in words on the website, in the language in force (Arabic version, Dec 2026). lib/kpi-format.ts stays the
 * English copy shared with the server (its PDF and Excel file; a drift test keeps the two identical) — this file
 * says the same things through t(), so the English website reads exactly as before.
 */

/** A figure in words; '—' when there is none. Progress vs time reads "Ahead by 5%", "On plan", "Behind by 8%". */
export function kpiValueWords(metric: string, unit: KpiUnit, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (metric === 'progress') {
    if (value === 100) return t('On plan');
    return value > 100 ? t('Ahead by {count}%', { count: value - 100 }) : t('Behind by {count}%', { count: 100 - value });
  }
  switch (unit) {
    case 'percent':
      return `${value}%`;
    case 'days':
      return plural(value, { one: '{count} working day', other: '{count} working days' });
    case 'hours':
      return plural(value, { one: '{count} working hour', other: '{count} working hours' });
    case 'tasks':
      return plural(value, { one: '{count} task', other: '{count} tasks' });
    case 'perWeek':
      return t('{count} a week', { count: value });
    case 'items':
      return plural(value, { one: '{count} item', other: '{count} items' });
  }
}

/** A target in words: "At least 85%", "At most 2 working days", "No target". Progress: "On plan or ahead". */
export function kpiTargetWords(metric: string, unit: KpiUnit, direction: 'higher' | 'lower', target: number | null): string {
  if (target === null) return t('No target');
  if (metric === 'progress') return target === 100 ? t('On plan or ahead') : t('At least {count}% of plan', { count: target });
  const value = kpiValueWords(metric, unit, target);
  return direction === 'higher' ? t('At least {value}', { value }) : t('At most {value}', { value });
}

/** A custom KPI's value with its unit: "3 incidents", "72%", "1,200 OMR" (the unit is the person's own words). */
export function customValueWords(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const n = Number.isInteger(value) ? fmtNumber(value) : fmtNumber(value, { maximumFractionDigits: 2 });
  const u = unit.trim();
  if (!u) return n;
  return u === '%' ? `${n}%` : `${n} ${u}`;
}
