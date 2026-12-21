import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testPrisma } from './test-prisma';
import { createPrismaProfileSetupStore } from '../../src/modules/profile-setup/prisma-profile-setup-store';
import { createProfileSetupService } from '../../src/modules/profile-setup/profile-setup-service';
import { createProfileSweep } from '../../src/modules/profile-setup/profile-setup-sweep';
import { createPrismaUserRepository } from '../../src/modules/users/prisma-user-repository';
import { DEFAULT_POLICY } from '../../src/modules/notify-policy/policy';
import type { DeliveryContext } from '../../src/modules/notify-policy/delivery';
import type { CreateNotificationData } from '../../src/modules/notifications/notification-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Complete your profile (21 Dec 2026): who the migration marks as "already here", the window once with two tabs, a
// designation only while it is empty (two at once), suggestions from one's own companies, and one reminder a person
// with two servers checking at once.
const prisma = testPrisma();
const store = createPrismaProfileSetupStore(prisma);
const service = createProfileSetupService({ store });
const DOMAIN = '@psi.test';
const ZONE = 'Asia/Muscat';
const stamp = Date.now().toString(36);
const at = (day: string, hhmm = '08:15') => new Date(`${day}T${hhmm}:00+04:00`);
let n = 0;

async function person(over: Record<string, unknown> = {}, role = 'role_builtin_employee', companyId?: string): Promise<string> {
  n += 1;
  const u = await prisma.user.create({
    data: { email: `p${n}-${stamp}${DOMAIN}`, username: `psi-${stamp}-${n}`, passwordHash: 'x', firstName: 'Amal', lastName: 'Contoso', roles: { create: [{ roleId: role }] }, ...(companyId ? { companies: { create: [{ companyId }] } } : {}), ...over },
  });
  return u.id;
}
async function clean() {
  const ids = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  for (const id of ids) await prisma.reminderLog.deleteMany({ where: { dedupeKey: { startsWith: `np:profile:${id}:` } } });
  await prisma.companyMember.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.company.deleteMany({ where: { name: { startsWith: 'PSI ' } } });
}
/** The migration's own INSERT … SELECT, run again for this file's people. */
async function runBackfill() {
  const sql = readFileSync('prisma/migrations/20261229700000_profile_setup/migration.sql', 'utf8');
  const insert = sql.slice(sql.indexOf('INSERT INTO'));
  await prisma.$executeRawUnsafe(insert.slice(0, insert.lastIndexOf(';')).replace(/WHERE/, 'WHERE u.`email` LIKE \'%@psi.test\' AND (') + ')');
}

beforeAll(clean);
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('the update itself', () => {
  it('everyone who has ever signed in is “already here” (never gets the window); people who haven’t still will', async () => {
    const signedIn = await person({ lastLoginAt: new Date('2026-12-01T08:00:00Z') });
    const seen = await person({ lastActiveAt: new Date('2026-11-01T08:00:00Z') });
    const toured = await person({ tourDoneAt: new Date('2026-11-01T08:00:00Z') });
    const invited = await person();
    await runBackfill();
    for (const id of [signedIn, seen, toured]) expect((await service.mine(id))!.guideDue, id).toBe(false);
    expect((await service.mine(invited))!.guideDue).toBe(true);
    const row = await prisma.profileSetup.findUniqueOrThrow({ where: { userId: signedIn } });
    // Stored in UTC, like every other date: the update's own moment, and no reminder counted.
    expect(Math.abs(row.startedAt.getTime() - Date.now())).toBeLessThan(5 * 60_000);
    expect(row).toMatchObject({ lastReminderAt: null, reminders: 0 });
  });
});

