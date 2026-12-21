import { describe, expect, it } from 'vitest';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { NoticeOutcome, NotifyOptions } from '../notifications/notification-service';
import { createBirthdayAdminService, type BirthdayAdminData, type CompanyRow, type WordingRow } from './birthday-admin-service';
import { DEFAULT_SETTINGS, type NoticeRow, type SweepPerson } from './birthday-sweep';
import { createMemoryBirthdayStore, person } from './memory-birthday-store';

const DAY = 86_400_000;
const ADMIN = { id: 'admin', roles: ['ADMIN'], ip: '10.0.0.1' };
const SECOND = { id: 'admin2', roles: ['ADMIN'] };
const EMP = (id: string) => ({ id, roles: ['EMPLOYEE'] });
const CLIENT = { id: 'cli', roles: ['CLIENT'] };
const EN = { titleEn: 'Hooray, {name}!', bodyEn: 'From all of {company}.' };

function setup(people: SweepPerson[], opts: { managers?: Record<string, string[]>; bellOff?: string[]; fail?: string[]; notices?: NoticeRow[]; years?: number[] } = {}) {
  const mem = createMemoryBirthdayStore({ people });
  let now = new Date('2026-12-20T05:00:00Z'); // 09:00 in Muscat
  const companies = new Map<string, CompanyRow>(['contoso', 'fabrikam'].map((id) => [id, { id, name: id === 'contoso' ? 'Contoso' : 'Fabrikam', logoUrl: null, ...DEFAULT_SETTINGS }]));
  mem.store.settings = async () => ({ companies: new Map(companies), departments: new Map(depts.filter((x) => x.circle !== null).map((x) => [x.id, x.circle!])) });
  const depts: { id: string; name: string; companyId: string | null; circle: boolean | null }[] = [{ id: 'eng', name: 'Engineering', companyId: 'contoso', circle: null }, { id: 'none', name: 'Empty', companyId: null, circle: null }];
  const wordings: WordingRow[] = [];
  mem.store.wordings = async (id) => wordings.filter((w) => w.companyId === id);
  const asks = new Map<string, number>();
  const audits: { action: string; entityId: string | null; oldValue?: unknown; newValue?: unknown }[] = [];
  const sent: { n: CreateNotificationData; o: NotifyOptions }[] = [];
  const data: BirthdayAdminData = {
    companies: async (ids) => [...companies.values()].filter((c) => !ids || ids.includes(c.id)),
    saveCompany: async (id, patch) => void companies.set(id, { ...companies.get(id)!, ...patch }),
    departments: async () => depts,
    saveDepartment: async (id, circle) => void (depts.find((d) => d.id === id)!.circle = circle),
    allWordings: async () => wordings,
    wording: async (id) => wordings.find((w) => w.id === id) ?? null,
    addWording: async (companyId, w) => {
      const row = { id: `w${wordings.length + 1}`, companyId, ...w };
      wordings.push(row);
      return row;
    },
    saveWording: async (id, w) => {
      const i = wordings.findIndex((x) => x.id === id);
      if (i >= 0) wordings[i] = { ...wordings[i]!, ...w };
      return i >= 0;
    },
    removeWording: async (id) => {
      const i = wordings.findIndex((x) => x.id === id);
      if (i >= 0) wordings.splice(i, 1);
      return i >= 0;
    },
    claimAsk: async (id, _by, at, before) => {
      if (asks.has(id) && asks.get(id)! > before.getTime()) return false;
      asks.set(id, at.getTime());
      return true;
    },
    asks: async () => new Map([...asks].map(([id, at]) => [id, new Date(at)])),
    releaseAsk: async (id, at, previous) => {
      if (asks.get(id) !== at.getTime()) return;
      if (previous) asks.set(id, previous.getTime());
      else asks.delete(id);
    },
    setDeclined: async (id, declined) => {
      const p = people.find((x) => x.id === id)!;
      if (p.month !== null) return false;
      p.declined = declined;
      return true;
    },
    managerCompanyIds: async (v) => opts.managers?.[v.id] ?? [],
    greetingYears: async () => opts.years ?? [2026],
    greetings: async (year) => (year === 2026 ? people.filter((p) => p.month === 12).map((p) => ({ userId: p.id, day: '2026-12-20', sentAt: now, toldCount: 3 })) : []),
    persons: async (ids) => new Map(people.filter((p) => ids.includes(p.id)).map((p) => [p.id, { name: `${p.firstName} ${p.lastName}`, avatarUrl: null, departmentId: p.departmentId, shared: p.shared, companyIds: p.companyIds }])),
    ownNotices: async (year) => (opts.notices ?? []).filter((n) => n.year === year && n.recipientId === n.userId).map(({ userId, bell, push, email }) => ({ userId, bell, push, email })),
    noticeCounts: async (year) => {
      const m = new Map<string, number>();
      for (const n of opts.notices ?? []) if (n.year === year) m.set(n.userId, (m.get(n.userId) ?? 0) + 1);
      return m;
    },
    noticesOf: async (id, year) => (opts.notices ?? []).filter((n) => n.userId === id && n.year === year).map((n) => ({ ...n, sentAt: now })),
    activity: async (skip, take) => ({ total: audits.length, rows: [...audits].reverse().slice(skip, skip + take).map((a, i) => ({ id: String(i), at: now, who: 'Adam Test', oldValue: null, newValue: null, ...a })) }),
    names: async (ids) => new Map([...companies.values()].filter((c) => ids.includes(c.id)).map((c) => [c.id, c.name])),
  };
  const service = createBirthdayAdminService({
    store: mem.store,
    data,
    zone: 'Asia/Muscat',
    now: () => now,
    audit: async (e) => void audits.push(e),
    notify: async (n, o) => {
      if (opts.fail?.includes(n.userId)) throw new Error('down');
      sent.push({ n, o });
      const out: NoticeOutcome = { notificationId: 'n', bell: opts.bellOff?.includes(n.userId) ? 'OFF' : 'SENT', push: null, email: null };
      o.track?.(Promise.resolve(out));
    },
    emailHtml: async (_c, words, card, lang) => `${lang}|${card}|${words.title}`,
    langOf: async (id) => people.find((p) => p.id === id)?.locale ?? 'en',
  });
  return { service, companies, depts, wordings, audits, sent, people, mem, setNow: (d: Date) => (now = d), now: () => now };
}

