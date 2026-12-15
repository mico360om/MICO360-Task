import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { testPrisma } from './test-prisma';
import { createAppreciationService } from '../../src/modules/appreciations/appreciation-service';
import { HttpError } from '../../src/lib/http-errors';
import { CLIENT_ROLE } from '../../src/modules/clients/client-kind';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Colleague appreciations (owner, 15 Dec 2026): any active staff member thanks an active staff colleague who shares a
// company with them — straight to the colleague (bell notice, My appreciations, the special day), a template or a short
// own message, at most 5 a week and 1 to the same colleague a day; never themselves, a client or another company.
// Administrators and Appreciation managers see them in the history (marked Colleague) and can withdraw one.
const prisma = testPrisma();
const TZ = 'Asia/Muscat';

let w: CompanyWorld;
let clientId = '';
let clock = new Date('2026-12-15T06:00:00.000Z'); // 10:00 on 15 Dec, company time
const notices: Array<{ userId: string; title: string; body: string | null; entityType: string | null; entityId: string | null }> = [];
const audits: Array<{ action: string; userId: string | null; entityId: string | null; newValue?: unknown }> = [];
const s = createAppreciationService({
  prisma,
  timeZone: TZ,
  now: () => clock,
  notify: async (n) => notices.push({ userId: n.userId, title: n.title, body: n.body, entityType: n.entityType, entityId: n.entityId }),
  audit: async (e) => {
    audits.push({ action: e.action, userId: e.userId, entityId: e.entityId, newValue: e.newValue });
  },
  brand: async (companyId) => ({ name: companyId ? (await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).name : 'MICO360', logoUrl: null }),
});
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof HttpError ? `${e.status}${e.code && !['CONFLICT', 'FORBIDDEN', 'VALIDATION', 'NOT_FOUND'].includes(e.code) ? ` ${e.code}` : ''}` : String(e);
  }
};
const messageOf = async (e: Promise<unknown>) => e.then(() => '', (x: Error) => x.message);
const reset = async () => {
  const ids = [...Object.values(w.people), clientId];
  await prisma.notification.deleteMany({ where: { userId: { in: ids }, type: 'APPRECIATION' } });
  await prisma.appreciation.deleteMany({ where: { OR: [{ recipientId: { in: ids } }, { senderId: { in: ids } }] } });
};

beforeAll(async () => {
  w = await buildCompanyWorld(prisma);
  await prisma.user.update({ where: { id: w.people.amy }, data: { appreciationManager: true } }); // manager of company A
  await s.ensureBuiltIns();
  const role = await prisma.role.upsert({ where: { name: CLIENT_ROLE }, update: {}, create: { name: CLIENT_ROLE } });
  clientId = (
    await prisma.user.create({
      data: {
        email: `client.${w.tag}@world.test`,
        username: `client_${w.tag}`,
        passwordHash: 'x',
        firstName: 'Cleo',
        lastName: 'Client',
        roles: { create: { roleId: role.id } },
        primaryCompanyId: w.companies.A,
        companies: { create: [{ companyId: w.companies.A }] },
      },
    })
  ).id;
});
afterAll(async () => {
  await reset();
  await prisma.userRole.deleteMany({ where: { userId: clientId } });
  await prisma.companyMember.deleteMany({ where: { userId: clientId } });
  await prisma.user.delete({ where: { id: clientId } });
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});
beforeEach(async () => {
  clock = new Date('2026-12-15T06:00:00.000Z');
  notices.length = 0;
  audits.length = 0;
  await reset();
});

