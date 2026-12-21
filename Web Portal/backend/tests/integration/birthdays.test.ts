import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaBirthdayStore } from '../../src/modules/birthdays/prisma-birthday-store';
import { createBirthdaySweep } from '../../src/modules/birthdays/birthday-sweep';
import { createBirthdayService } from '../../src/modules/birthdays/birthday-service';
import type { CreateNotificationData } from '../../src/modules/notifications/notification-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Birthdays (20 Dec 2026): the migration's defaults (a person made the old way has no birthday and shares it), once a
// year per person, ~1,000 staff told once each with two servers checking at the same moment, a late entry, the
// close circle across companies, and the Birthdays page's counts.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'BDI');
const TAG = `BDI ${Date.now().toString(36)}`;
const DOMAIN = '@bdi.test';
const ZONE = 'Asia/Muscat';
const NOW = new Date('2026-12-20T05:30:00Z'); // 09:30 in Muscat
const store = createPrismaBirthdayStore(prisma);
let companyA = '';
let companyB = '';
let amal = '';
let omar = '';
let outsider = '';
let mgrElsewhere = '';
let sara = '';
const STAFF = 1000;

const sweepWith = (sent: CreateNotificationData[]) =>
  createBirthdaySweep({ store, notify: async (n) => void sent.push(n), zone: ZONE, now: () => NOW, sleep: async () => undefined, spreadMs: 0 });

async function cleanAll() {
  const users = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  await prisma.notification.deleteMany({ where: { userId: { in: users } } });
  await prisma.birthdayGreeting.deleteMany({ where: { userId: { in: users } } });
  await prisma.reminderLog.deleteMany({ where: { dedupeKey: { startsWith: 'bday:2026-12-20:' } } });
  await prisma.companyMember.deleteMany({ where: { userId: { in: users } } });
  await w.clean();
  await prisma.company.deleteMany({ where: { name: { startsWith: 'BDI ' } } });
}

beforeAll(async () => {
  await cleanAll();
  // Contoso tells the whole company (the close-circle setting off); Fabrikam keeps the default (close circle only).
  companyA = (await prisma.company.create({ data: { name: `${TAG} Contoso`, code: `BA${Date.now().toString(36).slice(-6).toUpperCase()}`, birthdayCirclePush: false } })).id;
  companyB = (await prisma.company.create({ data: { name: `${TAG} Fabrikam`, code: `BB${Date.now().toString(36).slice(-6).toUpperCase()}` } })).id;
  const stamp = Date.now().toString(36);
  await prisma.user.createMany({
    data: Array.from({ length: STAFF }, (_, i) => ({ email: `s${i}-${stamp}${DOMAIN}`, username: `bdi-${stamp}-${i}`, passwordHash: 'x', firstName: 'Staff', lastName: `Acme ${i}` })),
  });
  const staff = await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true }, orderBy: { email: 'asc' } });
  await prisma.userRole.createMany({ data: staff.map((u) => ({ userId: u.id, roleId: 'role_builtin_employee' })) });
  await prisma.companyMember.createMany({ data: staff.map((u) => ({ companyId: companyA, userId: u.id })) });
  amal = staff[0]!.id;
  omar = staff[1]!.id;
  sara = staff[2]!.id;
  await prisma.user.update({ where: { id: amal }, data: { firstName: 'Amal', lastName: 'Contoso', birthMonth: 12, birthDay: 20 } });
  await prisma.user.update({ where: { id: omar }, data: { firstName: 'Omar', lastName: 'Contoso', birthMonth: 12, birthDay: 20, birthYear: 1990 } });
  // Someone in another company who works with Amal on a project, and a Fabrikam manager Amal reports to.
  outsider = (await prisma.user.create({ data: { email: `out-${stamp}${DOMAIN}`, username: `bdi-${stamp}-out`, passwordHash: 'x', firstName: 'Nora', lastName: 'Fabrikam', roles: { create: [{ roleId: 'role_builtin_employee' }] }, companies: { create: [{ companyId: companyB }] } } })).id;
  mgrElsewhere = (await prisma.user.create({ data: { email: `mgr-${stamp}${DOMAIN}`, username: `bdi-${stamp}-mgr`, passwordHash: 'x', firstName: 'Hadi', lastName: 'Fabrikam', roles: { create: [{ roleId: 'role_builtin_employee' }] }, companies: { create: [{ companyId: companyB }] } } })).id;
  await prisma.user.update({ where: { id: amal }, data: { reportsToId: mgrElsewhere } });
  await w.project(amal, [amal, outsider]);
});

afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});

