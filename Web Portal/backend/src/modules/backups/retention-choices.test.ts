import { describe, it, expect } from 'vitest';
import { shiftDayKey, zonedDayKey } from '../../lib/due-date';
import { planBackupRetention, type CopyKind, type RetentionCopy } from './retention';

/**
 * Hourly and monthly copies (25 Dec 2026). First the promise: with nothing new chosen, the rule removes and keeps
 * exactly what it did before. `before` is the rule as it was in v1.53.0, kept here word for word to compare with.
 */
type Copy = RetentionCopy & { manual: boolean; safety?: boolean; bad?: boolean };
interface Opts { timeZone: string; weekStart: 0 | 1 | 6; nightly?: number; weekly?: number; manual?: number; now?: Date }

const weekOf = (day: string, weekStart: number) => shiftDayKey(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() - weekStart + 7) % 7));
function before(copies: Copy[], opts: Opts): { keep: [string, string][]; remove: string[] } {
  const nightly = opts.nightly ?? 7;
  const weekly = opts.weekly ?? 4;
  const newestFirst = copies.filter((c) => !c.manual && !c.safety).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
  const keep = new Map<string, string>();
  const remove: string[] = [];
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
  copies.filter((c) => c.manual && !c.safety).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).forEach((c, i) => (i < (opts.manual ?? 3) ? void keep.set(c.id, 'manual') : void remove.push(c.id)));
  const oldest = (opts.now ?? new Date()).getTime() - 7 * 24 * 60 * 60 * 1000;
  for (const c of copies.filter((x) => x.safety)) {
    if (c.createdAt.getTime() >= oldest) keep.set(c.id, 'safety');
    else remove.push(c.id);
  }
  return { keep: [...keep], remove };
}

/** A repeatable stream of "random" numbers (mulberry32). */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! };
}
const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-25T10:20:00Z');
const ZONES = ['Asia/Muscat', 'Asia/Kolkata', 'America/New_York', 'Pacific/Auckland', 'UTC'] as const;
function history(r: ReturnType<typeof random>): Copy[] {
  const days = r.pick([1, 5, 30, 90, 400]);
  return Array.from({ length: r.int(0, 90) }, (_, i) => {
    const kind = r.next();
    // Whole minutes now and then, so two copies can have the very same time.
    const at = NOW.getTime() - Math.floor(r.next() * days * 24) * HOUR - (r.next() < 0.5 ? 0 : r.int(0, 3_599_999));
    return { id: `c${String(i).padStart(3, '0')}`, createdAt: new Date(at), manual: kind > 0.7, ...(kind > 0.92 ? { safety: true } : {}) };
  });
}
const flat = (plan: ReturnType<typeof planBackupRetention>) => ({ keep: [...plan.keep], remove: plan.remove });

describe('the rule with nothing new chosen', () => {
  it('is exactly the rule before hourly and monthly copies: same copies, same labels, same order, over 3,000 random histories', () => {
    const r = random(20261225);
    for (let n = 0; n < 3000; n += 1) {
      const copies = history(r);
      const place = { timeZone: r.pick(ZONES), weekStart: r.pick([0, 1, 6] as const), now: NOW };
      // The starting numbers (left out, or written out), and other old choices.
      const numbers = r.pick([{}, { nightly: 7, weekly: 4, manual: 3 }, { nightly: r.int(1, 60), weekly: r.int(0, 52), manual: r.int(1, 20) }]);
      const was = before(copies, { ...place, ...numbers });
      expect(flat(planBackupRetention(copies, { ...place, ...numbers })), `history ${n}`).toEqual(was);
      expect(flat(planBackupRetention(copies, { ...place, ...numbers, hourly: 0, monthly: 0 })), `history ${n}, zeros`).toEqual(was);
    }
  });

  it('whatever is chosen: nothing the old rule kept is removed, every copy is either kept or removed, and the newest good copy stays', () => {
    const r = random(7);
    for (let n = 0; n < 1500; n += 1) {
      const copies = history(r).map((c) => (r.next() < 0.3 ? { ...c, bad: true } : c));
      const opts = { timeZone: r.pick(ZONES), weekStart: r.pick([0, 1, 6] as const), now: NOW, nightly: r.int(1, 8), weekly: r.int(0, 4), manual: r.int(1, 3), hourly: r.int(0, 48), monthly: r.int(0, 24) };
      const plan = planBackupRetention(copies, opts);
      const was = before(copies, opts);
      for (const [id, kind] of was.keep) expect(plan.keep.get(id), `history ${n}`).toBe(kind);
      expect([...plan.keep.keys(), ...plan.remove].sort()).toEqual(copies.map((c) => c.id).sort());
      const good = copies.filter((c) => !c.bad && !c.safety);
      const newest = Math.max(...good.map((c) => c.createdAt.getTime()));
      if (good.length) expect(good.some((c) => c.createdAt.getTime() === newest && plan.keep.has(c.id)), `history ${n}: newest good copy`).toBe(true);
    }
  });
});