describe('who can be thanked', () => {
  it('the colleague list: active staff sharing a company, never themselves, a client or another company', async () => {
    const ana = (await s.colleagues(w.people.ana)).map((p) => p.id);
    expect(ana).toEqual(expect.arrayContaining([w.people.amy, w.people.cat]));
    expect(ana).not.toContain(w.people.ana);
    expect(ana).not.toContain(w.people.ben); // company B only
    expect(ana).not.toContain(clientId);
    // cat is in A and B: colleagues from both.
    expect((await s.colleagues(w.people.cat)).map((p) => p.id)).toEqual(expect.arrayContaining([w.people.ana, w.people.ben, w.people.bob]));
    // Search by name.
    expect((await s.colleagues(w.people.cat, 'Betaonly')).map((p) => p.id)).toEqual([w.people.bob]);
    // An inactive colleague isn't listed.
    await prisma.user.update({ where: { id: w.people.amy }, data: { status: 'INACTIVE' } });
    expect((await s.colleagues(w.people.ana)).map((p) => p.id)).not.toContain(w.people.amy);
    await prisma.user.update({ where: { id: w.people.amy }, data: { status: 'ACTIVE' } });
  });

  it('a client can’t give or list; an inactive person can’t give', async () => {
    expect(await code(s.colleagues(clientId))).toBe('403');
    expect(await code(s.give(clientId, { recipientId: w.people.ana, message: 'Thanks' }))).toBe('403');
    await prisma.user.update({ where: { id: w.people.bob }, data: { status: 'INACTIVE' } });
    expect(await code(s.give(w.people.bob, { recipientId: w.people.ben, message: 'Thanks' }))).toBe('403');
    await prisma.user.update({ where: { id: w.people.bob }, data: { status: 'ACTIVE' } });
  });

  it('refuses themselves, a client, another company and an inactive colleague — nothing is made', async () => {
    expect(await messageOf(s.give(w.people.ana, { recipientId: w.people.ana, message: 'Me!' }))).toMatch(/yourself/);
    expect(await code(s.give(w.people.ana, { recipientId: clientId, message: 'Hi' }))).toBe('400');
    expect(await code(s.give(w.people.ana, { recipientId: w.people.ben, message: 'Hi' }))).toBe('400');
    expect(await code(s.give(w.people.ana, { recipientId: 'nobody-here', message: 'Hi' }))).toBe('400');
    await prisma.user.update({ where: { id: w.people.amy }, data: { status: 'INACTIVE' } });
    expect(await code(s.give(w.people.ana, { recipientId: w.people.amy, message: 'Hi' }))).toBe('400');
    await prisma.user.update({ where: { id: w.people.amy }, data: { status: 'ACTIVE' } });
    expect(await prisma.appreciation.count({ where: { senderId: w.people.ana } })).toBe(0);
  });

  it('an administrator in Manager View can still thank a colleague (it is work, not a setting)', async () => {
    await prisma.companyMember.create({ data: { userId: w.people.admin, companyId: w.companies.A } });
    await prisma.user.update({ where: { id: w.people.admin }, data: { managerView: true } });
    try {
      expect(await code(s.give(w.people.admin, { recipientId: w.people.ana, message: 'Great week' }))).toBe('OK');
    } finally {
      await prisma.user.update({ where: { id: w.people.admin }, data: { managerView: false } });
      await prisma.companyMember.deleteMany({ where: { userId: w.people.admin } });
    }
  });
});

