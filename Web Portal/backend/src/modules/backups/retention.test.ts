import { describe, it, expect } from 'vitest';
import { planRetention, planBackupRetention, MANUAL_KEEP, SAFETY_KEEP_MS, type RetentionCopy } from './retention';

const TZ = 'Asia/Muscat';
/** A copy made at hh:mm company time (Muscat is UTC+4) on a company date. */
const at = (day: string, hhmm = '02:00'): Date => new Date(`${day}T${hhmm}:00+04:00`);
const copy = (day: string, hhmm = '02:00'): RetentionCopy => ({ id: `${day}@${hhmm}`, createdAt: at(day, hhmm) });

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

const kept = (plan: ReturnType<typeof planRetention>, kind: 'nightly' | 'weekly') =>
  [...plan.keep.entries()].filter(([, k]) => k === kind).map(([id]) => id.slice(0, 10)).sort().reverse();

describe('retention: 7 nightly + 4 weekly copies (company calendar)', () => {
  // Every night from 1 September to Friday 30 October 2026, at 02:00 Muscat time (22:00 UTC the day before).
  const sixtyNights = days('2026-09-01', '2026-10-30').map((d) => copy(d));

  it('keeps the newest 7 nights and the last copy of each of the 4 weeks before them (weeks start on Sunday)', () => {
    const plan = planRetention(sixtyNights, { timeZone: TZ, weekStart: 0 });
    expect(kept(plan, 'nightly')).toEqual(['2026-10-30', '2026-10-29', '2026-10-28', '2026-10-27', '2026-10-26', '2026-10-25', '2026-10-24']);
    // The week of 18–24 October still holds a nightly copy (the 24th), so the 4 weeks are the ones before it.
    expect(kept(plan, 'weekly')).toEqual(['2026-10-17', '2026-10-10', '2026-10-03', '2026-09-26']);
    expect(plan.keep.size).toBe(11);
    expect(plan.remove).toHaveLength(60 - 11);
    expect(new Set([...plan.remove, ...plan.keep.keys()]).size).toBe(60);
  });

  it('follows the company week start: Monday and Saturday', () => {
    expect(kept(planRetention(sixtyNights, { timeZone: TZ, weekStart: 1 }), 'weekly')).toEqual(['2026-10-18', '2026-10-11', '2026-10-04', '2026-09-27']);
    expect(kept(planRetention(sixtyNights, { timeZone: TZ, weekStart: 6 }), 'weekly')).toEqual(['2026-10-23', '2026-10-16', '2026-10-09', '2026-10-02']);
  });

  it('uses the company date, not the UTC date (02:00 Muscat is still the day before in UTC)', () => {
    const plan = planRetention([copy('2026-10-30', '02:00'), copy('2026-10-29', '23:30')], { timeZone: TZ, weekStart: 0 });
    expect([...plan.keep.keys()].sort()).toEqual(['2026-10-29@23:30', '2026-10-30@02:00']);
  });

  it('two copies on one day ("Back up now" and the nightly one): the newer is kept', () => {
    const plan = planRetention([copy('2026-10-30', '02:00'), copy('2026-10-30', '14:10'), copy('2026-10-29')], { timeZone: TZ, weekStart: 0 });
    expect([...plan.keep.keys()].sort()).toEqual(['2026-10-29@02:00', '2026-10-30@14:10']);
    expect(plan.remove).toEqual(['2026-10-30@02:00']);
  });

  it('fewer than 7 copies: all of them are kept as nightly copies', () => {
    const plan = planRetention(days('2026-10-27', '2026-10-30').map((d) => copy(d)), { timeZone: TZ, weekStart: 0 });
    expect(plan.keep.size).toBe(4);
    expect([...plan.keep.values()].every((k) => k === 'nightly')).toBe(true);
    expect(plan.remove).toEqual([]);
    expect(planRetention([], { timeZone: TZ, weekStart: 0 })).toEqual({ keep: new Map(), remove: [] });
  });

  it('gaps (the server was off for weeks): the newest 7 copies, then one from each older week that has copies', () => {
    const list = [...days('2026-10-20', '2026-10-30'), '2026-09-02', '2026-08-15', '2026-08-14', '2026-07-01', '2026-06-01'].map((d) => copy(d));
    const plan = planRetention(list, { timeZone: TZ, weekStart: 0 });
    expect(kept(plan, 'nightly')).toEqual(days('2026-10-24', '2026-10-30').reverse());
    // 20–23 October are in the week of 18–24, which holds the nightly 24th; then the 4 newest older weeks.
    expect(kept(plan, 'weekly')).toEqual(['2026-09-02', '2026-08-15', '2026-07-01', '2026-06-01']);
  });

  it('applied every night for 60 nights (the fake clock): never more than 11 copies, at most 2 deleted a night, the same 11 at the end', () => {
    let store: RetentionCopy[] = [];
    for (const d of days('2026-09-01', '2026-10-30')) {
      store.push(copy(d));
      const plan = planRetention(store, { timeZone: TZ, weekStart: 0 });
      expect(plan.remove.length).toBeLessThanOrEqual(2);
      store = store.filter((c) => plan.keep.has(c.id));
      expect(store.length).toBeLessThanOrEqual(11);
    }
    expect(store.map((c) => c.id.slice(0, 10)).sort()).toEqual(
      ['2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17', ...days('2026-10-24', '2026-10-30')].sort(),
    );
    // The next night: the 24th becomes its week's copy, the oldest (26 September) goes.
    store.push(copy('2026-10-31'));
    const next = planRetention(store, { timeZone: TZ, weekStart: 0 });
    expect(next.remove.map((id) => id.slice(0, 10))).toEqual(['2026-09-26']);
    expect(kept(next, 'weekly')).toEqual(['2026-10-24', '2026-10-17', '2026-10-10', '2026-10-03']);
  });

  it('"Back up now" copies never push out a nightly copy: the nightly ones keep 7 + 4, and the 3 newest "Back up now" ones are kept too', () => {
    expect(MANUAL_KEEP).toBe(3);
    const nightly = days('2026-09-01', '2026-10-30').map((d) => ({ ...copy(d), manual: false }));
    // Pressed after a mistake on 30 October: that morning's nightly copy must stay.
    const manual = ['2026-10-30@11:00', '2026-10-30@11:30', '2026-10-29@15:00', '2026-10-01@09:00'].map((id) => ({ id, createdAt: at(id.slice(0, 10), id.slice(11)), manual: true }));
    const plan = planBackupRetention([...nightly, ...manual], { timeZone: TZ, weekStart: 0 });
    expect(plan.keep.get('2026-10-30@02:00')).toBe('nightly');
    expect([...plan.keep.entries()].filter(([, k]) => k === 'manual').map(([id]) => id).sort()).toEqual(['2026-10-29@15:00', '2026-10-30@11:00', '2026-10-30@11:30']);
    expect(plan.remove).toContain('2026-10-01@09:00');
    expect(plan.keep.size).toBe(14);
  });
});

