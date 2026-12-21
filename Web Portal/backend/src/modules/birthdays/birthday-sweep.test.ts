import { describe, expect, it } from 'vitest';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { NoticeOutcome, NotifyOptions } from '../notifications/notification-service';
import { circleOnly, createBirthdaySweep, toldAbout, type SweepPerson } from './birthday-sweep';
import { createMemoryBirthdayStore, person } from './memory-birthday-store';

const ZONE = 'Asia/Muscat';
/** 20 Dec 2026 at hh:mm in Muscat (UTC+4). */
const at = (hhmm: string, day = '2026-12-20') => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h! - 4, m!));
};
const BDAY = { month: 12, day: 20 };

/** `whole`: these companies tell everyone (the close-circle setting off); the rest keep the default (on). */
function world(people: SweepPerson[], teams: string[][] = [], spreadMs = 0, whole: string[] = ['contoso', 'fabrikam', 'northwind'], outcome?: (n: CreateNotificationData, o: NotifyOptions) => NoticeOutcome | null) {
  const mem = createMemoryBirthdayStore({ people, teams, companyNames: { amal: 'Contoso' } });
  for (const c of whole) mem.set(c, { circle: false });
  const sent: { n: CreateNotificationData; o: NotifyOptions }[] = [];
  const sleeps: number[] = [];
  let now = at('08:00');
  const sweep = createBirthdaySweep({
    store: mem.store,
    notify: async (n, o) => {
      sent.push({ n, o });
      const r = outcome?.(n, o);
      if (r) o.track?.(Promise.resolve(r));
    },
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
    expect(boss[0]).toMatchObject({ type: 'BIRTHDAYS', body: 'Amal Test (reports to you) · Omar Test · Zaid Adams' });
    expect(boss[0]!.title).toContain('3');
    expect(to(w.sent, 'mate')[0]).toMatchObject({ type: 'BIRTHDAYS', body: 'Amal Test (your team) · Omar Test · Zaid Adams' });
    // Amal is told about the others, and not about herself.
    expect(to(w.sent, 'amal').find((n) => n.type !== 'BIRTHDAY_GREETING')).toMatchObject({ type: 'BIRTHDAYS', body: 'Omar Test (your department) · Zaid Adams' });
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
    mem.set('contoso', { circle: false });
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

describe('who is told (owner, 21 Dec 2026): the close circle only, or the whole company', () => {
  const people = () => [
    person('amal', { ...BDAY, reportsToId: 'boss', departmentId: 'eng' }),
    person('boss'),
    person('mate', { departmentId: 'eng' }),
    person('omar'),
    person('nora', { companyIds: ['fabrikam'] }),
  ];

  it('close circle only (the default): manager, department and team, by bell and phone — nobody else in the company', async () => {
    const w = world(people(), [['amal', 'nora']], 0, []);
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 3 });
    for (const id of ['boss', 'mate', 'nora']) expect(to(w.sent, id)).toEqual([expect.objectContaining({ type: 'BIRTHDAYS_TEAM' })]);
    expect(to(w.sent, 'omar')).toEqual([]);
  });

  it('the whole company: everyone once, by bell only; a close colleague elsewhere keeps their own company’s phone', async () => {
    const w = world(people(), [['amal', 'nora']], 0, ['contoso']);
    await w.sweep.run();
    expect(to(w.sent, 'boss')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS', body: 'Amal Test (reports to you)' })]);
    expect(to(w.sent, 'omar')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS', body: 'Amal Test' })]);
    // Nora shares no company with Amal: hers (Fabrikam) has the close-circle setting on.
    expect(to(w.sent, 'nora')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS_TEAM' })]);
    // Told as BIRTHDAYS, nobody's phone rings by itself (the person's own settings may still ask for it).
    expect(w.sent.filter((x) => x.n.userId === 'omar')[0]!.o.noPush).toBeUndefined();
  });

  it('the birthday person’s department chooses instead of the company, both ways', async () => {
    const on = world(people(), [], 0, []);
    on.mem.departments.set('eng', false); // Engineering tells the whole company
    await on.sweep.run();
    expect(to(on.sent, 'omar')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS' })]);
    expect(to(on.sent, 'boss')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS' })]);
    const off = world(people(), [], 0, ['contoso']);
    off.mem.departments.set('eng', true); // Engineering keeps it to the close circle
    await off.sweep.run();
    expect(to(off.sent, 'omar')).toEqual([]);
    expect(to(off.sent, 'boss')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS_TEAM' })]);
    // Omar's own department choosing something else changes nothing: it is the birthday person's that counts.
    const other = world([...people().filter((p) => p.id !== 'omar'), person('omar', { departmentId: 'sales' })], [], 0, []);
    other.mem.departments.set('sales', false);
    await other.sweep.run();
    expect(to(other.sent, 'omar')).toEqual([]);
  });

  it('a person in two companies: each company’s members follow that company’s setting; nobody is told twice', async () => {
    const both = [
      person('amal', { ...BDAY, companyIds: ['contoso', 'fabrikam'], reportsToId: 'boss' }),
      person('boss', { companyIds: ['contoso', 'fabrikam'] }),
      person('omar', { companyIds: ['contoso'] }),
      person('hana', { companyIds: ['fabrikam'] }),
      person('dual', { companyIds: ['contoso', 'fabrikam'] }),
    ];
    const w = world(both, [], 0, ['fabrikam']);
    await w.sweep.run();
    expect(to(w.sent, 'omar')).toEqual([]);
    expect(to(w.sent, 'hana')).toHaveLength(1);
    expect(to(w.sent, 'dual')).toHaveLength(1); // told as a Fabrikam member
    // The boss is close: told once; one of the shared companies has the setting off, so by bell.
    expect(to(w.sent, 'boss')).toEqual([expect.objectContaining({ type: 'BIRTHDAYS' })]);
  });

  it('a private birthday is told to nobody, whatever the setting', async () => {
    const list = people();
    list[0]!.shared = false;
    const w = world(list, [], 0, ['contoso']);
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 0 });
  });

  it('turning the setting off during the day tells the others too, once; turning it on takes nothing back', async () => {
    const w = world(people(), [], 0, []);
    await w.sweep.run();
    w.mem.set('contoso', { circle: false });
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 1 });
    expect(to(w.sent, 'omar')).toHaveLength(1);
    expect(to(w.sent, 'boss')).toHaveLength(1);
    w.mem.set('contoso', { circle: true });
    expect(await w.sweep.run()).toEqual({ greeted: 0, told: 0 });
  });

  it('the rule itself: a removed company or department counts as the default', () => {
    const none = { companies: new Map(), departments: new Map() };
    expect(circleOnly({ departmentId: null }, 'gone', none)).toBe(true);
    const all = people();
    expect([...toldAbout(all[0]!, all, new Set(), none)].map(([id, t]) => [id, t.phone])).toEqual([['boss', true], ['mate', true]]);
  });
});

describe('the delivery channels a company switches off', () => {
  it('phone off: no phone for the greeting or the lists; email off: no email for the greeting', async () => {
    const w = world([person('amal', { ...BDAY, reportsToId: 'boss' }), person('boss')], [], 0, []);
    w.mem.set('contoso', { phone: false, email: false });
    await w.sweep.run();
    const greeting = w.sent.find((s) => s.n.userId === 'amal')!;
    expect(greeting.o).toMatchObject({ noPush: true, noEmail: true });
    expect(w.sent.find((s) => s.n.userId === 'boss')).toMatchObject({ n: { type: 'BIRTHDAYS' }, o: { noPush: true } });
  });

  it('a list that also has a colleague from a company with alerts on may still ring', async () => {
    const w = world([person('amal', { ...BDAY, reportsToId: 'boss' }), person('hana', { ...BDAY, companyIds: ['fabrikam'], reportsToId: 'boss' }), person('boss', { companyIds: ['contoso', 'fabrikam'] })], [], 0, []);
    w.mem.set('contoso', { phone: false });
    await w.sweep.run();
    expect(w.sent.filter((s) => s.n.userId === 'boss')).toEqual([expect.objectContaining({ n: expect.objectContaining({ type: 'BIRTHDAYS_TEAM' }), o: expect.not.objectContaining({ noPush: true }) })]);
  });
});

describe('the company’s own greeting', () => {
  const W = { titleEn: 'Hooray, {name}!', bodyEn: 'All of {company} says hello.', titleAr: '', bodyAr: '' };
  it('the company’s wording in the person’s language; the built-in one when it isn’t written in it', async () => {
    const w = world([person('amal', BDAY), person('sara', { ...BDAY, locale: 'ar' })], [], 0, []);
    w.mem.wordings.set('contoso', [W]);
    await w.sweep.run();
    expect(to(w.sent, 'amal')[0]).toMatchObject({ title: 'Hooray, Amal!', body: 'All of Contoso says hello.' });
    expect(to(w.sent, 'sara')[0]!.title).toContain('Sara');
    expect(to(w.sent, 'sara')[0]!.title).not.toContain('Hooray');
  });
});

describe('the history: each recipient and what became of each channel', () => {
  const ok = (over: Partial<NoticeOutcome> = {}): NoticeOutcome => ({ notificationId: 'n1', bell: 'SENT', push: 'SENT', email: 'SENT', ...over });

  it('one row per recipient, the person’s own greeting too; a channel that isn’t part of a notice is left empty', async () => {
    const w = world([person('amal', { ...BDAY, reportsToId: 'boss' }), person('boss'), person('omar')], [], 0, [], (n) => ok(n.type === 'BIRTHDAY_GREETING' ? { push: 'OFF' } : { email: 'OFF' }));
    await w.sweep.run();
    expect(w.mem.notices).toEqual([
      { userId: 'amal', year: 2026, recipientId: 'amal', mark: null, bell: 'SENT', push: 'OFF', email: 'SENT', notificationId: 'n1' },
      { userId: 'amal', year: 2026, recipientId: 'boss', mark: 'reportsToYou', bell: 'SENT', push: 'SENT', email: null, notificationId: 'n1' },
    ]);
    await w.sweep.run();
    expect(w.mem.notices).toHaveLength(2);
  });

  it('no phone signed up is told apart from a phone that could not be reached', async () => {
    const w = world([person('amal', { ...BDAY, reportsToId: 'boss', departmentId: 'eng' }), person('boss'), person('mate', { departmentId: 'eng' })], [], 0, [], () => ok({ push: 'NONE' }));
    w.mem.devices.add('boss');
    await w.sweep.run();
    const push = Object.fromEntries(w.mem.notices.map((r) => [r.recipientId, r.push]));
    expect(push).toEqual({ amal: 'NONE', boss: 'FAILED', mate: 'NONE' });
  });

  it('a notice that failed is kept as failed and not counted; a history that can’t be written stops nothing', async () => {
    const w = world([person('amal', { ...BDAY, reportsToId: 'boss' }), person('boss')], [], 0, [], (n) => {
      if (n.userId === 'boss') throw new Error('database away');
      return ok();
    });
    expect(await w.sweep.run()).toEqual({ greeted: 1, told: 0 });
    expect(w.mem.notices.find((r) => r.recipientId === 'boss')).toMatchObject({ bell: 'FAILED', push: null, email: null });
    expect(w.mem.greetings.get('amal:2026')!.told).toBe(0);
    const w2 = world([person('amal', { ...BDAY, reportsToId: 'boss' }), person('boss')], [], 0, [], () => ok());
    w2.mem.store.saveNotices = async () => {
      throw new Error('table locked');
    };
    expect(await w2.sweep.run()).toEqual({ greeted: 1, told: 1 });
  });

  it('two birthdays in one notice: a row for each', async () => {
    const w = world([person('amal', { ...BDAY, reportsToId: 'boss' }), person('zaid', { ...BDAY, reportsToId: 'boss' }), person('boss')], [], 0, [], () => ok());
    await w.sweep.run();
    expect(w.mem.notices.filter((r) => r.recipientId === 'boss').map((r) => r.userId).sort()).toEqual(['amal', 'zaid']);
  });
});