describe('giving', () => {
  it('own message: straight to the colleague today, bell notice from the sender, in their day and My appreciations', async () => {
    const r = await s.give(w.people.ana, { recipientId: w.people.cat, message: '  Thank you for covering my site visit!  ' });
    expect(r.leftThisWeek).toBe(4);
    const row = await prisma.appreciation.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ senderId: w.people.ana, recipientId: w.people.cat, day: '2026-12-15', message: 'Thank you for covering my site visit!', templateId: null });
    expect(row.peerKey).not.toBeNull();
    // cat is in A and B (primary B); ana only in A: sent within the company they share.
    expect(row.companyId).toBe(w.companies.A);
    expect(notices).toEqual([{ userId: w.people.cat, title: "You've been appreciated: Thank you", body: expect.stringMatching(/^From Ana Alpha/), entityType: 'appreciation', entityId: r.id }]);
    expect(audits.map((a) => a.action)).toEqual(['APPRECIATION_GIVEN', 'APPRECIATION_ACTIVATED']);
    expect(audits[0]).toMatchObject({ userId: w.people.ana, entityId: r.id, newValue: { recipientId: w.people.cat, colleague: true } });
    const me = await s.me(w.people.cat);
    expect(me.live.map((v) => [v.id, v.colleague, v.sender.name.startsWith('Ana')])).toEqual([[r.id, true, true]]);
    expect((await s.mine(w.people.cat)).map((v) => v.id)).toEqual([r.id]);
    // The same accept flow.
    expect((await s.accept(w.people.cat, r.id, 'Any time!')).already).toBe(false);
  });

  it('a template: its title, message and look; an archived one is refused', async () => {
    const t = (await s.giveTemplates(w.people.ana)).find((x) => x.name === 'Helping Hand')!;
    expect(t).toBeTruthy();
    const r = await s.give(w.people.ana, { recipientId: w.people.amy, templateId: t.id });
    const row = await prisma.appreciation.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ templateId: t.id, title: 'Helping Hand', theme: 'ocean', icon: 'team' });
    expect((await s.mine(w.people.amy))[0]!.message).toMatch(/^Thank you, Amy Alphaonly, for always being ready/);
    const custom = await s.createTemplate(w.people.amy, { name: 'Old one', title: 'Old', message: 'm', theme: 'ruby', icon: 'star', animation: 'none' });
    await s.archiveTemplate(w.people.amy, custom.id, true);
    expect((await s.giveTemplates(w.people.ana)).map((x) => x.id)).not.toContain(custom.id);
    expect(await code(s.give(w.people.ana, { recipientId: w.people.cat, templateId: custom.id }))).toBe('400');
    await prisma.appreciationTemplate.delete({ where: { id: custom.id } });
  });

  it('the message: required without a template, plain text up to 1000 characters (the Send form’s limit), cleaned', async () => {
    expect(await code(s.give(w.people.ana, { recipientId: w.people.cat }))).toBe('400');
    expect(await code(s.give(w.people.ana, { recipientId: w.people.cat, message: ' ​ ' }))).toBe('400');
    expect(await messageOf(s.give(w.people.ana, { recipientId: w.people.cat, message: 'x'.repeat(1001) }))).toMatch(/1000 characters/);
    const r = await s.give(w.people.ana, { recipientId: w.people.cat, message: 'Well‮ done\u0007' });
    expect((await prisma.appreciation.findUniqueOrThrow({ where: { id: r.id } })).message).toBe('Well done');
  });
});

describe('limits', () => {
  it('one to the same colleague a day (any of their companies); again the next day', async () => {
    await s.give(w.people.cat, { recipientId: w.people.ana, message: 'Thanks' });
    expect(await code(s.give(w.people.cat, { recipientId: w.people.ana, message: 'Thanks again' }))).toBe('409 APPRECIATION_SAME_DAY');
    expect(await messageOf(s.give(w.people.cat, { recipientId: w.people.ana, message: 'Thanks again' }))).toMatch(/already thanked Ana Alpha \w+ today/);
    // Two at once (a double tap): one is made.
    await reset();
    const both = await Promise.all([1, 2].map(() => code(s.give(w.people.cat, { recipientId: w.people.ana, message: 'Tap' }))));
    expect(both.sort()).toEqual(['409 APPRECIATION_SAME_DAY', 'OK']);
    expect(await prisma.appreciation.count({ where: { senderId: w.people.cat } })).toBe(1);
    clock = new Date('2026-12-16T06:00:00.000Z');
    expect(await code(s.give(w.people.cat, { recipientId: w.people.ana, message: 'Thanks' }))).toBe('OK');
  });

  it('at most five in any seven days; the sixth is refused, and the first frees up after a week', async () => {
    const to = [w.people.ana, w.people.amy, w.people.ben, w.people.bob];
    for (const id of to) await s.give(w.people.cat, { recipientId: id, message: 'Thanks' }); // 15 Dec: 4
    clock = new Date('2026-12-17T06:00:00.000Z');
    expect((await s.give(w.people.cat, { recipientId: w.people.ana, message: 'Thanks' })).leftThisWeek).toBe(0); // 5
    expect(await s.giveStatus(w.people.cat)).toMatchObject({ perWeek: 5, leftThisWeek: 0 });
    expect(await code(s.give(w.people.cat, { recipientId: w.people.bob, message: 'Thanks' }))).toBe('409 APPRECIATION_WEEK_LIMIT');
    expect(await messageOf(s.give(w.people.cat, { recipientId: w.people.bob, message: 'x' }))).toMatch(/5 appreciations in the last 7 days.*22 Dec/);
    // A withdrawn one still counts (no sending again and again).
    // Seven days after the first four: room for four more.
    clock = new Date('2026-12-22T06:00:01.000Z');
    expect((await s.giveStatus(w.people.cat)).leftThisWeek).toBe(4);
    expect(await code(s.give(w.people.cat, { recipientId: w.people.bob, message: 'Thanks' }))).toBe('OK');
  });

  it('give status: what is left this week and who they already thanked today', async () => {
    await s.give(w.people.ana, { recipientId: w.people.cat, message: 'Thanks' });
    expect(await s.giveStatus(w.people.ana)).toEqual({ perWeek: 5, leftThisWeek: 4, thankedToday: [w.people.cat], nextFreeDay: null });
  });

  it('a manager’s own sends (the Appreciations page) don’t count against the colleague limits', async () => {
    await s.schedule(w.people.amy, { recipientIds: [w.people.ana], day: '2026-12-15', title: 'T', message: 'M', theme: 'ruby', icon: 'star', animation: 'none' });
    expect((await s.giveStatus(w.people.amy)).leftThisWeek).toBe(5);
    expect(await code(s.give(w.people.amy, { recipientId: w.people.ana, message: 'And from me' }))).toBe('OK');
  });
});

