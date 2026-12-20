import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaBirthdayStore } from '../../src/modules/birthdays/prisma-birthday-store';
import { BATCH_SIZE, MAX_PAUSE_MS, createBirthdaySweep } from '../../src/modules/birthdays/birthday-sweep';
import { createPrismaJobLockStore, runExclusive } from '../../src/lib/job-lock';
import { DEFAULT_POLICY, channelsForType } from '../../src/modules/notify-policy/policy';
import type { CreateNotificationData } from '../../src/modules/notifications/notification-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Birthdays flood test (design: ~1,000 staff, no floods, no duplicates). One company of 1,000 staff; today Amal
// (department of 20, a project team, reports to a manager) and Omar celebrate, Sara keeps hers private. Two servers
// start the check at the same moment through the real job lock (`birthday-sweep`), as server.ts does; then a
// restart (a new sweep), the 15-minute catch-up later that day, and a lock that is free again (no lock held).
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'BDF');
const TAG = `BDF ${Date.now().toString(36)}`;
const DOMAIN = '@bdf.test';
const ZONE = 'Asia/Muscat';
const AT_0830 = new Date('2026-12-20T04:30:00Z'); // 08:30 in Muscat
const AT_1415 = new Date('2026-12-20T10:15:00Z'); // 14:15, the catch-up
const STAFF = 1000;
const SPREAD_MS = 3 * 60_000; // the server's default spread
const store = createPrismaBirthdayStore(prisma);
const locks = createPrismaJobLockStore(prisma);
const LEASE = 10 * 60_000;

let companyId = '';
let deptId = '';
let staff: string[] = [];
let amal = '';
let omar = '';
let sara = '';
let manager = '';
let team: string[] = [];
let dept: string[] = [];

/** One server's check: what it sent and every pause it took between batches. */
function server(now: Date) {
  const sent: CreateNotificationData[] = [];
  const pauses: number[] = [];
  const sweep = createBirthdaySweep({ store, notify: async (n) => void sent.push(n), zone: ZONE, now: () => now, sleep: async (ms) => void pauses.push(ms), spreadMs: SPREAD_MS });
  return { sent, pauses, sweep, run: () => runExclusive(locks, 'birthday-sweep', LEASE, () => now, async () => void (await sweep.run())) };
}

async function cleanAll() {
  const users = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  await prisma.birthdayGreeting.deleteMany({ where: { userId: { in: users } } });
  await prisma.reminderLog.deleteMany({ where: { OR: [{ dedupeKey: { startsWith: 'bday:2026-12-20:' } }, { dedupeKey: { startsWith: 'bday:2027-12-20:' } }] } });
  await prisma.jobLock.deleteMany({ where: { name: 'birthday-sweep' } }).catch(() => undefined);
  await prisma.companyMember.deleteMany({ where: { userId: { in: users } } });
  await w.clean();
  await prisma.user.updateMany({ where: { id: { in: users } }, data: { departmentId: null, reportsToId: null } });
  await prisma.department.deleteMany({ where: { name: { startsWith: 'BDF ' } } });
  await prisma.company.deleteMany({ where: { name: { startsWith: 'BDF ' } } });
}

beforeAll(async () => {
  await cleanAll();
  companyId = (await prisma.company.create({ data: { name: `${TAG} Contoso`, code: `BF${Date.now().toString(36).slice(-6).toUpperCase()}` } })).id;
  deptId = (await prisma.department.create({ data: { name: `${TAG} Northwind Field` } })).id;
  const stamp = Date.now().toString(36);
  await prisma.user.createMany({
    data: Array.from({ length: STAFF }, (_, i) => ({ email: `s${String(i).padStart(4, '0')}-${stamp}${DOMAIN}`, username: `bdf-${stamp}-${i}`, passwordHash: 'x', firstName: 'Staff', lastName: `Acme ${i}` })),
  });
  staff = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true }, orderBy: { email: 'asc' } })).map((u) => u.id);
  await prisma.userRole.createMany({ data: staff.map((userId) => ({ userId, roleId: 'role_builtin_employee' })) });
  await prisma.companyMember.createMany({ data: staff.map((userId) => ({ companyId, userId })) });
  [amal, omar, sara] = staff as [string, string, string];
  manager = staff[999]!;
  dept = staff.slice(0, 20); // Amal's department (Amal included)
  team = staff.slice(100, 105); // Amal's project teammates
  await prisma.user.updateMany({ where: { id: { in: dept } }, data: { departmentId: deptId } });
  await prisma.user.update({ where: { id: amal }, data: { firstName: 'Amal', lastName: 'Contoso', birthMonth: 12, birthDay: 20, reportsToId: manager } });
  await prisma.user.update({ where: { id: omar }, data: { firstName: 'Omar', lastName: 'Contoso', birthMonth: 12, birthDay: 20 } });
  await prisma.user.update({ where: { id: sara }, data: { firstName: 'Sara', lastName: 'Contoso', birthMonth: 12, birthDay: 20, birthdayShared: false } });
  await w.project(amal, [amal, ...team]);
}, 120_000);

afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});

describe('birthdays: ~1,000 staff, no floods, no duplicates', () => {
  const a = server(AT_0830);
  const b = server(AT_0830);

  it('two servers at 08:30: one runs (the lock); 3 greetings and ONE notice per recipient, close circle first', async () => {
    const started = Date.now();
    const [ranA, ranB] = await Promise.all([a.run(), b.run()]);
    const ms = Date.now() - started;
    console.log(`birthday flood: ${STAFF} staff, ${a.sent.length + b.sent.length} notices in ${ms} ms`);
    expect([ranA, ranB].filter(Boolean)).toHaveLength(1);
    const sent = [...a.sent, ...b.sent];
    const greetings = sent.filter((n) => n.type === 'BIRTHDAY_GREETING');
    expect(greetings.map((n) => n.userId).sort()).toEqual([amal, omar, sara].sort());
    const lists = sent.filter((n) => n.type !== 'BIRTHDAY_GREETING');
    // Everyone in the company gets exactly one list (Amal and Omar about each other; Sara, private, is never named).
    expect(lists).toHaveLength(STAFF);
    expect(new Set(lists.map((n) => n.userId)).size).toBe(STAFF);
    expect(lists.some((n) => /Sara/.test(`${n.title} ${n.body}`))).toBe(false);
    expect(sent).toHaveLength(STAFF + 3);
    expect(ms).toBeLessThan(60_000);
  }, 120_000);

  it('only the close circle gets a phone push (BIRTHDAYS_TEAM), the person close to them first and marked', async () => {
    const lists = [...a.sent, ...b.sent].filter((n) => n.type !== 'BIRTHDAY_GREETING');
    // Amal's department (Omar is in it too, so Amal hears about him the same way), her team and her manager.
    const circle = new Set([...dept, ...team, manager]);
    const pushed = lists.filter((n) => channelsForType({ muted: [] }, n.type, DEFAULT_POLICY)?.push);
    expect(new Set(pushed.map((n) => n.userId))).toEqual(circle);
    expect(pushed.every((n) => n.type === 'BIRTHDAYS_TEAM' && /^(Amal|Omar) Contoso \((your department|your team|reports to you)\)/.test(n.body ?? ''))).toBe(true);
    expect(lists.filter((n) => n.type === 'BIRTHDAYS')).toHaveLength(STAFF - circle.size);
    expect(channelsForType({ muted: [] }, 'BIRTHDAYS', DEFAULT_POLICY)?.push).toBe(false);
  });

  it('spread out: batches of 50 with pauses that fit the 3-minute spread', () => {
    const pauses = [...a.pauses, ...b.pauses];
    const batches = Math.ceil(STAFF / BATCH_SIZE);
    expect(pauses).toHaveLength(batches - 1);
    expect(pauses.every((p) => p > 0 && p <= MAX_PAUSE_MS)).toBe(true);
    expect(pauses.reduce((s, p) => s + p, 0)).toBeLessThanOrEqual(SPREAD_MS);
  });

  it('a restart, the catch-up later that day and a free lock send nothing again', async () => {
    const restart = server(AT_0830);
    expect(await restart.run()).toBe(true);
    const catchUp = server(AT_1415);
    expect(await catchUp.run()).toBe(true);
    const noLock = server(AT_1415);
    expect(await noLock.sweep.run()).toEqual({ greeted: 0, told: 0 });
    expect([...restart.sent, ...catchUp.sent, ...noLock.sent]).toHaveLength(0);
    expect(await prisma.birthdayGreeting.count({ where: { userId: { in: staff } } })).toBe(3);
    // One claim per (recipient, person): 1,000 − 2 colleagues told about each of Amal and Omar, and they about each other.
    expect(await prisma.reminderLog.count({ where: { dedupeKey: { startsWith: 'bday:2026-12-20:' } } })).toBe((STAFF - 2) * 2 + 2);
  }, 120_000);

  it('the company switches “Phone alert to the close circle” off: next year everyone gets the list as bell only', async () => {
    expect((await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).birthdayCirclePush).toBe(true); // the default
    await prisma.company.update({ where: { id: companyId }, data: { birthdayCirclePush: false } });
    const next = server(new Date('2027-12-20T04:30:00Z'));
    expect(await next.run()).toBe(true);
    const lists = next.sent.filter((n) => n.type !== 'BIRTHDAY_GREETING');
    expect(next.sent.filter((n) => n.type === 'BIRTHDAY_GREETING')).toHaveLength(3);
    expect(lists).toHaveLength(STAFF);
    expect(new Set(lists.map((n) => n.userId)).size).toBe(STAFF);
    expect(lists.every((n) => n.type === 'BIRTHDAYS')).toBe(true);
    expect(lists.filter((n) => channelsForType({ muted: [] }, n.type, DEFAULT_POLICY)?.push)).toHaveLength(0);
    // Still marked: the close circle still sees Amal first, in the bell.
    expect(lists.find((n) => n.userId === manager)?.body).toMatch(/^Amal Contoso \(reports to you\)/);
  }, 120_000);
});