describe('the window and the details', () => {
  it('two tabs at once: one opens the window; never again', async () => {
    const id = await person({ lastLoginAt: new Date() });
    const answers = await Promise.all(Array.from({ length: 6 }, () => service.shown(id)));
    expect(answers.filter((a) => a.open)).toHaveLength(1);
    expect(await service.shown(id)).toEqual({ open: false });
    expect((await service.mine(id))!.guideDue).toBe(false);
  });
  it('the same after the sweep has already given them a row', async () => {
    const id = await person({ lastLoginAt: new Date() });
    await store.adopt(new Date());
    const answers = await Promise.all(Array.from({ length: 6 }, () => service.shown(id)));
    expect(answers.filter((a) => a.open)).toHaveLength(1);
  });
  it('a designation: of several typed at once one is saved; one an administrator set is never overwritten', async () => {
    const id = await person({ jobTitle: '' });
    const results = await Promise.allSettled(['Engineer', 'Director', 'Chairman'].map((d) => service.setDesignation(id, d, null)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const kept = (await prisma.user.findUniqueOrThrow({ where: { id } })).jobTitle;
    await expect(service.setDesignation(id, 'Someone else', null)).rejects.toThrow('Ask an administrator to change it');
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).jobTitle).toBe(kept);
  });
  it('“Prefers not to say” only while no birthday is saved', async () => {
    const id = await person();
    expect((await service.setBirthdayDeclined(id, true, null)).missing).not.toContain('birthday');
    await prisma.user.update({ where: { id }, data: { birthMonth: 3, birthDay: 4, birthdayDeclined: false } });
    await expect(service.setBirthdayDeclined(id, true, null)).rejects.toThrow('Your birthday is saved');
  });
  it('clients are never asked; designations are suggested from one’s own companies only, words alone, A–Z', async () => {
    const a = await prisma.company.create({ data: { name: `PSI Contoso ${stamp}${n}`, code: `PA${stamp.slice(-5)}${n}`.toUpperCase().slice(0, 10) } });
    const b = await prisma.company.create({ data: { name: `PSI Fabrikam ${stamp}${n}`, code: `PB${stamp.slice(-5)}${n}`.toUpperCase().slice(0, 10) } });
    const me = await person({}, 'role_builtin_employee', a.id);
    await person({ jobTitle: 'Site Engineer' }, 'role_builtin_employee', a.id);
    await person({ jobTitle: 'Site Engineer' }, 'role_builtin_employee', a.id);
    await person({ jobTitle: 'Accountant' }, 'role_builtin_employee', a.id);
    await person({ jobTitle: 'PSI secret role' }, 'role_builtin_employee', b.id);
    expect(await store.designations({ memberId: me })).toEqual(['Accountant', 'Site Engineer']);
    expect(await store.designations({ companyIds: [b.id] })).toEqual(['PSI secret role']);
    const role = await prisma.role.findFirst({ where: { name: 'CLIENT' } });
    if (role) expect(await service.mine(await person({ organisation: 'Northwind' }, role.id))).toBeNull();
    // Nobody without a company borrows everyone's.
    expect(await store.designations({ memberId: await person() })).toEqual([]);
  });
  it('User Management: what is missing by name only, no private value', async () => {
    const id = await person({ smsPhone: '+96891234567', birthMonth: 3, birthDay: 4 });
    const u = (await createPrismaUserRepository(prisma).list()).find((x) => x.id === id)!;
    expect(u.profileMissing).toEqual(['designation', 'photo']);
    expect(JSON.stringify(u)).not.toContain('91234567');
    expect(u).not.toHaveProperty('birthMonth');
  });
});

describe('the reminder check', () => {
  const sweepAt = (when: Date, sent: CreateNotificationData[]) =>
    createProfileSweep({
      store,
      zone: ZONE,
      now: () => when,
      sleep: async () => undefined,
      spreadMs: 0,
      person: async (_id, now) => ({
        prefs: { muted: [] },
        ctx: { now, policy: DEFAULT_POLICY, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: ZONE, personZone: ZONE } as DeliveryContext,
      }),
      notify: async (x) => (sent.push(x), { id: 'n' }),
    });
  const mine = (sent: CreateNotificationData[], id: string) => sent.filter((s) => s.userId === id);

  it('two servers at once: one notice a person; nothing again until 7 days later; nothing once complete', async () => {
    const id = await person({ lastLoginAt: at('2026-12-20') });
    const done = await person({ lastLoginAt: at('2026-12-20'), jobTitle: 'Engineer', smsPhone: '+96891234567', avatarUrl: '/a.png', birthdayDeclined: true });
    const sent: CreateNotificationData[] = [];
    await sweepAt(at('2026-12-20'), sent).run();
    expect(mine(sent, id)).toHaveLength(0); // nothing on the first day
    expect((await prisma.profileSetup.findUniqueOrThrow({ where: { userId: done } })).guideShownAt).not.toBeNull();
    await Promise.all([sweepAt(at('2026-12-23'), sent).run(), sweepAt(at('2026-12-23'), sent).run()]);
    expect(mine(sent, id)).toHaveLength(1);
    expect(mine(sent, id)[0]).toMatchObject({ type: 'PROFILE_REMINDER', body: 'Still missing: your designation, mobile number, profile photo and birthday. It takes about a minute.' });
    await sweepAt(at('2026-12-24'), sent).run();
    expect(mine(sent, id)).toHaveLength(1);
    await sweepAt(at('2026-12-30'), sent).run();
    expect(mine(sent, id)).toHaveLength(2);
    expect(await prisma.profileSetup.findUniqueOrThrow({ where: { userId: id } })).toMatchObject({ reminders: 2 });
    expect(mine(sent, done)).toHaveLength(0);
  });
});