describe('managers see and withdraw colleague appreciations', () => {
  it('in the history marked colleague (filter too); an employee can’t see the history', async () => {
    const peer = await s.give(w.people.ana, { recipientId: w.people.cat, message: 'Thanks' });
    const { ids } = await s.schedule(w.people.amy, { recipientIds: [w.people.ana], day: '2026-12-20', title: 'T', message: 'M', theme: 'ruby', icon: 'star', animation: 'none' });
    const all = await s.list(w.people.amy, {});
    expect(all.rows.map((r) => [r.id, r.colleague])).toEqual(expect.arrayContaining([[peer.id, true], [ids[0], false]]));
    expect((await s.list(w.people.amy, { kind: 'colleague' })).rows.map((r) => r.id)).toEqual([peer.id]);
    expect((await s.list(w.people.amy, { kind: 'manager' })).rows.map((r) => r.id)).toEqual(ids);
    expect((await s.list(w.people.admin, { kind: 'colleague' })).rows.map((r) => r.id)).toEqual([peer.id]);
    expect(await code(s.list(w.people.ana, { kind: 'colleague' }))).toBe('403');
  });

  it('a manager withdraws one on its day (accepted too): gone from the colleague’s day and list, its bell notice removed, audited', async () => {
    const peer = await s.give(w.people.ana, { recipientId: w.people.cat, message: 'Unsuitable words' });
    await s.accept(w.people.cat, peer.id);
    expect(await prisma.notification.count({ where: { userId: w.people.cat, entityId: peer.id } })).toBe(0); // the test's notify doesn't store
    await prisma.notification.create({ data: { userId: w.people.cat, type: 'APPRECIATION', title: 'x', entityType: 'appreciation', entityId: peer.id } });
    audits.length = 0;
    const out = await s.cancel(w.people.amy, peer.id);
    expect(out.status).toBe('CANCELLED');
    expect((await s.me(w.people.cat)).live).toEqual([]);
    expect(await s.mine(w.people.cat)).toEqual([]);
    expect(await prisma.notification.count({ where: { userId: w.people.cat, entityId: peer.id } })).toBe(0);
    expect(audits.map((a) => a.action)).toEqual(['APPRECIATION_CANCELLED']);
    expect(notices.filter((n) => n.userId === w.people.cat && /withdrawn|cancel/i.test(n.title))).toEqual([]);
    // A second withdraw: already cancelled.
    expect(await code(s.cancel(w.people.amy, peer.id))).toBe('409');
  });

  it('a manager of another company can’t withdraw it; the sender can’t either; a manager’s own started one still can’t be cancelled', async () => {
    const peer = await s.give(w.people.ben, { recipientId: w.people.bob, message: 'Thanks' }); // company B
    expect(await code(s.cancel(w.people.amy, peer.id))).toBe('404');
    expect(await code(s.cancel(w.people.ben, peer.id))).toBe('403');
    expect(await code(s.cancel(w.people.admin, peer.id))).toBe('OK');
    const { ids } = await s.schedule(w.people.amy, { recipientIds: [w.people.ana], day: '2026-12-15', title: 'T', message: 'M', theme: 'ruby', icon: 'star', animation: 'none' });
    expect(await code(s.cancel(w.people.amy, ids[0]!))).toBe('409');
  });

  it('a colleague appreciation can’t be edited by a manager (only withdrawn)', async () => {
    const peer = await s.give(w.people.ana, { recipientId: w.people.cat, message: 'Thanks' });
    expect(await code(s.update(w.people.amy, peer.id, { title: 'Changed' }))).toBe('409');
  });
});