describe('the birthday settings are administrators’ only', () => {
  it('a Manager, an employee and an administrator in Manager View get 403, a client 404 — and nothing changes', async () => {
    const s = setup([person('boss'), person('amal')], { managers: { boss: ['contoso'] } });
    const every = (v: { id: string; roles: string[]; managerView?: boolean }) => [
      () => s.service.settings(v),
      () => s.service.setCompany(v, 'contoso', { circlePush: false }),
      () => s.service.setDepartment(v, 'eng', true),
      () => s.service.addWording(v, 'contoso', EN),
      () => s.service.editWording(v, 'w1', EN),
      () => s.service.removeWording(v, 'w1'),
      () => s.service.preview(v, 'contoso', {}),
      () => s.service.ask(v, ['amal']),
      () => s.service.setDeclined(v, 'amal', true),
      () => s.service.activity(v, 1),
    ];
    for (const v of [EMP('boss'), EMP('amal'), { ...ADMIN, managerView: true }]) for (const f of every(v)) await expect(f()).rejects.toMatchObject({ status: 403 });
    for (const f of every(CLIENT)) await expect(f()).rejects.toMatchObject({ status: 404 });
    expect([s.audits, s.sent, s.wordings]).toEqual([[], [], []]);
  });

  it('a company’s choices: only what is sent changes, and each change is recorded', async () => {
    const s = setup([]);
    expect(await s.service.setCompany(ADMIN, 'contoso', { circlePush: false, card: true, phone: true })).toEqual({ id: 'contoso', circlePush: false, phone: true, email: true, card: true });
    expect(s.audits.map((a) => [a.action, a.oldValue, a.newValue])).toEqual([
      ['company.birthday_circle_push', { circlePush: true }, { circlePush: false }],
      ['company.birthday_settings', { card: false }, { card: true }],
    ]);
    await s.service.setCompany(ADMIN, 'contoso', { circlePush: false });
    expect(s.audits).toHaveLength(2);
    expect(s.companies.get('fabrikam')).toMatchObject(DEFAULT_SETTINGS);
    await expect(s.service.setCompany(ADMIN, 'gone', { card: true })).rejects.toMatchObject({ status: 404 });
  });

  it('a department chooses for itself, or follows its company again', async () => {
    const s = setup([person('amal', { departmentId: 'eng' })]);
    expect((await s.service.settings(ADMIN)).departments).toEqual([{ id: 'eng', name: 'Engineering', companyId: 'contoso', circle: null, people: 1 }]);
    await s.service.setDepartment(ADMIN, 'eng', false);
    expect(s.depts[0]!.circle).toBe(false);
    await s.service.setDepartment(ADMIN, 'eng', null);
    expect(s.audits.map((a) => a.newValue)).toEqual([{ circle: false }, { circle: null }]);
    await expect(s.service.setDepartment(ADMIN, 'gone', null)).rejects.toMatchObject({ status: 404 });
  });

  it('the example: how many people hear about the next birthday as everything is set now', async () => {
    const s = setup([person('amal', { month: 12, day: 25, reportsToId: 'boss', departmentId: 'eng' }), person('late', { month: 12, day: 26 }), person('boss'), person('omar')]);
    const of = async () => (await s.service.settings(ADMIN)).companies.map((c) => c.example);
    expect(await of()).toEqual([{ firstName: 'Amal', told: 1, phone: 1, circle: true }, null]);
    await s.service.setCompany(ADMIN, 'contoso', { circlePush: false });
    expect((await of())[0]).toEqual({ firstName: 'Amal', told: 3, phone: 0, circle: false });
    await s.service.setDepartment(ADMIN, 'eng', true);
    expect((await of())[0]).toEqual({ firstName: 'Amal', told: 1, phone: 1, circle: true });
  });
});