const TZ = 'Asia/Muscat';
const at = (day: string, hhmm = '02:00') => new Date(`${day}T${hhmm}:00+04:00`);
const auto = (day: string, hhmm = '02:00', bad = false): Copy => ({ id: `${day}@${hhmm}`, createdAt: at(day, hhmm), manual: false, ...(bad ? { bad } : {}) });
const ids = (plan: ReturnType<typeof planBackupRetention>, kind: CopyKind) => [...plan.keep].filter(([, k]) => k === kind).map(([id]) => id).sort().reverse();
const hours = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);

describe('hourly copies', () => {
  it('the newest ones are kept on top of the daily and weekly ones', () => {
    const copies = ['2026-10-28', '2026-10-29', '2026-10-30'].flatMap((d) => hours.map((h) => auto(d, h)));
    const plan = planBackupRetention(copies, { timeZone: TZ, weekStart: 0, hourly: 5, nightly: 7, weekly: 4 });
    expect(ids(plan, 'nightly')).toEqual(['2026-10-30@23:00', '2026-10-29@23:00', '2026-10-28@23:00']);
    // The newest 5 are 19:00–23:00; the 23:00 one is the day’s copy as well.
    expect(ids(plan, 'hourly')).toEqual(['2026-10-30@22:00', '2026-10-30@21:00', '2026-10-30@20:00', '2026-10-30@19:00']);
    expect(plan.keep.size).toBe(7);
  });

  it('copies made by hand and safety backups do not use up hourly places', () => {
    const copies: Copy[] = [...hours.slice(0, 6).map((h) => auto('2026-10-30', h)), { id: 'm1', createdAt: at('2026-10-30', '09:00'), manual: true }, { id: 's1', createdAt: at('2026-10-30', '10:00'), manual: false, safety: true }];
    const plan = planBackupRetention(copies, { timeZone: TZ, weekStart: 0, hourly: 3, now: at('2026-10-30', '12:00') });
    expect(ids(plan, 'hourly')).toEqual(['2026-10-30@04:00', '2026-10-30@03:00']);
    expect(plan.keep.get('2026-10-30@05:00')).toBe('nightly');
    expect([plan.keep.get('m1'), plan.keep.get('s1')]).toEqual(['manual', 'safety']);
  });

  it('run every hour for 60 days: never more than the numbers add up to, and the days, weeks and months end up as with one copy a day', () => {
    let store: Copy[] = [];
    let daily: Copy[] = [];
    const rule = { timeZone: TZ, weekStart: 0 as const, nightly: 7, weekly: 4, monthly: 2, now: at('2026-12-01') };
    for (let day = '2026-09-15'; day <= '2026-11-13'; day = shiftDayKey(day, 1)) {
      for (const h of hours) {
        store.push(auto(day, h));
        const plan = planBackupRetention(store, { ...rule, hourly: 24 });
        store = store.filter((c) => plan.keep.has(c.id));
        expect(store.length).toBeLessThanOrEqual(24 + 7 + 4 + 2);
      }
      daily.push(auto(day, '23:00'));
      const plan = planBackupRetention(daily, rule);
      daily = daily.filter((c) => plan.keep.has(c.id));
    }
    const end = planBackupRetention(store, { ...rule, hourly: 24 });
    const alone = planBackupRetention(daily, rule);
    for (const kind of ['nightly', 'weekly', 'monthly'] as const) expect(ids(end, kind), kind).toEqual(ids(alone, kind));
    expect(ids(end, 'hourly')).toHaveLength(23);
  });
});