// 16 Dec 2026 (owner: "This is not complete"): the colleague window has the Send form's fields — title, message, icon,
// animation and colour theme (a template fills them, all still editable) — stored and shown exactly like a manager's;
// and up to five colleagues at once, each counting toward the weekly limit and the one-a-day rule, reported per person.
describe('the full window', () => {
  it('title, message, theme (a custom colour kept in lower case), icon and animation: stored and shown to the colleague', async () => {
    const r = await s.give(w.people.ana, { recipientId: w.people.cat, title: '  Site report\nhero ', message: 'Thanks, {name}!', theme: '#1E6091', icon: 'rocket', animation: 'shimmer' });
    const row = await prisma.appreciation.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ title: 'Site report hero', message: 'Thanks, {name}!', theme: '#1e6091', icon: 'rocket', animation: 'shimmer', templateId: null });
    const [live] = (await s.me(w.people.cat)).live;
    expect(live).toMatchObject({ title: 'Site report hero', theme: '#1e6091', icon: 'rocket', animation: 'shimmer', colleague: true });
    expect(live!.message).toMatch(/^Thanks, Cat Both \w+!$/);
    expect(notices[0]!.title).toBe("You've been appreciated: Site report hero");
    // The managers' history and Excel rows carry the same.
    expect((await s.list(w.people.amy, { kind: 'colleague' })).rows[0]).toMatchObject({ title: 'Site report hero', theme: '#1e6091', icon: 'rocket', animation: 'shimmer' });
  });

  it('a template fills the fields, and what was changed wins', async () => {
    const t = (await s.giveTemplates(w.people.ana)).find((x) => x.name === 'Helping Hand')!;
    const r = await s.give(w.people.ana, { recipientId: w.people.amy, templateId: t.id, title: 'Real helping hand', theme: 'emerald', animation: 'none' });
    expect(await prisma.appreciation.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ templateId: t.id, title: 'Real helping hand', message: t.message, theme: 'emerald', icon: t.icon, animation: 'none' });
  });

  it('checked like the Send form: title up to 120, a real theme, icon and animation — nothing is made', async () => {
    expect(await messageOf(s.give(w.people.ana, { recipientId: w.people.cat, title: 'x'.repeat(121), message: 'Hi' }))).toMatch(/120 characters/);
    expect(await code(s.give(w.people.ana, { recipientId: w.people.cat, title: ' ​ ', message: 'Hi' }))).toBe('OK'); // an empty title: the template's or "Thank you"
    await reset();
    for (const bad of [{ theme: 'plaid' }, { theme: '#12345' }, { theme: 'url(x)' }, { icon: 'unicorn' }, { animation: 'fireworks' }] as const) {
      expect(await code(s.give(w.people.ana, { recipientId: w.people.cat, message: 'Hi', ...(bad as object) }))).toBe('400');
    }
    expect(await prisma.appreciation.count({ where: { senderId: w.people.ana } })).toBe(0);
  });

  it('several colleagues at once: one each, the same words and look, each counts toward the week', async () => {
    const out = await s.giveMany(w.people.cat, { recipientIds: [w.people.ana, w.people.ben, w.people.bob, w.people.ben], title: 'Team win', message: 'Thank you, {name}', theme: 'amber', icon: 'trophy', animation: 'confetti' });
    expect(out.sent).toBe(3);
    expect(out.leftThisWeek).toBe(2);
    expect(out.results.map((x) => [x.recipientId, x.ok])).toEqual([[w.people.ana, true], [w.people.ben, true], [w.people.bob, true]]);
    const rows = await prisma.appreciation.findMany({ where: { senderId: w.people.cat }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((x) => [x.recipientId, x.title, x.theme, x.icon])).toEqual(expect.arrayContaining([[w.people.ana, 'Team win', 'amber', 'trophy'], [w.people.bob, 'Team win', 'amber', 'trophy']]));
    expect(new Set(rows.map((x) => x.peerKey)).size).toBe(3);
    // Each in a company both share: ana in A, ben and bob in B.
    expect(Object.fromEntries(rows.map((x) => [x.recipientId, x.companyId]))).toEqual({ [w.people.ana]: w.companies.A, [w.people.ben]: w.companies.B, [w.people.bob]: w.companies.B });
    expect(notices.map((n) => n.userId).sort()).toEqual([w.people.ana, w.people.ben, w.people.bob].sort());
  });

  it('partly sent: each person’s result in plain words (thanked today, not a colleague, themselves, the week full)', async () => {
    await s.give(w.people.cat, { recipientId: w.people.ana, message: 'Earlier' });
    const out = await s.giveMany(w.people.cat, { recipientIds: [w.people.ana, w.people.amy, w.people.gus, w.people.cat], message: 'Thanks' });
    expect(out.sent).toBe(1);
    const by = Object.fromEntries(out.results.map((x) => [x.recipientId, x]));
    expect(by[w.people.amy]).toMatchObject({ ok: true, name: 'Amy Alphaonly' });
    expect(by[w.people.ana]).toMatchObject({ ok: false, code: 'APPRECIATION_SAME_DAY' });
    expect((by[w.people.ana] as { error?: string }).error).toMatch(/already thanked Ana Alpha/);
    expect(by[w.people.gus]).toMatchObject({ ok: false, name: null }); // another company: their name isn't given out
    expect((by[w.people.cat] as { error?: string }).error).toMatch(/yourself/);
    // The week: 2 sent, 3 left — five asked for, the last two are refused.
    const more = await s.giveMany(w.people.cat, { recipientIds: [w.people.ben, w.people.bob], message: 'Thanks' });
    expect(more.sent).toBe(2);
    await prisma.appreciation.deleteMany({ where: { senderId: w.people.cat, recipientId: w.people.amy } }); // amy free again today, but the week still counts 3
    const last = await s.giveMany(w.people.cat, { recipientIds: [w.people.amy], message: 'Thanks' });
    expect(last.results[0]).toMatchObject({ ok: true });
    clock = new Date('2026-12-16T06:00:00.000Z');
    const full = await s.giveMany(w.people.cat, { recipientIds: [w.people.ana, w.people.ben], message: 'Thanks' });
    expect(full.results.map((x) => (x.ok ? 'ok' : x.code))).toEqual(['ok', 'APPRECIATION_WEEK_LIMIT']);
    expect(full.leftThisWeek).toBe(0);
  });

  it('refused as a whole before anything is made: none, more than five, a bad template or look, no message', async () => {
    expect(await code(s.giveMany(w.people.cat, { recipientIds: [], message: 'x' }))).toBe('400');
    expect(await messageOf(s.giveMany(w.people.cat, { recipientIds: ['a', 'b', 'c', 'd', 'e', 'f'], message: 'x' }))).toMatch(/at most 5 colleagues/);
    expect(await code(s.giveMany(w.people.cat, { recipientIds: [w.people.ana], message: 'x', theme: 'plaid' }))).toBe('400');
    expect(await code(s.giveMany(w.people.cat, { recipientIds: [w.people.ana] }))).toBe('400');
    expect(await code(s.giveMany(clientId, { recipientIds: [w.people.ana], message: 'x' }))).toBe('403');
    expect(await prisma.appreciation.count({ where: { senderId: w.people.cat } })).toBe(0);
  });

  it('the colleague list says the company each would be thanked in (for the real preview)', async () => {
    const list = await s.colleagues(w.people.cat);
    const by = Object.fromEntries(list.map((p) => [p.id, p.company?.name ?? '']));
    expect(by[w.people.ana]).toMatch(/^Alpha /);
    expect(by[w.people.ben]).toMatch(/^Beta /);
  });
});