describe('the greeting’s wordings', () => {
  it('added, changed and removed, each recorded; the refusal is in plain words', async () => {
    const s = setup([]);
    const w = await s.service.addWording(ADMIN, 'contoso', { ...EN, bodyEn: ' <i>From</i> all of {company}. ' });
    expect(w).toEqual({ id: 'w1', titleEn: 'Hooray, {name}!', bodyEn: '<i>From</i> all of {company}.', titleAr: '', bodyAr: '' });
    await s.service.editWording(ADMIN, 'w1', EN);
    await s.service.editWording(ADMIN, 'w1', EN); // the same again: nothing to record
    await s.service.removeWording(ADMIN, 'w1');
    expect(s.audits.map((a) => [a.action, a.entityId])).toEqual([['birthday.wording.add', 'contoso'], ['birthday.wording.edit', 'contoso'], ['birthday.wording.remove', 'contoso']]);
    await expect(s.service.addWording(ADMIN, 'contoso', { titleEn: 'You are {age}', bodyEn: 'x' })).rejects.toMatchObject({ status: 400, message: '“{age}” can’t be filled in. Use only {name} and {company}.' });
    await expect(s.service.editWording(ADMIN, 'w1', EN)).rejects.toMatchObject({ status: 404 });
  });

  it('at most 20 a company', async () => {
    const s = setup([]);
    for (let i = 0; i < 20; i++) await s.service.addWording(ADMIN, 'contoso', EN);
    await expect(s.service.addWording(ADMIN, 'contoso', EN)).rejects.toMatchObject({ status: 400 });
    expect(await s.service.addWording(ADMIN, 'fabrikam', EN)).toMatchObject({ titleEn: EN.titleEn });
  });

  it('the preview shows both languages; one that isn’t written shows the built-in greeting', async () => {
    const s = setup([]);
    await s.service.setCompany(ADMIN, 'contoso', { card: true });
    const p = await s.service.preview(ADMIN, 'contoso', { wording: EN });
    expect(p.en).toEqual({ title: 'Hooray, Sara!', body: 'From all of Contoso.', builtIn: false, email: 'en|true|Hooray, Sara!' });
    expect(p.ar.builtIn).toBe(true);
    expect(p.ar.title).toMatch(/سارة/);
    expect(p.ar.body).toMatch(/[\u0600-\u06ff]/);
    expect(p).toMatchObject({ phone: true, emailOn: true, card: true });
  });

  it('the card on the person’s own Dashboard: only on their day, only when their company has it on', async () => {
    const s = setup([person('amal', { month: 12, day: 20 }), person('omar', { month: 12, day: 21 })]);
    expect(await s.service.myCard(EMP('amal'))).toEqual({ card: null });
    await s.service.setCompany(ADMIN, 'contoso', { card: true });
    await s.service.addWording(ADMIN, 'contoso', EN);
    expect(await s.service.myCard(EMP('amal'))).toEqual({ card: { title: 'Hooray, Amal!', body: 'From all of Contoso.', company: 'Contoso', logoUrl: null } });
    expect(await s.service.myCard(EMP('omar'))).toEqual({ card: null });
    await expect(s.service.myCard(CLIENT)).rejects.toMatchObject({ status: 404 });
  });
});