describe('monthly copies', () => {
  it('kept day after day: the last copy of each month stays, as many months as chosen', () => {
    let store: Copy[] = [];
    for (let day = '2025-10-01'; day <= '2026-12-20'; day = shiftDayKey(day, 1)) {
      store.push(auto(day));
      const plan = planBackupRetention(store, { timeZone: TZ, weekStart: 0, monthly: 6 });
      store = store.filter((c) => plan.keep.has(c.id));
    }
    const plan = planBackupRetention(store, { timeZone: TZ, weekStart: 0, monthly: 6 });
    expect(ids(plan, 'nightly')).toHaveLength(7);
    expect(ids(plan, 'weekly')).toHaveLength(4);
    // The real last day of each month, also when that day is in the middle of a week.
    expect(ids(plan, 'monthly').map((x) => x.slice(0, 10))).toEqual(['2026-11-30', '2026-10-31', '2026-09-30', '2026-08-31', '2026-07-31', '2026-06-30']);
  });

  it('months follow the company calendar, not UTC', () => {
    // 01:00 on 1 November in Muscat is still October in UTC.
    const copies = [auto('2026-12-20'), auto('2026-11-01', '01:00'), auto('2026-10-31', '02:00')];
    const plan = planBackupRetention(copies, { timeZone: TZ, weekStart: 0, nightly: 1, weekly: 0, monthly: 2 });
    expect(ids(plan, 'monthly')).toEqual(['2026-11-01@01:00', '2026-10-31@02:00']);
  });

  it('one copy a month and no monthly number: the newest copies are still kept', () => {
    const copies = Array.from({ length: 12 }, (_, i) => auto(`2026-${String(i + 1).padStart(2, '0')}-28`));
    const plan = planBackupRetention(copies, { timeZone: TZ, weekStart: 0, nightly: 1, weekly: 0, monthly: 0 });
    expect([...plan.keep.keys()]).toEqual(['2026-12-28@02:00']);
    expect(planBackupRetention(copies, { timeZone: TZ, weekStart: 0, monthly: 0 }).keep.size).toBe(11);
  });
});

describe('the newest good copy is never removed', () => {
  it('a newer copy that did not pass its check does not push out the last good one', () => {
    const copies = [auto('2026-12-28', '02:00', true), auto('2026-11-28'), auto('2026-10-28')];
    const plan = planBackupRetention(copies, { timeZone: TZ, weekStart: 0, nightly: 1, weekly: 0 });
    expect([...plan.keep]).toEqual([['2026-12-28@02:00', 'nightly'], ['2026-11-28@02:00', 'nightly']]);
    expect(plan.remove).toEqual(['2026-10-28@02:00']);
  });
});

describe('a copy that did not pass its check never pushes out a good one', () => {
  const place = { timeZone: TZ, weekStart: 0 as const, now: at('2027-01-20', '10:00') };
  const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => shiftDayKey(from, i));

  it('the month: 31 October is damaged, so 30 October is kept as well', () => {
    const copies = days('2026-10-01', 112).map((d) => auto(d, '02:00', d === '2026-10-31'));
    const plan = planBackupRetention(copies, { ...place, monthly: 6 });
    expect(plan.keep.get('2026-10-30@02:00')).toBe('monthly');
    expect(plan.keep.get('2026-10-31@02:00')).toBe('monthly');
    expect(plan.remove).not.toContain('2026-10-30@02:00');
  });

  it('the day: the last copy of a day is damaged, so the good one before it is kept once the hourly copies have moved on', () => {
    const copies = [auto('2027-01-18', '21:00'), auto('2027-01-18', '22:00'), auto('2027-01-18', '23:00', true), auto('2027-01-20', '08:00'), auto('2027-01-20', '09:00')];
    const plan = planBackupRetention(copies, { ...place, hourly: 2 });
    expect(plan.keep.get('2027-01-18@22:00')).toBe('nightly');
    expect(plan.remove).toEqual(['2027-01-18@21:00']);
  });
});
