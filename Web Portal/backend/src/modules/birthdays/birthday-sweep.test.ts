import { describe, expect, it } from 'vitest';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { NotifyOptions } from '../notifications/notification-service';
import { createBirthdaySweep, type SweepPerson } from './birthday-sweep';
import { createMemoryBirthdayStore, person } from './memory-birthday-store';

const ZONE = 'Asia/Muscat';
/** 20 Dec 2026 at hh:mm in Muscat (UTC+4). */
const at = (hhmm: string, day = '2026-12-20') => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h! - 4, m!));
};
const BDAY = { month: 12, day: 20 };

function world(people: SweepPerson[], teams: string[][] = [], spreadMs = 0) {
  const mem = createMemoryBirthdayStore({ people, teams, companyNames: { amal: 'Contoso' } });
  const sent: { n: CreateNotificationData; o: NotifyOptions }[] = [];
  const sleeps: number[] = [];
  let now = at('08:00');
  const sweep = createBirthdaySweep({
    store: mem.store,
    notify: async (n, o) => void sent.push({ n, o }),
    zone: ZONE,
    now: () => now,
    sleep: async (ms) => void sleeps.push(ms),
    spreadMs,
  });
  return { mem, sent, sleeps, sweep, setNow: (d: Date) => (now = d) };
}
const to = (sent: { n: CreateNotificationData }[], userId: string) => sent.filter((s) => s.n.userId === userId).map((s) => s.n);

