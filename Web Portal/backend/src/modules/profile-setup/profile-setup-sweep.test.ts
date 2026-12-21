import { describe, expect, it, vi } from 'vitest';
import type { DeliveryContext, PersonDeliveryPrefs } from '../notify-policy/delivery';
import { DEFAULT_POLICY } from '../notify-policy/policy';
import { createProfileSweep, type ProfileSweepStore, type SweepRow } from './profile-setup-sweep';

const ZONE = 'Asia/Muscat';
const at = (day: string, hhmm = '08:15') => new Date(`${day}T${hhmm}:00+04:00`);
const row = (id: string, o: Partial<SweepRow> = {}): SweepRow => ({
  userId: id, firstName: 'Sara', lastName: 'Contoso', jobTitle: 'Engineer', smsPhone: null, avatarUrl: '/a.png', birthMonth: 1, birthDay: 2, birthdayDeclined: false,
  startedAt: at('2026-12-20'), guideShownAt: at('2026-12-20'), lastReminderAt: null, askedAt: null, ...o,
});

function world(rows: SweepRow[], o: { prefs?: Record<string, PersonDeliveryPrefs>; newcomers?: number } = {}) {
  const claimed = new Set<string>();
  const sent: { userId: string; title: string; body: string }[] = [];
  let clock = at('2026-12-23');
  const store: ProfileSweepStore = {
    adopt: vi.fn(async () => o.newcomers ?? 0),
    rows: async () => rows.map((r) => ({ ...r })),
    closeGuide: vi.fn(async (ids) => { for (const r of rows) if (ids.includes(r.userId)) r.guideShownAt = clock; }),
    claim: async (k) => (claimed.has(k) ? false : (claimed.add(k), true)),
    reminded: async (id, when) => { rows.find((r) => r.userId === id)!.lastReminderAt = when; },
  };
  const deps = {
    store, zone: ZONE, now: () => clock, sleep: async () => undefined, spreadMs: 0,
    person: async (id: string, now: Date) => ({
      prefs: o.prefs?.[id] ?? { muted: [] },
      ctx: { now, policy: DEFAULT_POLICY, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: ZONE, personZone: ZONE } as DeliveryContext,
    }),
    notify: vi.fn(async (n: { userId: string; title: string; body?: string | null }): Promise<unknown> => { sent.push({ userId: n.userId, title: n.title, body: n.body ?? '' }); return { id: 'n' }; }),
  };
  return { deps, store, sent, claimed, rows, set: (d: Date) => (clock = d) };
}

describe('the profile reminder check', () => {
  it('first after 3 days at the start of the working day, then every 7, and stops once complete', async () => {
    const w = world([row('u1')]);
    const sweep = createProfileSweep(w.deps);
    const seen: string[] = [];
    // Three weeks of checks, at 07:45, 08:15 and 12:00.
    for (let d = 20; d <= 20 + 21; d++) {
      const day = new Date(Date.UTC(2026, 11, d)).toISOString().slice(0, 10);
      for (const h of ['07:45', '08:15', '12:00']) {
        w.set(at(day, h));
        const before = w.sent.length;
        await sweep.run();
        if (w.sent.length > before) seen.push(`${day} ${h}`);
      }
    }
    expect(seen).toEqual(['2026-12-23 08:15', '2026-12-30 08:15', '2027-01-06 08:15']);
    expect(w.sent[0]).toEqual({ userId: 'u1', title: 'Complete your profile', body: 'Still missing: your mobile number. It takes about a minute.' });
    w.rows[0]!.smsPhone = '+96891234567';
    w.set(at('2027-01-13'));
    await sweep.run();
    expect(w.sent).toHaveLength(3);
  });

  it('two servers at once send one', async () => {
    const w = world([row('u1')]);
    const [a, b] = [createProfileSweep(w.deps), createProfileSweep(w.deps)];
    await Promise.all([a.run(), b.run()]);
    expect(w.sent).toHaveLength(1);
  });

  it('a weekend waits for the next working day', async () => {
    const w = world([row('u1', { startedAt: at('2026-12-22') })]); // three days later is a Friday
    const sweep = createProfileSweep(w.deps);
    for (const d of ['2026-12-25', '2026-12-26']) { w.set(at(d)); await sweep.run(); }
    expect(w.sent).toHaveLength(0);
    w.set(at('2026-12-27'));
    await sweep.run();
    expect(w.sent).toHaveLength(1);
  });

  it('a person who turned Profile reminders off is left alone, and nothing is counted as sent', async () => {
    const w = world([row('u1')], { prefs: { u1: { muted: [], channels: { profileReminders: { bell: false } } } } });
    await createProfileSweep(w.deps).run();
    expect(w.sent).toHaveLength(0);
    expect(w.claimed.size).toBe(0);
    expect(w.rows[0]!.lastReminderAt).toBeNull();
  });

  it('starts new people’s three days, and closes the window for a new person whose profile is already complete', async () => {
    const w = world([row('done', { smsPhone: '+96891234567', guideShownAt: null, startedAt: at('2026-12-23') }), row('new', { guideShownAt: null, startedAt: at('2026-12-23') })], { newcomers: 1 });
    await createProfileSweep(w.deps).run();
    expect(w.store.adopt).toHaveBeenCalledTimes(1);
    expect(w.store.closeGuide).toHaveBeenCalledWith(['done'], expect.any(Date));
    expect(w.sent).toHaveLength(0);
  });

  it('one person’s failure doesn’t stop the others', async () => {
    const w = world([row('bad'), row('ok')]);
    w.deps.notify.mockRejectedValueOnce(new Error('no'));
    const logger = { error: vi.fn() };
    await createProfileSweep({ ...w.deps, logger }).run();
    expect(w.sent.map((s) => s.userId)).toEqual(['ok']);
    expect(logger.error).toHaveBeenCalledTimes(1);
    // The failed one was not recorded as reminded: it goes on the next working day.
    w.set(at('2026-12-24'));
    await createProfileSweep(w.deps).run();
    expect(w.sent.map((s) => s.userId)).toEqual(['ok', 'bad']);
  });
});
