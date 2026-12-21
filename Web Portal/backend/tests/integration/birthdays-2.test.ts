import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { createPrismaBirthdayStore } from '../../src/modules/birthdays/prisma-birthday-store';
import { createBirthdaySweep } from '../../src/modules/birthdays/birthday-sweep';
import { createBirthdayService } from '../../src/modules/birthdays/birthday-service';
import { createBirthdayAdminService } from '../../src/modules/birthdays/birthday-admin-service';
import { createNotificationService } from '../../src/modules/notifications/notification-service';
import { createPrismaNotificationRepository } from '../../src/modules/notifications/prisma-notification-repository';
import { createPrismaDataExporter } from '../../src/modules/users/data-export';
import { pruneByDataPolicy } from '../../src/modules/data-policy/retention';
import { createPrismaHoldStore } from '../../src/modules/notify-policy/holds';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Birthday improvements (21 Dec 2026): company and department choices, two servers and several administrators at once,
// "Ask for it" once in 7 days, wordings, the history per recipient (with what waited for quiet hours), and what is
// kept, exported and removed.
const prisma = testPrisma();
const TAG = `BD2 ${Date.now().toString(36)}`;
const DOMAIN = '@bd2.test';
const ZONE = 'Asia/Muscat';
const NOW = new Date('2031-03-11T05:30:00Z'); // 09:30 in Muscat
const DAY = '2031-03-11';
const store = createPrismaBirthdayStore(prisma);
const id: Record<string, string> = {};
const EMPLOYEE = 'role_builtin_employee';

const notices = createNotificationService({ notifications: createPrismaNotificationRepository(prisma), push: { sendToUser: async () => 0 } });
const audits: { userId: string; ip: string | null; module: string; action: string; entityId: string | null; oldValue?: unknown; newValue?: unknown }[] = [];
const admin = (now = NOW) =>
  createBirthdayAdminService({
    store,
    data: store,
    zone: ZONE,
    now: () => now,
    notify: (n, o) => notices.notify(n, o),
    audit: async (e) => {
      audits.push(e);
      await prisma.auditLog.create({ data: { userId: e.userId, action: e.action, module: e.module, entityId: e.entityId, newValue: (e.newValue ?? undefined) as never } });
    },
    emailHtml: async () => '',
    langOf: async () => 'en',
  });
const sweep = (now = NOW) => createBirthdaySweep({ store, notify: (n, o) => notices.notify(n, o), zone: ZONE, now: () => now, sleep: async () => undefined, spreadMs: 0 });
const ADMIN = () => ({ id: id.adam!, roles: ['ADMIN'] });

async function clean() {
  const users = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { userId: { in: users } } });
  await prisma.reminderLog.deleteMany({ where: { dedupeKey: { startsWith: 'bday:2031-' } } });
  await prisma.user.updateMany({ where: { id: { in: users } }, data: { reportsToId: null, departmentId: null } });
  await prisma.companyMember.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { name: { startsWith: 'BD2 ' } } });
  await prisma.company.deleteMany({ where: { name: { startsWith: 'BD2 ' } } });
}

async function make(key: string, companies: string[], data: Record<string, unknown> = {}, roleId = EMPLOYEE) {
  const u = await prisma.user.create({
    data: { email: `${key}-${Date.now().toString(36)}${DOMAIN}`, username: `bd2-${key}-${Date.now().toString(36)}`, passwordHash: 'x', firstName: key[0]!.toUpperCase() + key.slice(1), lastName: 'Acme', roles: { create: [{ roleId }] }, companies: { create: companies.map((c) => ({ companyId: id[c]! })) }, ...data } as never,
  });
  id[key] = u.id;
}