describe('the daily birthday check', () => {
  it('does nothing before 08:00 company time, then greets once and tells the company once', async () => {
    const w = world([person('amal', BDAY), person('omar'), person('hana', { companyIds: ['fabrikam'] })]);
    w.setNow(at('07:59'));
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 0 });
    expect(w.sent).toEqual([]);
    w.setNow(at('08:00'));
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 1 });
    const greeting = to(w.sent, 'amal');
    expect(greeting).toHaveLength(1);
    expect(greeting[0]).toMatchObject({ type: 'BIRTHDAY_GREETING', entityType: 'birthday', entityId: 'amal' });
    expect(greeting[0]!.title).toContain('Amal');
    expect(greeting[0]!.body).toContain('Contoso');
    expect(to(w.sent, 'omar')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS', entityType: 'birthdays', entityId: '2026-12-20', body: 'Amal Test' })]);
    expect(to(w.sent, 'hana')).toEqual([]); // another company, no close circle
    // Every push and email of the day stops at the company's midnight.
    for (const s of w.sent) expect(s.o.expiresAt?.toISOString()).toBe('2026-12-20T20:00:00.000Z');
    // The hourly catch-up and a restart: nothing again.
    w.setNow(at('09:00'));
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 0 });
    expect(w.sent).toHaveLength(2);
    expect(w.mem.greetings.get('amal:2026')).toEqual({ day: '2026-12-20', told: 1 });
  });

  it('one notice per person a day, listing every birthday — close circle first and marked', async () => {
    const people = [
      person('boss'),
      person('amal', { ...BDAY, reportsToId: 'boss', departmentId: 'eng' }),
      person('zaid', { ...BDAY, lastName: 'Adams' }),
      person('omar', { ...BDAY, departmentId: 'eng' }),
      person('mate'),
    ];
    const w = world(people, [['amal', 'mate']]);
    await w.sweep.run();
    const boss = to(w.sent, 'boss');
    expect(boss).toHaveLength(1);
    expect(boss[0]).toMatchObject({ type: 'BIRTHDAYS_TEAM', body: 'Amal Test (reports to you) · Omar Test · Zaid Adams' });
    expect(boss[0]!.title).toContain('3');
    expect(to(w.sent, 'mate')[0]).toMatchObject({ type: 'BIRTHDAYS_TEAM', body: 'Amal Test (your team) · Omar Test · Zaid Adams' });
    // Amal is told about the others, and not about herself.
    expect(to(w.sent, 'amal').find((n) => n.type !== 'BIRTHDAY_GREETING')).toMatchObject({ type: 'BIRTHDAYS_TEAM', body: 'Omar Test (your department) · Zaid Adams' });
  });

  it('the close circle is told across companies, by name only; a shared department pulls in nobody else; admins of other companies hear nothing', async () => {
    const people = [
      person('amal', { ...BDAY, companyIds: ['contoso'], departmentId: 'shared-eng', reportsToId: 'mgr' }),
      person('mgr', { companyIds: ['fabrikam'] }),
      person('deptmate', { companyIds: ['fabrikam'], departmentId: 'shared-eng' }),
      person('teammate', { companyIds: ['northwind'] }),
      person('fabrikamOther', { companyIds: ['fabrikam'] }),
      person('adminElsewhere', { companyIds: [] }),
    ];
    const w = world(people, [['amal', 'teammate']]);
    await w.sweep.run();
    expect(to(w.sent, 'mgr')[0]).toMatchObject({ body: 'Amal Test (reports to you)' });
    expect(to(w.sent, 'deptmate')[0]).toMatchObject({ body: 'Amal Test (your department)' });
    expect(to(w.sent, 'teammate')[0]).toMatchObject({ body: 'Amal Test (your team)' });
    expect(to(w.sent, 'fabrikamOther')).toEqual([]);
    expect(to(w.sent, 'adminElsewhere')).toEqual([]);
  });

  it('privacy off: greeted, but in nobody’s list', async () => {
    const w = world([person('amal', { ...BDAY, shared: false }), person('omar')]);
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 0 });
    expect(to(w.sent, 'omar')).toEqual([]);
  });

  it('a birthday entered late is told at the next check — by itself, to everyone, without repeating the earlier ones', async () => {
    const people = [person('amal', BDAY), person('omar'), person('sara')];
    const w = world(people);
    await w.sweep.run();
    expect(to(w.sent, 'omar')).toHaveLength(1);
    people[2]!.month = 12;
    people[2]!.day = 20;
    w.setNow(at('14:00'));
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 2 });
    const omar = to(w.sent, 'omar');
    expect(omar).toHaveLength(2);
    expect(omar[1]!.body).toBe('Sara Test');
    expect(to(w.sent, 'amal').filter((n) => n.type !== 'BIRTHDAY_GREETING').map((n) => n.body)).toEqual(['Sara Test']);
  });

  it('a birthday changed to today after this year’s greeting is not celebrated again', async () => {
    const w = world([person('amal', BDAY), person('omar')]);
    w.mem.greetings.set('amal:2026', { day: '2026-03-15', told: 12 });
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 0 });
    expect(w.sent).toEqual([]);
  });

  it('29 February is celebrated on 28 February in a year without one (and not twice in a leap year)', async () => {
    const w = world([person('leap', { month: 2, day: 29 }), person('omar')]);
    w.setNow(at('08:30', '2027-02-28'));
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 1 });
    w.setNow(at('08:30', '2028-02-28'));
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 0 });
    w.setNow(at('08:30', '2028-02-29'));
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 1 });
  });

  it('a whole day down is skipped: the next day says nothing about yesterday', async () => {
    const w = world([person('amal', BDAY), person('omar')]);
    w.setNow(at('08:00', '2026-12-21'));
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 0 });
  });

  it('about 1,000 staff: one notice each, in batches of 50 with pauses spread over at most 3 minutes', async () => {
    const people = Array.from({ length: 1000 }, (_, i) => person(`p${String(i).padStart(4, '0')}`));
    people[0] = person('p0000', BDAY);
    people[1] = person('p0001', BDAY);
    const w = world(people, [], 180_000);
    const r = await w.sweep.run();
    expect(r).toEqual({ greeted: 2, told: 1000 }); // 998 others told about both; p0000 and p0001 about each other
    expect(w.sent.filter((s) => s.n.type !== 'BIRTHDAY_GREETING')).toHaveLength(1000);
    expect(new Set(w.sent.map((s) => `${s.n.userId}:${s.n.type}`)).size).toBe(w.sent.length);
    expect(w.sleeps).toHaveLength(19);
    expect(w.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(180_000);
    expect(w.sent.filter((s) => s.n.type === 'BIRTHDAYS_TEAM')).toEqual([]); // nobody's close circle: bell only
  });

  it('a notice that fails is not tried twice, and the rest still go', async () => {
    const mem = createMemoryBirthdayStore({ people: [person('amal', BDAY), person('omar'), person('sara')] });
    const sent: string[] = [];
    const sweep = createBirthdaySweep({
      store: mem.store,
      notify: async (n) => {
        if (n.userId === 'omar') throw new Error('push down');
        sent.push(n.userId);
      },
      zone: ZONE,
      now: () => at('08:00'),
      sleep: async () => undefined,
      spreadMs: 0,
    });
    await sweep.run();
    await sweep.run();
    expect(sent.sort()).toEqual(['amal', 'sara']);
  });
});

describe('the company switch “Phone alert to the close circle” (owner, 20 Dec 2026)', () => {
  it('off: the close circle in that company gets the list as bell only (BIRTHDAYS), still marked; others unchanged', async () => {
    const people = [
      person('amal', { ...BDAY, reportsToId: 'boss' }),
      person('boss'),
      person('nora', { companyIds: ['fabrikam'] }),
      person('omar'),
    ];
    const w = world(people, [['amal', 'nora']]);
    w.mem.circlePushOff.add('contoso');
    await w.sweep.run();
    expect(to(w.sent, 'boss')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS', body: expect.stringContaining('(reports to you)') })]);
    expect(to(w.sent, 'omar')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS' })]);
    // Nora's company (Fabrikam) keeps the switch on: her phone still rings.
    expect(to(w.sent, 'nora')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS_TEAM' })]);
  });
});
