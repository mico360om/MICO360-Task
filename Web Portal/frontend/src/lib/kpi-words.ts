/**
 * KPIs in words on the website, in the language in force (Arabic version, stage D). The same words as
 * lib/kpi-format.ts (which stays an identical copy of the server's, used by its PDF and Excel file): "85%",
 * "2.3 working days", "Behind by 8%", "At least 85%", "No target".
 */
import type { KpiUnit } from './kpi-format';
import type { KpiPeriod, TrendPoint } from '../api/kpis';
import { currentLang, msg, plural, t } from './i18n';
import { fmtDate } from './i18n/format';

/** A figure in words; '—' when there is none. Progress vs time reads "Ahead by 5%", "On plan", "Behind by 8%". */
export function kpiValueText(metric: string, unit: KpiUnit, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (metric === 'progress') {
    if (value === 100) return t('On plan');
    return value > 100 ? t('Ahead by {value}%', { value: value - 100 }) : t('Behind by {value}%', { value: 100 - value });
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
      return t('{value} a week', { value });
    case 'items':
      return plural(value, { one: '{count} item', other: '{count} items' });
  }
}

/** A target in words: "At least 85%", "At most 2 working days", "No target". Progress: "On plan or ahead". */
export function kpiTargetText(metric: string, unit: KpiUnit, direction: 'higher' | 'lower', target: number | null): string {
  if (target === null) return t('No target');
  if (metric === 'progress') return target === 100 ? t('On plan or ahead') : t('At least {value}% of plan', { value: target });
  const value = kpiValueText(metric, unit, target);
  return direction === 'higher' ? t('At least {value}', { value }) : t('At most {value}', { value });
}

/**
 * The fixed words the server sends with each KPI (backend kpis/kpi-defs.ts: the 13 KPI names, their help lines and
 * the light words), listed here so they have Arabic. Shown through `kpiWord`; anything else stays as the server wrote it.
 */
export const KPI_SERVER_WORDS = [
  msg('Tasks completed'), msg('Finished in the period (handed in for approval counts)'),
  msg('On-time completion'), msg('Finished on or before the agreed due day, of those finished with one'),
  msg('Overdue'), msg('Open tasks past their agreed due day, of open tasks with one'),
  msg('Average days late'), msg('Working days late, of tasks finished late'),
  msg('Overdue now'), msg('Their open tasks past the agreed due day'),
  msg('Workload'), msg('Planned hours against the hours they have'),
  msg('Progress vs time'), msg('Completion against the share of planned time used'),
  msg('Tasks finished per week'), msg('Average over the period'),
  msg('Start to done'), msg('Average working days from start (or creation) to done'),
  msg('Approval turnaround'), msg('Average working hours from handed in to approved or sent back'),
  msg('Update responsiveness'), msg('Median working hours to answer a comment or @mention'),
  msg('Open blocked'), msg('Tasks in a Blocked column now'),
  msg('Action items closed'), msg('Meeting action items they closed in the period'),
  // The lights
  msg('On target'), msg('Off target'), msg('No target'), msg('No data yet'),
  // The fixed detail lines under a tile (backend kpis/kpi-service.ts)
  msg('Nothing with a due day finished yet'), msg('No open tasks with a due day'), msg('None finished late'),
  msg('Needs a start and a target date'), msg('No approvals decided'), msg('Nothing blocked'), msg('Nothing to answer yet'),
] as const;

/** A KPI word from the server (name, help line, light) in the language in force. */
export const kpiWord = (s: string): string => (!s ? s : s === 'Close' ? t('Close', undefined, 'kpi light') : t(s));

const num = (s: string) => Number(s);

/**
 * The words under a KPI tile, in the language in force. The server writes them in English (kpi-service.ts
 * projectDetail / personDetail): fixed lines go through `kpiWord`, the ones with numbers are read back and said again
 * here; anything not recognised is shown as the server wrote it. English: unchanged.
 */
