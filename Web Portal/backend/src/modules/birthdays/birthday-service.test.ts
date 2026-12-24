import { describe, expect, it } from 'vitest';
import { createBirthdayService, type BirthdayData, type OwnBirthday } from './birthday-service';
import { createMemoryBirthdayStore, person } from './memory-birthday-store';
import type { SweepPerson } from './birthday-sweep';

const NOW = new Date('2026-12-20T05:00:00Z'); // 09:00 in Muscat

function setup(people: SweepPerson[], opts: { managers?: Record<string, string[]>; clients?: string[]; years?: Record<string, number>; declined?: string[] } = {}) {
  const mem = createMemoryBirthdayStore({ people });
  const audits: unknown[] = [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const years = new Map(Object.entries(opts.years ?? {}));
  const declined = new Set(opts.declined ?? []);
  const data: BirthdayData = {
    async own(id) {
      const p = byId.get(id);
      if (!p) return null;
      return { month: p.month, day: p.day, year: years.get(id) ?? null, shared: p.shared, declined: declined.has(id), client: (opts.clients ?? []).includes(id) } satisfies OwnBirthday & { client: boolean; declined: boolean };
    },
    async save(id, patch) {
      const p = byId.get(id)!;
      if (patch.birthday !== undefined) {
        p.month = patch.birthday?.month ?? null;
        p.day = patch.birthday?.day ?? null;
        if (patch.birthday?.year) years.set(id, patch.birthday.year);
        else years.delete(id);
        if (patch.birthday) declined.delete(id); // as the database's store
      }
      if (patch.shared !== undefined) p.shared = patch.shared;
    },
    async profiles(ids) {
      return new Map(ids.map((id) => [id, { email: `${id}@contoso.test`, jobTitle: null, avatarUrl: null }]));
    },
    async greetings() {
      return [...mem.greetings].map(([k, v]) => ({ userId: k.split(':')[0]!, day: v.day, sentAt: NOW, toldCount: v.told }));
    },
    async managerCompanyIds(v) {
      return opts.managers?.[v.id] ?? [];
    },
    async companies(ids) {
      return ['contoso', 'fabrikam'].filter((id) => !ids || ids.includes(id)).map((id) => ({ id, name: id, circle: true }));
    },
    async departments() {
      return [{ id: 'eng', name: 'Engineering', companyId: 'contoso' }, { id: 'empty', name: 'Nobody', companyId: null }];
    },
    async asks() {
      return new Map([['boss', NOW]]);
    },
  };
  const service = createBirthdayService({ store: mem.store, data, zone: 'Asia/Muscat', now: () => NOW, audit: async (e) => void audits.push(e) });
  return { service, byId, audits };
}

const EMP = (id: string) => ({ id, roles: ['EMPLOYEE'] });
const ADMIN = { id: 'admin', roles: ['ADMIN'] };

describe('birthdays: entering them', () => {
  it('the person sets day, month and an optional year; the switch is theirs; the change is audited', async () => {
    const s = setup([person('amal')]);
    expect(await s.service.setMine(EMP('amal'), { month: 12, day: 20, year: 1990 })).toEqual({ month: 12, day: 20, year: 1990, shared: true, today: true });
    expect(await s.service.setMine(EMP('amal'), { shared: false })).toMatchObject({ month: 12, day: 20, shared: false });
    expect(s.audits).toHaveLength(2);
    expect(await s.service.setMine(EMP('amal'), { month: null, day: null })).toMatchObject({ month: null, day: null, year: null, today: false });
  });

  it('a date kept on a device is saved only while there is none and the person hasn’t declined', async () => {
    const s = setup([person('amal')]);
    expect(await s.service.setMine(EMP('amal'), { month: 3, day: 5, onlyIfEmpty: true })).toMatchObject({ month: 3, day: 5 });
    expect(await s.service.setMine(EMP('amal'), { month: 6, day: 12, onlyIfEmpty: true })).toMatchObject({ month: 3, day: 5 });
    expect(s.audits).toHaveLength(1);
  });

  it('refuses half a date, impossible days and years, and 29 February of a year without one', async () => {
    const s = setup([person('amal')]);
    await expect(s.service.setMine(EMP('amal'), { month: 3, day: null })).rejects.toMatchObject({ status: 400 });
    await expect(s.service.setMine(EMP('amal'), { month: 4, day: 31 })).rejects.toMatchObject({ status: 400, message: 'April has only 30 days.' });
    await expect(s.service.setMine(EMP('amal'), { month: 2, day: 29, year: 1991 })).rejects.toMatchObject({ status: 400 });
    await expect(s.service.setMine(EMP('amal'), { month: 3, day: 15, year: 2099 })).rejects.toMatchObject({ status: 400 });
    expect(await s.service.setMine(EMP('amal'), { month: 2, day: 29 })).toMatchObject({ month: 2, day: 29 });
  });

  it('an administrator sets it in Edit user, but not the person’s switch; clients have none and see nothing', async () => {
    const s = setup([person('amal', { shared: false }), person('cli')], { clients: ['cli'] });
    expect(await s.service.setForUser(ADMIN, 'amal', { month: 5, day: 1, shared: true })).toMatchObject({ month: 5, day: 1, shared: false });
    await expect(s.service.setForUser(ADMIN, 'cli', { month: 5, day: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(s.service.mine({ id: 'cli', roles: ['CLIENT'] })).rejects.toMatchObject({ status: 404 });
    await expect(s.service.today({ id: 'cli', roles: ['CLIENT'] })).rejects.toMatchObject({ status: 404 });
  });
});

describe('birthdays: “I’d rather not say” (24 Dec 2026)', () => {
  it('Edit user is told; a date given after all ends it; clearing one is not declining', async () => {
    const s = setup([person('amal'), person('badr')], { declined: ['amal'] });
    expect(await s.service.forUser('amal')).toEqual({ month: null, day: null, year: null, shared: true, declined: true, today: false });
    expect(await s.service.forUser('badr')).toMatchObject({ month: null, declined: false });
    await s.service.setForUser(ADMIN, 'amal', { month: 2, day: 29 });
    expect(await s.service.forUser('amal')).toMatchObject({ month: 2, day: 29, year: null, declined: false });
    await s.service.setForUser(ADMIN, 'amal', { month: null, day: null, year: null });
    expect(await s.service.forUser('amal')).toMatchObject({ month: null, declined: false });
  });
  it('the person’s own answer never carries it', async () => {
    const s = setup([person('amal')], { declined: ['amal'] });
    expect(await s.service.mine(EMP('amal'))).not.toHaveProperty('declined');
  });
});

describe('birthdays: who sees what', () => {
  const people = () => [
    person('amal', { month: 12, day: 20, reportsToId: 'boss' }),
    person('omar', { month: 12, day: 20, shared: false }),
    person('boss'),
    person('hana', { companyIds: ['fabrikam'], month: 12, day: 21 }),
  ];

  it('today’s birthdays: shared ones in my companies or close circle, never my own, never a private one', async () => {
    const s = setup(people());
    expect((await s.service.today(EMP('boss'))).people).toEqual([expect.objectContaining({ id: 'amal', mark: 'reportsToYou', birthday: { month: 12, day: 20 } })]);
    expect((await s.service.today(EMP('amal'))).people).toEqual([]);
    expect((await s.service.today(EMP('hana'))).people).toEqual([]);
  });

  it('the person card: day and month when shared; the year only for the person and administrators', async () => {
    const s = setup(people(), { years: { amal: 1990, omar: 1985 } });
    expect(await s.service.cardExtra(EMP('boss'), 'amal')).toEqual({ birthday: { month: 12, day: 20, shared: true } });
    expect(await s.service.cardExtra(EMP('amal'), 'amal')).toEqual({ birthday: { month: 12, day: 20, year: 1990, shared: true } });
    expect(await s.service.cardExtra(EMP('boss'), 'omar')).toEqual({});
    expect(await s.service.cardExtra(ADMIN, 'omar')).toEqual({ birthday: { month: 12, day: 20, year: 1985, shared: false } });
  });

  it('the Birthdays page: administrators everything; a company Manager their companies; anyone else 403', async () => {
    const s = setup(people(), { managers: { boss: ['fabrikam'] } });
    const all = await s.service.manage(ADMIN, null);
    expect(all.upcoming.map((u) => u.id)).toEqual(['amal', 'hana']); // Omar keeps his private
    expect(all.counts).toEqual({ people: 4, withBirthday: 3, missing: 1, private: 1, declined: 0 });
    expect(all.missing.map((m) => m.id)).toEqual(['boss']);
    const mine = await s.service.manage(EMP('boss'), null);
    expect(mine.upcoming.map((u) => u.id)).toEqual(['hana']);
    await expect(s.service.manage(EMP('boss'), 'contoso')).rejects.toMatchObject({ status: 403 });
    await expect(s.service.manage(EMP('amal'), null)).rejects.toMatchObject({ status: 403 });
    // Manager View: an administrator is a non-administrator here.
    await expect(s.service.manage({ ...ADMIN, managerView: true }, null)).rejects.toMatchObject({ status: 403 });
  });
});

describe('birthdays: review fixes (20 Dec)', () => {
  it('a private birthday’s greeting is listed for administrators only; Manager View sees no private card', async () => {
    const ppl = [person('amal', { month: 12, day: 20 }), person('omar', { month: 12, day: 20, shared: false }), person('boss'), person('hana', { companyIds: ['fabrikam'], month: 12, day: 20 })];
    const s = setup(ppl, { years: { omar: 1985 } });
    const store = createMemoryBirthdayStore({ people: ppl });
    for (const id of ['amal', 'omar', 'hana']) await store.store.claimGreeting(id, 2026, '2026-12-20');
    const s2 = createBirthdayService({
      store: store.store,
      data: {
        own: async () => null,
        save: async () => undefined,
        profiles: async (ids) => new Map(ids.map((id) => [id, { email: '', jobTitle: null, avatarUrl: null }])),
        greetings: async () => [...store.greetings].map(([k, v]) => ({ userId: k.split(':')[0]!, day: v.day, sentAt: NOW, toldCount: v.told })),
        managerCompanyIds: async (v) => (v.id === 'boss' ? ['contoso', 'fabrikam'] : []),
        companies: async () => [],
        departments: async () => [],
        asks: async () => new Map(),
      },
      zone: 'Asia/Muscat',
      now: () => NOW,
      audit: async () => undefined,
    });
    expect((await s2.manage(ADMIN, null)).sent.map((x) => x.id).sort()).toEqual(['amal', 'hana', 'omar']);
    expect((await s2.manage(EMP('boss'), null)).sent.map((x) => x.id)).not.toContain('omar');
    expect(await s.service.cardExtra({ ...ADMIN, managerView: true }, 'omar')).toEqual({});
  });
});

describe('the Birthdays page (improvements, 21 Dec 2026)', () => {
  const people = () => [
    person('amal', { month: 12, day: 20, year: 1990, departmentId: 'eng' }),
    person('omar', { month: 3, day: 15, shared: false, companyIds: ['fabrikam'] }),
    person('hana', { month: 1, day: 2, companyIds: ['contoso', 'fabrikam'] }),
    person('boss', { companyIds: ['fabrikam'] }),
    person('zaid', { companyIds: ['fabrikam'], declined: true }),
  ];

  it('administrators: the age only when the year is known, private names, when each was asked, who won’t say', async () => {
    const page = await setup(people()).service.manage(ADMIN, null, 90);
    expect(page).toMatchObject({ admin: true, zone: 'Asia/Muscat' });
    expect(page.upcoming).toEqual([expect.objectContaining({ id: 'amal', turns: 36, today: true, department: 'Engineering', companyIds: ['contoso'] }), expect.not.objectContaining({ turns: expect.anything() })]);
    expect(page.private).toEqual([expect.objectContaining({ id: 'omar', month: 3, day: 15, on: '2027-03-15' })]);
    expect(page.missing).toEqual([expect.objectContaining({ id: 'boss', askedAt: NOW.toISOString() })]);
    expect(page.declined).toEqual([expect.objectContaining({ id: 'zaid' })]);
    expect(page.counts).toEqual({ people: 5, withBirthday: 3, missing: 1, private: 1, declined: 1 });
    expect(page.departments).toEqual([{ id: 'eng', name: 'Engineering', companyId: 'contoso' }]);
  });

  it('a company Manager: no age, no private names or switches, only their own companies — the NUMBER of private ones', async () => {
    const page = await setup(people(), { managers: { boss: ['fabrikam'] } }).service.manage(EMP('boss'), null, 90);
    const text = JSON.stringify(page);
    for (const word of ['turns', '"private":[', 'declined":[', 'askedAt', 'circlePush', 'omar', '1990', '"contoso"']) expect(text).not.toContain(word);
    expect(page.counts.private).toBe(1);
    expect(page.upcoming.map((u) => [u.id, u.companyIds])).toEqual([['hana', ['fabrikam']]]);
  });
});