describe('“Ask for it” and “Prefers not to say”', () => {
  const people = () => [person('boss'), person('has', { month: 1, day: 1 }), person('shy', { declined: true }), person('quiet'), person('down')];

  it('a bell notice only to people with no answer yet; the rest are named with the reason', async () => {
    const s = setup(people(), { bellOff: ['quiet'], fail: ['down'] });
    const r = await s.service.ask(ADMIN, ['boss', 'has', 'shy', 'quiet', 'down', 'left-or-client', 'boss']);
    expect(r).toEqual({ asked: 1, skipped: [{ id: 'has', reason: 'has' }, { id: 'shy', reason: 'declined' }, { id: 'quiet', reason: 'off' }, { id: 'down', reason: 'failed' }, { id: 'left-or-client', reason: 'unknown' }] });
    expect(s.sent[0]).toMatchObject({ n: { userId: 'boss', type: 'BIRTHDAY_ASK', entityType: 'birthday-settings' }, o: { noPush: true, noEmail: true } });
    expect(s.audits).toEqual([expect.objectContaining({ action: 'birthday.ask', newValue: { asked: 1 } })]);
  });

  it('a notice that did not go out does not start the 7 days: it can be tried again', async () => {
    const s = setup(people(), { bellOff: ['quiet'], fail: ['down'] });
    for (let i = 0; i < 2; i++) {
      expect((await s.service.ask(ADMIN, ['quiet', 'down'])).skipped).toEqual([{ id: 'quiet', reason: 'off' }, { id: 'down', reason: 'failed' }]);
    }
  });

  it('once in 7 days a person, whoever presses, also at the same moment', async () => {
    const s = setup(people());
    const both = await Promise.all([s.service.ask(ADMIN, ['boss']), s.service.ask(SECOND, ['boss'])]);
    expect(both.map((r) => r.asked).sort()).toEqual([0, 1]);
    s.setNow(new Date(s.now().getTime() + 7 * DAY - 1000));
    expect(await s.service.ask(SECOND, ['boss'])).toEqual({ asked: 0, skipped: [{ id: 'boss', reason: 'recent' }] });
    s.setNow(new Date(s.now().getTime() + 1000));
    expect(await s.service.ask(ADMIN, ['boss'])).toEqual({ asked: 1, skipped: [] });
    expect(s.sent).toHaveLength(2);
  });

  it('marking “Prefers not to say” and undoing it; not for someone with a birthday', async () => {
    const s = setup(people());
    expect(await s.service.setDeclined(ADMIN, 'boss', true)).toEqual({ id: 'boss', declined: true });
    expect((await s.service.ask(ADMIN, ['boss'])).skipped).toEqual([{ id: 'boss', reason: 'declined' }]);
    await s.service.setDeclined(ADMIN, 'boss', false);
    expect((await s.service.ask(ADMIN, ['boss'])).asked).toBe(1);
    await expect(s.service.setDeclined(ADMIN, 'has', true)).rejects.toMatchObject({ status: 400, message: 'This person already has a birthday.' });
    await expect(s.service.setDeclined(ADMIN, 'gone', true)).rejects.toMatchObject({ status: 404 });
    expect(s.audits.map((a) => a.action)).toEqual(['birthday.declined', 'birthday.declined', 'birthday.ask']);
  });
});

