import { shiftDayKey, zonedDayKey } from '../../lib/due-date';

export interface RetentionCopy {
  id: string;
  createdAt: Date;
  /** It did not pass its check (damaged, or locked with another key): it can't be restored. */
  bad?: boolean;
}

export type CopyKind = 'nightly' | 'weekly' | 'monthly' | 'hourly' | 'manual' | 'safety';

/** How many "Back up now" copies are kept, besides the nightly and weekly ones. */
export const MANUAL_KEEP = 3;

export interface RetentionOptions {
  /** The company time zone: copies are grouped by its calendar dates. */
  timeZone: string;
  /** The company week start (0 Sunday, 1 Monday, 6 Saturday), from System Settings. */
  weekStart: 0 | 1 | 6;
  /** How many daily copies are kept (7 unless an administrator chose another number). */
  nightly?: number;
  /** How many weekly copies (4). */
  weekly?: number;
  /** How many "Back up now" copies (3). */
  manual?: number;
  /** Copies are made every hour: how many of the newest are kept on top of the others (0 or absent: none). */
  hourly?: number;
  /** How many monthly copies (0 or absent: none). */
  monthly?: number;
  /** Safety backups (made before a Restore) are kept this long after they were made, outside the counts (7 days). */
  safetyKeepMs?: number;
  /** The moment the rule is applied (for the safety backups' age). */
  now?: Date;
}

/** Safety backups are kept 7 days. */
export const SAFETY_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** The first day ('YYYY-MM-DD') of the company week a date is in. */
function weekOf(day: string, weekStart: number): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return shiftDayKey(day, -((weekday - weekStart + 7) % 7));
}

/**
 * Which copies to keep: one per company date (the newest that day); the newest 7 dates are the
 * nightly copies; then the last copy of each of the 4 newest company weeks before the nightly ones
 * (a week that still holds a nightly copy waits until it no longer does) are the weekly copies.
 * Everything else is removed. Applied every night, at most two copies go a night and the weekly
 * copies stay a week apart.
 *
 * Chosen on Admin → Backups, both only add to what is kept above:
 * - monthly: the last copy of a company month, for the newest months whose last copy is not a daily or weekly one;
 * - hourly: the newest copies, whatever day they are from.
 */
export function planRetention(copies: RetentionCopy[], opts: RetentionOptions): { keep: Map<string, CopyKind>; remove: string[] } {
  const nightly = opts.nightly ?? 7;
  const weekly = opts.weekly ?? 4;
  const newestFirst = [...copies].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
  const keep = new Map<string, CopyKind>();
  const remove: string[] = [];

  // The newest copy of each company date, newest date first.
  const perDay: { id: string; day: string }[] = [];
  const seen = new Set<string>();
  for (const c of newestFirst) {
    const day = zonedDayKey(c.createdAt, opts.timeZone);
    if (seen.has(day)) remove.push(c.id);
    else {
      seen.add(day);
      perDay.push({ id: c.id, day });
    }
  }

  const nightlyWeeks = new Set<string>();
  perDay.forEach((c, i) => {
    if (i < nightly) {
      keep.set(c.id, 'nightly');
      nightlyWeeks.add(weekOf(c.day, opts.weekStart));
    }
  });

  const weeksKept = new Set<string>();
  for (const c of perDay.slice(nightly)) {
    const week = weekOf(c.day, opts.weekStart);
    if (!nightlyWeeks.has(week) && !weeksKept.has(week) && weeksKept.size < weekly) {
      weeksKept.add(week);
      keep.set(c.id, 'weekly');
    } else remove.push(c.id);
  }

  const more = new Map<string, CopyKind>();
  const monthsSeen = new Set<string>();
  for (const c of perDay) {
    const month = c.day.slice(0, 7);
    if (monthsSeen.has(month)) continue; // not the month's last copy
    monthsSeen.add(month);
    if (!keep.has(c.id) && more.size < (opts.monthly ?? 0)) more.set(c.id, 'monthly');
  }
  for (const c of newestFirst.slice(0, opts.hourly ?? 0)) if (!keep.has(c.id) && !more.has(c.id)) more.set(c.id, 'hourly');
  if (!more.size) return { keep, remove };
  return { keep: new Map([...keep, ...more]), remove: remove.filter((id) => !more.has(id)) };
}

/**
 * The whole rule: nightly copies keep 7 nightly + 4 weekly (planRetention); copies made with "Back up
 * now" are kept on top — the 3 newest — so pressing it (say, after a mistake) never pushes out the
 * night's copy. The numbers can be changed on Admin → Backups; safety backups (made before a Restore) are
 * kept 7 days whatever the numbers say. Copies that did not pass their check don't use up the numbers. The newest copy that can be restored is never removed: when newer copies did
 * not pass their check, it is kept beside them.
 */
export function planBackupRetention(copies: (RetentionCopy & { manual: boolean; safety?: boolean })[], opts: RetentionOptions): { keep: Map<string, CopyKind>; remove: string[] } {
  const automatic = copies.filter((c) => !c.manual && !c.safety);
  const plan = planRetention(automatic, opts);
  // A copy that did not pass its check never pushes out a good one: what the rule keeps of the good copies alone is
  // kept as well (the bad ones still go by the rule, as before).
  if (automatic.some((c) => c.bad)) {
    for (const [id, kind] of planRetention(automatic.filter((c) => !c.bad), opts).keep) if (!plan.keep.has(id)) plan.keep.set(id, kind);
    plan.remove = plan.remove.filter((id) => !plan.keep.has(id));
  }
  const manualKeep = opts.manual ?? MANUAL_KEEP;
  const manual = copies.filter((c) => c.manual && !c.safety).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  manual.forEach((c, i) => {
    if (i < manualKeep) plan.keep.set(c.id, 'manual');
    else plan.remove.push(c.id);
  });
  // Safety backups: never counted against the numbers above, and gone a week after they were made.
  const oldest = (opts.now ?? new Date()).getTime() - (opts.safetyKeepMs ?? SAFETY_KEEP_MS);
  for (const c of copies.filter((x) => x.safety)) {
    if (c.createdAt.getTime() >= oldest) plan.keep.set(c.id, 'safety');
    else plan.remove.push(c.id);
  }
  const good = copies.filter((c) => !c.bad && !c.safety);
  const newestGood = good.reduce<(typeof good)[number] | null>((a, c) => (a && a.createdAt.getTime() >= c.createdAt.getTime() ? a : c), null);
  if (newestGood && !good.some((c) => c.createdAt.getTime() === newestGood.createdAt.getTime() && plan.keep.has(c.id))) {
    plan.keep.set(newestGood.id, newestGood.manual ? 'manual' : 'nightly');
    plan.remove = plan.remove.filter((id) => id !== newestGood.id);
  }
  return plan;
}
