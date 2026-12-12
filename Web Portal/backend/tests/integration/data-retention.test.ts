import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { pruneByDataPolicy, DATA_KEEPING } from '../../src/modules/data-policy/retention';

// Data policy (owner, 12 Dec 2026): the daily clean-up on a real database (TEST_DATABASE_URL, migrations applied).
// Only this file's people (emails ending in @keep-dev.test) and rows are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const DOMAIN = '@keep-dev.test';
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2028-06-01T08:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

async function person(name: string) {
  return prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `keep-dev-${name}`, passwordHash: 'x', firstName: name, lastName: 'Acme' } });
}
async function clean() {
  const people = await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } });
  const ids = people.map((p) => p.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { module: 'keep-dev' }] } });
  await prisma.emailLog.deleteMany({ where: { toAddress: { endsWith: DOMAIN } } });
  await prisma.smsMessage.deleteMany({ where: { dedupeKey: { startsWith: 'keep-dev:' } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
const audit = (createdAt: Date) => prisma.auditLog.create({ data: { module: 'keep-dev', action: 'keep-dev.test', createdAt } });
const email = (createdAt: Date, status: 'SENT' | 'FAILED' = 'SENT') =>
  prisma.emailLog.create({ data: { toAddress: `log${DOMAIN}`, template: 'mention', subject: 'Contoso', status, createdAt } });
const notice = (userId: string, createdAt: Date, readAt: Date | null) => prisma.notification.create({ data: { userId, type: 'TASK_COMMENT', title: 'Fabrikam', createdAt, readAt } });
const has = async (model: 'auditLog' | 'emailLog' | 'notification', id: string) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((await (prisma[model] as any).count({ where: { id } })) as number) === 1;

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('the daily data clean-up (docs/DATA-POLICY.md)', () => {
  it('keeps audit log entries for 1 year', async () => {
    const old = await audit(ago(366));
    const young = await audit(ago(364));
    const r = await pruneByDataPolicy(prisma, NOW);
    expect(r.auditLogs).toBeGreaterThanOrEqual(1);
    expect(await has('auditLog', old.id)).toBe(false);
    expect(await has('auditLog', young.id)).toBe(true);
  });

  it('keeps email log entries for 90 days', async () => {
    const old = await email(ago(91));
    const oldFailed = await email(ago(120), 'FAILED');
    const young = await email(ago(89));
    const r = await pruneByDataPolicy(prisma, NOW);
    expect(r.emailLogs).toBeGreaterThanOrEqual(2);
    expect(await has('emailLog', old.id)).toBe(false);
    expect(await has('emailLog', oldFailed.id)).toBe(false);
    expect(await has('emailLog', young.id)).toBe(true);
  });

  it('removes read notifications after 90 days and unread ones after 180 days', async () => {
    const ada = await person('ada');
    const readOld = await notice(ada.id, ago(91), ago(80));
    const readYoung = await notice(ada.id, ago(89), ago(88));
    const unreadMiddle = await notice(ada.id, ago(150), null);
    const unreadOld = await notice(ada.id, ago(181), null);
    const r = await pruneByDataPolicy(prisma, NOW);
    expect(r.notifications).toBeGreaterThanOrEqual(2);
    expect(await has('notification', readOld.id)).toBe(false);
    expect(await has('notification', unreadOld.id)).toBe(false);
    expect(await has('notification', readYoung.id)).toBe(true);
    expect(await has('notification', unreadMiddle.id)).toBe(true);
  });

  it('works in batches (here of 2) until nothing old is left', async () => {
    const rows = [];
    for (let i = 0; i < 5; i++) rows.push(await audit(ago(400 + i)));
    const r = await pruneByDataPolicy(prisma, NOW, 2);
    expect(r.auditLogs).toBeGreaterThanOrEqual(5);
    for (const row of rows) expect(await has('auditLog', row.id)).toBe(false);
  });

  it('leaves SMS records alone, however old (the owner keeps them)', async () => {
    const sms = await prisma.smsMessage.create({
      data: { dedupeKey: 'keep-dev:1', kind: 'TEST', phone: '+96890000000', text: 'Northwind', status: 'SENT', nextAttemptAt: ago(900), createdAt: ago(900) },
    });
    await pruneByDataPolicy(prisma, NOW);
    expect(await prisma.smsMessage.count({ where: { id: sms.id } })).toBe(1);
  });

  it('says how long each kind is kept, in the words System Settings shows', () => {
    expect(DATA_KEEPING).toMatchObject({ auditLogDays: 365, emailLogDays: 90, readNotificationDays: 90, unreadNotificationDays: 180 });
  });
});