describe('the history', () => {
  const people = () => [
    person('amal', { month: 12, day: 20, companyIds: ['contoso', 'fabrikam'] }),
    person('omar', { month: 12, day: 20, shared: false }),
    person('zaid', { month: 12, day: 20, companyIds: ['fabrikam'] }),
    person('boss'),
    person('hana', { companyIds: ['fabrikam'] }),
  ];
  const row = (userId: string, recipientId: string, over: Partial<NoticeRow> = {}): NoticeRow => ({ userId, year: 2026, recipientId, mark: null, bell: 'SENT', push: null, email: null, notificationId: null, ...over });
  const notices = [row('amal', 'amal', { push: 'OFF', email: 'SENT' }), row('amal', 'hana'), row('amal', 'boss', { mark: 'reportsToYou', push: 'FAILED' }), row('omar', 'omar')];

  it('administrators: everyone, with their greeting’s channels, and each recipient by name (close circle first)', async () => {
    const s = setup(people(), { notices, years: [2026, 2025] });
    const h = await s.service.history(ADMIN, null);
    expect(h).toMatchObject({ year: 2026, years: [2026, 2025], zone: 'Asia/Muscat' });
    expect(h.rows.map((r) => [r.id, r.recipients, r.greeting])).toEqual([['amal', 2, { bell: 'SENT', push: 'OFF', email: 'SENT' }], ['omar', 0, { bell: 'SENT', push: null, email: null }], ['zaid', 0, null]]);
    const r = await s.service.recipients(ADMIN, null, 'amal', 2026);
    expect(r).toMatchObject({ name: 'Amal Test', others: 0 });
    expect(r.recipients.map((x) => [x.name, x.mark, x.push])).toEqual([['Boss Test', 'reportsToYou', 'FAILED'], ['Hana Test', null, null]]);
    expect((await s.service.history(ADMIN, 'fabrikam')).rows.map((x) => x.id)).toEqual(['amal', 'zaid']);
  });

  it('a Manager: their companies, no private birthdays, and only their own people by name', async () => {
    const s = setup(people(), { notices, managers: { boss: ['contoso'] } });
    const h = await s.service.history(EMP('boss'), null);
    expect(h.rows.map((r) => [r.id, r.companyIds])).toEqual([['amal', ['contoso']]]);
    const r = await s.service.recipients(EMP('boss'), null, 'amal', 2026);
    expect([r.recipients.map((x) => x.id), r.others]).toEqual([['boss'], 1]);
    await expect(s.service.recipients(EMP('boss'), null, 'omar', 2026)).rejects.toMatchObject({ status: 404 });
    await expect(s.service.recipients(EMP('boss'), null, 'zaid', 2026)).rejects.toMatchObject({ status: 404 });
    await expect(s.service.history(EMP('boss'), 'fabrikam')).rejects.toMatchObject({ status: 403 });
    await expect(s.service.history(EMP('hana'), null)).rejects.toMatchObject({ status: 403 });
    await expect(s.service.history(CLIENT, null)).rejects.toMatchObject({ status: 404 });
  });

  it('the activity lists the changes with their company, newest first', async () => {
    const s = setup(people());
    await s.service.setCompany(ADMIN, 'contoso', { card: true });
    await s.service.ask(ADMIN, ['boss']);
    expect((await s.service.activity(ADMIN, 1)).rows.map((r) => [r.action, r.about, r.who])).toEqual([['birthday.ask', null, 'Adam Test'], ['company.birthday_settings', 'Contoso', 'Adam Test']]);
  });
});