beforeAll(async () => {
  await clean();
  for (const [key, name] of [['contoso', 'Contoso'], ['fabrikam', 'Fabrikam']] as const) id[key] = (await prisma.company.create({ data: { name: `${TAG} ${name}`, code: `D${key[0]!.toUpperCase()}${Date.now().toString(36).slice(-6).toUpperCase()}` } })).id;
  id.eng = (await prisma.department.create({ data: { name: `${TAG} Engineering` } })).id;
  await make('adam', []);
  await make('boss', ['contoso']);
  // Amal: both companies, Engineering, reports to Boss. Omar: Contoso, in Engineering. Zaid and Hana: one company each.
  await make('amal', ['contoso', 'fabrikam'], { birthMonth: 3, birthDay: 11, birthYear: 1990, reportsToId: id.boss, departmentId: id.eng });
  await make('omar', ['contoso'], { departmentId: id.eng });
  await make('zaid', ['contoso']);
  await make('hana', ['fabrikam']);
  await make('shy', ['contoso'], { birthMonth: 3, birthDay: 11, birthdayShared: false });
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

const toldAbout = async (who: string) => (await prisma.birthdayNotice.findMany({ where: { userId: id[who]!, recipientId: { not: id[who]! } }, select: { recipientId: true } })).map((r) => Object.keys(id).find((k) => id[k] === r.recipientId)!).sort();

describe('birthday improvements on the database', () => {
  it('the migration’s defaults: close circle only, phone and email on, no card; departments follow; nobody declined', async () => {
    expect(await prisma.company.findUniqueOrThrow({ where: { id: id.contoso! } })).toMatchObject({ birthdayCirclePush: true, birthdayPhone: true, birthdayEmail: true, birthdayCard: false });
    expect((await prisma.department.findUniqueOrThrow({ where: { id: id.eng! } })).birthdayCircle).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: id.zaid! } })).birthdayDeclined).toBe(false);
  });

  it('“Ask for it” pressed by three administrators at once: one bell notice each, then not again for 7 days', async () => {
    const press = await Promise.all(Array.from({ length: 3 }, () => admin().ask(ADMIN(), [id.zaid!, id.hana!, id.amal!])));
    expect(press.reduce((n, r) => n + r.asked, 0)).toBe(2);
    expect(await prisma.notification.count({ where: { type: 'BIRTHDAY_ASK', userId: { in: [id.zaid!, id.hana!] } } })).toBe(2);
    expect(await prisma.notification.count({ where: { type: 'BIRTHDAY_ASK', userId: id.amal! } })).toBe(0);
    expect((await admin(new Date(NOW.getTime() + 6.9 * 86_400_000)).ask(ADMIN(), [id.zaid!])).skipped).toEqual([{ id: id.zaid, reason: 'recent' }]);
    const later = await Promise.all(Array.from({ length: 3 }, () => admin(new Date(NOW.getTime() + 7 * 86_400_000)).ask(ADMIN(), [id.zaid!])));
    expect(later.reduce((n, r) => n + r.asked, 0)).toBe(1);
    expect(await prisma.birthdayAsk.findUniqueOrThrow({ where: { userId: id.zaid! } })).toMatchObject({ times: 2, askedById: id.adam });
  });

  it('“Prefers not to say” leaves the missing list and is never asked; adding a birthday ends it', async () => {
    const service = createBirthdayService({ store, data: store, zone: ZONE, now: () => NOW });
    await admin().setDeclined(ADMIN(), id.hana!, true);
    const page = await service.manage(ADMIN(), id.fabrikam!, 90);
    expect(page.missing).toEqual([]);
    expect(page.declined).toEqual([expect.objectContaining({ id: id.hana })]);
    await expect(admin().setDeclined(ADMIN(), id.amal!, true)).rejects.toMatchObject({ status: 400 });
    await service.setForUser(ADMIN(), id.hana!, { month: 5, day: 6 });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: id.hana! } })).toMatchObject({ birthMonth: 5, birthdayDeclined: false });
    await service.setForUser(ADMIN(), id.hana!, { month: null, day: null });
    expect((await service.manage(ADMIN(), id.fabrikam!, 90)).missing).toHaveLength(1);
  });

  it('two servers at the same moment, Fabrikam telling everyone and Contoso only the close circle: each told once', async () => {
    await admin().setCompany(ADMIN(), id.fabrikam!, { circlePush: false });
    await admin().addWording(ADMIN(), id.contoso!, { titleEn: 'Cheers {name}', bodyEn: 'From <b>{company}</b>' });
    await prisma.user.update({ where: { id: id.amal! }, data: { primaryCompanyId: id.contoso! } });
    const runs = await Promise.all([sweep().run(), sweep().run()]);
    expect(runs.reduce((n, r) => n + r.greeted, 0)).toBe(2); // Amal and Shy
    expect(await toldAbout('amal')).toEqual(['boss', 'hana', 'omar']); // not Zaid (Contoso, not close)
    expect(await toldAbout('shy')).toEqual([]);
    const greeting = await prisma.notification.findFirstOrThrow({ where: { userId: id.amal!, type: 'BIRTHDAY_GREETING' } });
    expect(greeting).toMatchObject({ title: 'Cheers Amal', body: `From <b>${TAG} Contoso</b>` });
    expect((await prisma.birthdayGreeting.findUniqueOrThrow({ where: { userId_year: { userId: id.amal!, year: 2031 } } })).toldCount).toBe(3);
    const types = await prisma.notification.findMany({ where: { userId: { in: [id.boss!, id.hana!] }, entityType: 'birthdays' }, select: { userId: true, type: true } });
    expect(types).toHaveLength(2);
    expect(types.find((t) => t.userId === id.hana)?.type).toBe('BIRTHDAYS');
  });

  it('the department’s choice wins for its people, and tells only those not told yet', async () => {
    await admin().setDepartment(ADMIN(), id.eng!, false);
    await sweep().run();
    expect(await toldAbout('amal')).toEqual(['boss', 'hana', 'omar', 'shy', 'zaid']); // Shy hears about others; nobody hears about Shy
    await admin().setDepartment(ADMIN(), id.eng!, null);
    await sweep().run();
    expect(await prisma.birthdayNotice.count({ where: { userId: id.amal!, year: 2031 } })).toBe(6); // with her own greeting
  });

  it('the history by name; a phone alert that waited is written down once it went or was dropped', async () => {
    const h = await admin().history(ADMIN(), id.contoso!, 2031);
    expect(h.rows.map((r) => [r.id, r.toldCount, r.recipients])).toEqual(expect.arrayContaining([[id.amal, 5, 5], [id.shy, 0, 0]]));
    expect(h.years).toContain(2031);
    const row = await prisma.birthdayNotice.findFirstOrThrow({ where: { userId: id.amal!, recipientId: id.boss! } });
    expect(row).toMatchObject({ mark: 'reportsToYou', bell: 'SENT', push: 'NONE', email: null });
    const holds = createPrismaHoldStore(prisma);
    const one = async (recipient: string, outcome: 'SENT' | 'DROPPED') => {
      const n = await prisma.birthdayNotice.findFirstOrThrow({ where: { userId: id.amal!, recipientId: id[recipient]! } });
      await prisma.birthdayNotice.update({ where: { id: n.id }, data: { push: 'HELD', sentAt: NOW } });
      await holds.add({ userId: id[recipient]!, notificationId: n.notificationId!, channel: 'PUSH', type: 'BIRTHDAYS_TEAM', title: 'x', body: null, entityType: null, entityId: null, releaseAt: NOW, expiresAt: null } as never);
      await store.settleHeld!(NOW);
      expect((await prisma.birthdayNotice.findUniqueOrThrow({ where: { id: n.id } })).push).toBe('HELD'); // still waiting
      const mine = await prisma.notificationHold.findMany({ where: { userId: id[recipient]! } });
      await holds.finish(mine.map((m) => m.id), outcome, NOW);
    };
    await one('boss', 'SENT');
    await one('omar', 'DROPPED');
    await store.settleHeld!(NOW);
    const r = await admin().recipients(ADMIN(), null, id.amal!, 2031);
    expect(Object.fromEntries(r.recipients.map((x) => [x.name, x.push]))).toMatchObject({ 'Boss Acme': 'SENT', 'Omar Acme': 'LATE' });
    await prisma.notificationHold.deleteMany({ where: { userId: { in: [id.boss!, id.omar!] } } });
  });

  it('the activity lists every change with its company or department', async () => {
    const a = await admin().activity(ADMIN(), 1);
    expect(a.rows.slice(0, 3).map((r) => [r.action, r.about])).toEqual([['department.birthday_circle', `${TAG} Engineering`], ['department.birthday_circle', `${TAG} Engineering`], ['birthday.wording.add', `${TAG} Contoso`]]);
  });

  it('“Download my data” has their greetings and whose birthdays they were told about', async () => {
    const out = (await createPrismaDataExporter(prisma)(id.amal!))!;
    expect(out.birthdays.greetings).toEqual([expect.objectContaining({ year: 2031, day: DAY, toldCount: 5, bell: 'SENT' })]);
    expect((await createPrismaDataExporter(prisma)(id.zaid!))!.birthdays).toMatchObject({ lastAsked: expect.any(Date), toldAbout: [expect.objectContaining({ name: 'Amal Acme' })] });
  });

  it('after 12 months the names go and the number stays; deleting a wording’s company takes the wording', async () => {
    await prisma.birthdayNotice.updateMany({ where: { userId: id.amal! }, data: { sentAt: new Date(Date.now() - 366 * 86_400_000) } });
    const gone = await pruneByDataPolicy(prisma, new Date());
    expect(gone.birthdayNotices).toBe(6);
    const h = await admin().history(ADMIN(), id.contoso!, 2031);
    expect(h.rows.find((r) => r.id === id.amal)).toMatchObject({ toldCount: 5, recipients: 0, greeting: null });
  });
});