// Backup and recovery (23 Dec 2026): the numbers are chosen on Admin → Backups; safety backups stand outside them.
describe('retention with the numbers an administrator chose', () => {
  const nights = days('2026-09-01', '2026-10-30').map((d) => ({ ...copy(d), manual: false }));
  const manualCopies = ['10:00', '11:00', '12:00', '13:00', '14:00'].map((h) => ({ ...copy('2026-10-30', h), manual: true }));
  const count = (plan: ReturnType<typeof planBackupRetention>, kind: string) => [...plan.keep.values()].filter((k) => k === kind).length;

  it('keeps as many daily, weekly and manual copies as chosen', () => {
    const plan = planBackupRetention([...nights, ...manualCopies], { timeZone: TZ, weekStart: 0, nightly: 10, weekly: 2, manual: 1 });
    expect(count(plan, 'nightly')).toBe(10);
    expect(count(plan, 'weekly')).toBe(2);
    expect(count(plan, 'manual')).toBe(1);
    expect(plan.keep.get('2026-10-30@14:00')).toBe('manual');
    expect(plan.remove).toHaveLength(65 - 13);
  });

  it('no weekly copies when 0 are chosen; one daily copy when 1 is', () => {
    const plan = planBackupRetention(nights, { timeZone: TZ, weekStart: 0, nightly: 1, weekly: 0 });
    expect([...plan.keep.keys()]).toEqual(['2026-10-30@02:00']);
    expect(plan.remove).toHaveLength(59);
  });

  it('the most allowed: 60 daily and 52 weekly keep everything of 60 nights', () => {
    const plan = planBackupRetention(nights, { timeZone: TZ, weekStart: 0, nightly: 60, weekly: 52, manual: 20 });
    expect(plan.keep.size).toBe(60);
    expect(plan.remove).toEqual([]);
  });

  it('several copies a day (every 6 hours): the newest of each day is that day’s copy', () => {
    const today = ['02:00', '08:00', '14:00'].map((h) => ({ ...copy('2026-10-30', h), manual: false }));
    const plan = planBackupRetention([...today, { ...copy('2026-10-29'), manual: false }], { timeZone: TZ, weekStart: 0, nightly: 7, weekly: 4 });
    expect([...plan.keep.keys()].sort()).toEqual(['2026-10-29@02:00', '2026-10-30@14:00']);
    expect(plan.remove.sort()).toEqual(['2026-10-30@02:00', '2026-10-30@08:00']);
  });

  it('with no numbers given it is the rule as before: 7 + 4 + 3', () => {
    const plan = planBackupRetention([...nights, ...manualCopies], { timeZone: TZ, weekStart: 0 });
    expect([count(plan, 'nightly'), count(plan, 'weekly'), count(plan, 'manual')]).toEqual([7, 4, 3]);
  });

  it('safety backups are kept 7 days, outside the counts, and never push another copy out', () => {
    const now = at('2026-10-30', '15:00');
    const safety = [
      { ...copy('2026-10-30', '09:00'), manual: true, safety: true },
      { ...copy('2026-10-24', '09:00'), manual: true, safety: true },
      { id: 'week-old', createdAt: new Date(now.getTime() - SAFETY_KEEP_MS - 1000), manual: true, safety: true },
      { id: 'just-inside', createdAt: new Date(now.getTime() - SAFETY_KEEP_MS + 1000), manual: true, safety: true },
    ];
    const plan = planBackupRetention([...nights, ...manualCopies, ...safety], { timeZone: TZ, weekStart: 0, manual: 2, now });
    expect([count(plan, 'nightly'), count(plan, 'weekly'), count(plan, 'manual'), count(plan, 'safety')]).toEqual([7, 4, 2, 3]);
    expect(plan.keep.get('just-inside')).toBe('safety');
    expect(plan.remove).toContain('week-old');
    expect(plan.keep.get('2026-10-30@02:00')).toBe('nightly'); // a safety copy on the same day does not replace the night's
  });
});
