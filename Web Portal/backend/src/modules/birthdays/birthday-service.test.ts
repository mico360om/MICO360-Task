import { describe, expect, it } from 'vitest';
import { createBirthdayService, type BirthdayData, type OwnBirthday } from './birthday-service';
import { createMemoryBirthdayStore, person } from './memory-birthday-store';
import type { SweepPerson } from './birthday-sweep';

const NOW = new Date('2026-12-20T05:00:00Z'); // 09:00 in Muscat

function setup(people: SweepPerson[], opts: { managers?: Record<string, string[]>; clients?: string[]; years?: Record<string, number> } = {}) {
  const mem = createMemoryBirthdayStore({ people });
  const audits: unknown[] = [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const years = new Map(Object.entries(opts.years ?? {}));
  const data: BirthdayData = {
    async own(id) {
      const p = byId.get(id);
      if (!p) return null;
      return { month: p.month, day: p.day, year: years.get(id) ?? null, shared: p.shared, client: (opts.clients ?? []).includes(id) } satisfies OwnBirthday & { client: boolean };
    },
    async save(id, patch) {
      const p = byId.get(id)!;
      if (patch.birthday !== undefined) {
        p.month = patch.birthday?.month ?? null;
        p.day = patch.birthday?.day ?? null;
        if (patch.birthday?.year) years.set(id, patch.birthday.year);
        else years.delete(id);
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
    async companySwitches(ids) {
      return [...switches].filter(([id]) => !ids || ids.includes(id)).map(([id, circlePush]) => ({ id, name: id, circlePush }));
    },
    async setCirclePush(companyId, on) {
      if (!switches.has(companyId)) return null;
      const was = switches.get(companyId)!;
      switches.set(companyId, on);
      return was;
    },
  };
  const switches = new Map<string, boolean>([['contoso', true], ['fabrikam', true]]);
  const service = createBirthdayService({ store: mem.store, data, zone: 'Asia/Muscat', now: () => NOW, audit: async (e) => void audits.push(e) });
  return { service, byId, audits, switches };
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
    expect(all.counts).toEqual({ people: 4, withBirthday: 3, missing: 1, private: 1 });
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
        companySwitches: async () => [],
        setCirclePush: async () => null,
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

describe('birthdays: “Phone alert to the close circle” per company (owner, 20 Dec 2026)', () => {
  const people = () => [person('amal', { month: 12, day: 20 }), person('boss'), person('hana', { companyIds: ['fabrikam'] })];

  it('on by default; the Birthdays page lists the switches in its scope', async () => {
    const s = setup(people(), { managers: { boss: ['fabrikam'] } });
    expect((await s.service.manage(ADMIN, null)).companies).toEqual([
      { id: 'contoso', name: 'contoso', circlePush: true },
      { id: 'fabrikam', name: 'fabrikam', circlePush: true },
    ]);
    expect((await s.service.manage(EMP('boss'), null)).companies.map((c) => c.id)).toEqual(['fabrikam']);
  });

  it('administrators and a company’s Managers change it (audited); anyone else, Manager View or another company: 403', async () => {
    const s = setup(people(), { managers: { boss: ['fabrikam'] } });
    expect(await s.service.setCirclePush(EMP('boss'), 'fabrikam', false)).toEqual({ id: 'fabrikam', circlePush: false });
    expect(s.switches.get('fabrikam')).toBe(false);
    expect(s.audits.at(-1)).toMatchObject({ userId: 'boss', action: 'company.birthday_circle_push', entityId: 'fabrikam', oldValue: { circlePush: true }, newValue: { circlePush: false } });
    await expect(s.service.setCirclePush(EMP('boss'), 'contoso', false)).rejects.toMatchObject({ status: 403 });
    await expect(s.service.setCirclePush(EMP('amal'), 'contoso', false)).rejects.toMatchObject({ status: 403 });
    await expect(s.service.setCirclePush({ ...ADMIN, managerView: true }, 'contoso', false)).rejects.toMatchObject({ status: 403 });
    await expect(s.service.setCirclePush({ id: 'cli', roles: ['CLIENT'] }, 'contoso', false)).rejects.toMatchObject({ status: 404 });
    expect(await s.service.setCirclePush(ADMIN, 'contoso', false)).toEqual({ id: 'contoso', circlePush: false });
    await expect(s.service.setCirclePush(ADMIN, 'nowhere', false)).rejects.toMatchObject({ status: 404 });
  });
});