describe('birthdays on the database', () => {
  it('a person made the old way (as v1.47.1 does) has no birthday and shares it once they add one', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: sara } });
    expect(u).toMatchObject({ birthMonth: null, birthDay: null, birthYear: null, birthdayShared: true });
  });

  it('two servers checking at the same moment: each person greeted once, each colleague told once, in one notice', async () => {
    const a: CreateNotificationData[] = [];
    const b: CreateNotificationData[] = [];
    const [ra, rb] = await Promise.all([sweepWith(a).run(), sweepWith(b).run()]);
    expect(ra.greeted + rb.greeted).toBe(2);
    const all = [...a, ...b];
    const greetings = all.filter((n) => n.type === 'BIRTHDAY_GREETING');
    expect(greetings.map((n) => n.userId).sort()).toEqual([amal, omar].sort());
    const lists = all.filter((n) => n.type !== 'BIRTHDAY_GREETING');
    // Every key told once, whichever server won it.
    const told = new Map<string, number>();
    for (const n of lists) for (const name of n.body!.split(' · ')) told.set(`${n.userId}:${name.replace(/ \(.*\)$/, '')}`, (told.get(`${n.userId}:${name.replace(/ \(.*\)$/, '')}`) ?? 0) + 1);
    expect([...told.values()].every((c) => c === 1)).toBe(true);
    // The 998 other Contoso staff are told about both; Amal and Omar about each other; Nora and Hadi about Amal only.
    expect(await prisma.reminderLog.count({ where: { dedupeKey: { startsWith: 'bday:2026-12-20:' } } })).toBe(998 * 2 + 2 + 2);
    const nora = lists.filter((n) => n.userId === outsider);
    expect(nora).toHaveLength(1);
    expect(nora[0]).toMatchObject({ type: 'BIRTHDAYS_TEAM', body: 'Amal Contoso (your team)' });
    expect(lists.filter((n) => n.userId === mgrElsewhere)[0]).toMatchObject({ body: 'Amal Contoso (reports to you)' });
    const rows = await prisma.birthdayGreeting.findMany({ where: { userId: { in: [amal, omar] } }, orderBy: { userId: 'asc' } });
    expect(rows.map((r) => r.day)).toEqual(['2026-12-20', '2026-12-20']);
    expect(rows.find((r) => r.userId === amal)!.toldCount).toBe(998 + 1 + 2);
  }, 120_000);

  it('the hourly catch-up says nothing again; a birthday entered late is told by itself', async () => {
    const again: CreateNotificationData[] = [];
    expect(await sweepWith(again).run()).toEqual({ greeted: 0, told: 0 });
    await prisma.user.update({ where: { id: sara }, data: { birthMonth: 12, birthDay: 20 } });
    const late: CreateNotificationData[] = [];
    expect(await sweepWith(late).run()).toMatchObject({ greeted: 1 });
    const lists = late.filter((n) => n.type !== 'BIRTHDAY_GREETING');
    const s = await prisma.user.findUniqueOrThrow({ where: { id: sara } });
    expect(lists.every((n) => n.body === `${s.firstName} ${s.lastName}`)).toBe(true);
    expect(lists).toHaveLength(STAFF - 1);
  }, 120_000);

  it('the Birthdays page: a company Manager of another company is refused; counts for administrators', async () => {
    const service = createBirthdayService({ store, data: store, zone: ZONE, now: () => NOW });
    const page = await service.manage({ id: 'admin', roles: ['ADMIN'] }, companyA);
    expect(page.counts).toMatchObject({ people: STAFF, withBirthday: 3, missing: STAFF - 3 });
    expect(page.sent.map((s) => s.id).sort()).toEqual([amal, omar, sara].sort());
    expect(page.upcoming.filter((u) => u.today)).toHaveLength(3);
    await expect(service.manage({ id: outsider, roles: ['EMPLOYEE'] }, null)).rejects.toMatchObject({ status: 403 });
    // The year stays the person's: Omar's own view has it, the card for a colleague does not.
    expect((await service.mine({ id: omar, roles: ['EMPLOYEE'] })).year).toBe(1990);
    expect(await service.cardExtra({ id: amal, roles: ['EMPLOYEE'] }, omar)).toEqual({ birthday: { month: 12, day: 20, shared: true } });
  }, 60_000);

  it('once a year: the unique (person, year) refuses a second greeting row', async () => {
    await expect(prisma.birthdayGreeting.create({ data: { userId: amal, year: 2026, day: '2026-12-20' } })).rejects.toMatchObject({ code: 'P2002' });
  });
});