export function kpiDetail(s: string | null): string | null {
  if (!s || currentLang() === 'en') return s;
  let m: RegExpExecArray | null;
  if ((m = /^(\d+) of (\d+) tasks? finished on time$/.exec(s))) return plural(num(m[2]!), { one: '{done} of {count} task finished on time', other: '{done} of {count} tasks finished on time' }, { done: num(m[1]!) });
  if ((m = /^(\d+) of (\d+) tasks? on time$/.exec(s))) return plural(num(m[2]!), { one: '{done} of {count} task on time', other: '{done} of {count} tasks on time' }, { done: num(m[1]!) });
  if ((m = /^(\d+) of (\d+) open tasks? with a due day$/.exec(s))) return plural(num(m[2]!), { one: '{late} of {count} open task with a due day', other: '{late} of {count} open tasks with a due day' }, { late: num(m[1]!) });
  if ((m = /^Of (\d+) open tasks? with a due day$/.exec(s))) return plural(num(m[1]!), { one: 'Of {count} open task with a due day', other: 'Of {count} open tasks with a due day' });
  if ((m = /^(\d+) tasks? finished late$/.exec(s))) return plural(num(m[1]!), { one: '{count} task finished late', other: '{count} tasks finished late' });
  if ((m = /^(\d+) tasks? finished$/.exec(s))) return plural(num(m[1]!), { one: '{count} task finished', other: '{count} tasks finished' });
  if ((m = /^([\d.]+)% done · ([\d.]+)% of the time used$/.exec(s))) return t('{done}% done · {used}% of the time used', { done: num(m[1]!), used: num(m[2]!) });
  if ((m = /^(\d+) decisions? as approver$/.exec(s))) return plural(num(m[1]!), { one: '{count} decision as approver', other: '{count} decisions as approver' });
  if ((m = /^(\d+) decisions?$/.exec(s))) return plural(num(m[1]!), { one: '{count} decision', other: '{count} decisions' });
  if ((m = /^Oldest (\d+) days?$/.exec(s))) return plural(num(m[1]!), { one: 'Oldest {count} day', other: 'Oldest {count} days' });
  if ((m = /^(\d+) answers?$/.exec(s))) return plural(num(m[1]!), { one: '{count} answer', other: '{count} answers' });
  if ((m = /^(\d+) open tasks? · planned hours come from work blocks in the Calendar$/.exec(s)))
    return plural(num(m[1]!), { one: '{count} open task · planned hours come from work blocks in the Calendar', other: '{count} open tasks · planned hours come from work blocks in the Calendar' });
  if ((m = /^(\d+) open tasks? · ([\d.]+) h planned of ([\d.]+) h$/.exec(s)))
    return plural(num(m[1]!), { one: '{count} open task · {planned} h planned of {capacity} h', other: '{count} open tasks · {planned} h planned of {capacity} h' }, { planned: num(m[2]!), capacity: num(m[3]!) });
  return kpiWord(s);
}

const isoDay = (key: string) => `${key.slice(0, 10)}T12:00:00Z`;
const day = (key: string, opts: Intl.DateTimeFormatOptions) => fmtDate(isoDay(key), { ...opts, timeZone: 'UTC' });

/** "1–16 Dec 2026", "1 Oct – 11 Nov 2026", "3 Dec 2025 – 2 Jan 2026" in the language in force (as the server's rangeWords). */
function rangeText(from: string, to: string): string {
  const full: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  if (from === to) return day(from, full);
  if (from.slice(0, 7) === to.slice(0, 7)) return t('{first}–{last}', { first: Number(from.slice(8, 10)), last: day(to, full) });
  if (from.slice(0, 4) === to.slice(0, 4)) return t('{from} – {to}', { from: day(from, { day: 'numeric', month: 'short' }), to: day(to, full) });
  return t('{from} – {to}', { from: day(from, full), to: day(to, full) });
}

/** A KPI period's name ("This month (1–16 Dec 2026)"): the server's in English, rebuilt from its days otherwise. */
export function kpiPeriodLabel(p: KpiPeriod): string {
  if (currentLang() === 'en') return p.label;
  if (p.kind === 'week') return t('This week ({range})', { range: rangeText(p.from, p.to) });
  if (p.kind === 'month') return t('This month ({range})', { range: rangeText(p.from, p.to) });
  if (p.kind === 'quarter') return t('This quarter ({range})', { range: rangeText(p.from, p.to) });
  return rangeText(p.from, p.end);
}

/** A trend point's name ("Nov", "Nov 2025", "3 Nov"): the server's in English, rebuilt from its key otherwise. */
export function kpiPointLabel(p: TrendPoint): string {
  if (currentLang() === 'en') return p.label;
  if (/^\d{4}-\d{2}$/.test(p.key)) return day(`${p.key}-15`, /\d{4}/.test(p.label) ? { month: 'short', year: 'numeric' } : { month: 'short' });
  if (/^\d{4}-\d{2}-\d{2}$/.test(p.key)) return day(p.key, { day: 'numeric', month: 'short' });
  return p.label;
}
