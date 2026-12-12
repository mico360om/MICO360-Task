import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaSmsStore } from '../../src/modules/sms/prisma-sms-store';
import { createPrismaSmsFacts } from '../../src/modules/sms/prisma-sms-facts';
import { createSmsService } from '../../src/modules/sms/sms-service';
import { createSmsConfig, DEFAULT_SMS_REMINDERS, SMS_COUNTRIES_KEY } from '../../src/modules/sms/sms-config';
import { prismaSettingKeyValue } from '../../src/modules/backups/drive-connection';
import { createSecretBox } from '../../src/modules/settings/secret-box';
import type { GatewayClient } from '../../src/modules/sms/gateway-client';
import type { NotificationPolicy } from '../../src/modules/notify-policy/policy';

// SMS alerts (11 Dec 2026): the outbox on a real database (TEST_DATABASE_URL, migrations applied) — run on MySQL 8 and
// MariaDB 11.8. Only this file's people (@sms-db.test) and project (SMSDB…) are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const TZ = 'Asia/Muscat';
const store = createPrismaSmsStore(prisma);

async function clean() {
  const tasks = await prisma.task.findMany({ where: { project: { code: { startsWith: 'SMSDB' } } }, select: { id: true } });
  await prisma.smsMessage.deleteMany({ where: { OR: [{ taskId: { in: tasks.map((t) => t.id) } }, { dedupeKey: { startsWith: 'smsdb:' } }] } });
  await prisma.activity.deleteMany({ where: { taskId: { in: tasks.map((t) => t.id) } } });
  await prisma.task.deleteMany({ where: { project: { code: { startsWith: 'SMSDB' } } } });
  await prisma.kanbanColumn.deleteMany({ where: { project: { code: { startsWith: 'SMSDB' } } } });
  await prisma.project.deleteMany({ where: { code: { startsWith: 'SMSDB' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@sms-db.test' } } });
}
beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

const person = (name: string, extra: { smsPhone?: string | null; smsUrgent?: boolean; status?: 'ACTIVE' | 'INACTIVE' } = {}) =>
  prisma.user.create({ data: { email: `${name}@sms-db.test`, username: `smsdb-${name}`, passwordHash: 'x', firstName: name, lastName: 'T', smsPhone: '+96891234567', smsUrgent: true, ...extra } });

async function world() {
  const boss = await person('boss', { smsPhone: null, smsUrgent: false });
  const ada = await person('ada');
  const p = await prisma.project.create({ data: { code: 'SMSDB', name: 'SMS outbox', createdById: boss.id } });
  const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
  const done = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'Done', category: 'DONE', position: 1 } });
  return { boss, ada, p, todo, done };
}

function service(now: () => Date, sent: string[], delayMs = 0, allowed: string[] = ['OM']) {
  const gateway: GatewayClient = {
    health: async () => ({ ok: true, online: true, lastSeen: null, reason: null }),
    send: async (_c, m) => {
      sent.push(m.id);
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      return { ok: true, state: 'Pending' };
    },
    status: async () => ({ ok: true, state: 'Processed', error: null }),
    listWebhooks: async () => ({ ok: true, hooks: [] }),
    registerWebhook: async () => ({ ok: true, id: 'w' }),
  };
  const policy = { quietHours: { mode: 'custom', start: '00:00', end: '00:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
  return createSmsService({
    store,
    facts: createPrismaSmsFacts({ prisma, timeZone: TZ, workdayEnd: async () => '17:00' }),
    config: { isOn: async () => true, gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }), reminders: async () => DEFAULT_SMS_REMINDERS, allowedCountries: async () => allowed },
    gateway,
    person: async (_u, at) => ({ prefs: { muted: [], quietHours: { mode: 'off', start: '22:00', end: '07:00', daysOff: false } }, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
    timeZone: TZ,
    appUrl: 'https://task.example.com',
    now,
  });
}

describe('SMS outbox (database)', () => {
  it('a dedupe key is unique: a second insert is refused quietly', async () => {
    const row = { dedupeKey: 'smsdb:one', taskId: null, userId: null, kind: 'TEST' as const, beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'WAITING' as const, nextAttemptAt: new Date() };
    expect(await store.insert(row)).not.toBeNull();
    expect(await store.insert(row)).toBeNull();
    expect(await prisma.smsMessage.count({ where: { dedupeKey: 'smsdb:one' } })).toBe(1);
  });

  it('stamps a task made Super Urgent another way (no first message then: reminders only), texts someone assigned later once, and stops when it is completed', async () => {
    const w = await world();
    const now = new Date();
    const due = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 10));
    const t = await prisma.task.create({
      data: { key: 'SMSDB-1', title: 'Pump check', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id, priority: 'SUPER_URGENT', dueDate: due, assignees: { create: { userId: w.ada.id } } },
    });
    const sent: string[] = [];
    const svc = service(() => new Date(), sent);
    await svc.run();
    await svc.run();
    const task = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(task.superUrgentAt).not.toBeNull();
    expect(task.superUrgentById).toBeNull();
    expect(await prisma.smsMessage.count({ where: { taskId: t.id } })).toBe(0);
    // Someone added afterwards (by a person) is told at once.
    const bo = await person('bo', { smsPhone: '+96871234567' });
    await prisma.taskAssignee.create({ data: { taskId: t.id, userId: bo.id, assignedAt: new Date(Date.now() + 20_000) } });
    await svc.run();
    await svc.run();
    const rows = await prisma.smsMessage.findMany({ where: { taskId: t.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: bo.id, kind: 'ASSIGNED', status: 'SENT', phone: '+96871234567' });
    expect(sent).toEqual([rows[0]!.id]);
    expect(rows[0]!.text).toContain('#SMSDB-1 Pump check');

    // A reminder waiting (as if held) is cancelled once the task is completed.
    await store.insert({ dedupeKey: `smsdb:b:${t.id}`, taskId: t.id, userId: bo.id, kind: 'BEFORE', beforeMinutes: 120, dueDay: due.toISOString().slice(0, 10), phone: '+96891234567', text: 'x', status: 'HELD', nextAttemptAt: new Date(Date.now() + 3600_000) });
    await prisma.task.update({ where: { id: t.id }, data: { columnId: w.done.id, completedAt: new Date() } });
    await svc.run();
    expect(await prisma.smsMessage.findUnique({ where: { dedupeKey: `smsdb:b:${t.id}` } })).toMatchObject({ status: 'CANCELLED', reason: 'The task was completed.' });
  });

  it('two servers sweeping at the same time send each message once', async () => {
    const w = await world();
    const bo = await person('bo', { smsPhone: '+96871234567' });
    const t = await prisma.task.create({
      data: { key: 'SMSDB-4', title: 'Pump check', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id, priority: 'SUPER_URGENT', superUrgentAt: new Date(), superUrgentById: w.boss.id, assignees: { create: [{ userId: w.ada.id }, { userId: bo.id }] } },
    });
    const sent: string[] = [];
    const a = service(() => new Date(), sent, 30);
    const b = service(() => new Date(), sent, 30);
    await Promise.all([a.run(), b.run(), a.run(), b.run()]);
    const rows = await prisma.smsMessage.findMany({ where: { taskId: t.id } });
    expect(rows).toHaveLength(2);
    expect(sent.length).toBe(new Set(sent).size);
    expect(sent.sort()).toEqual(rows.map((r) => r.id).sort());
  });

  it('a claim left behind is asked about first: the gateway has it, so it is recorded, not sent again', async () => {
    const w = await world();
    const t = await prisma.task.create({
      data: { key: 'SMSDB-5', title: 'Pump check', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id, priority: 'SUPER_URGENT', superUrgentAt: new Date(), superUrgentById: w.boss.id, assignees: { create: [{ userId: w.ada.id }] } },
    });
    const sent: string[] = [];
    const svc = service(() => new Date(), sent);
    await svc.run();
    const [row] = await prisma.smsMessage.findMany({ where: { taskId: t.id } });
    expect(sent).toEqual([row!.id]);
    // As if the server stopped after the gateway took it, before the row was marked.
    await prisma.smsMessage.update({ where: { id: row!.id }, data: { status: 'SENDING', claimedAt: new Date(Date.now() - 11 * 60_000), acceptedAt: null } });
    await svc.run();
    expect(sent).toEqual([row!.id]);
    expect(await prisma.smsMessage.findUnique({ where: { id: row!.id } })).toMatchObject({ status: 'SENT', claimedAt: null });
  });

  it('clears the stamp when the priority goes down, and never texts a disabled account', async () => {
    const w = await world();
    const off = await person('off', { status: 'INACTIVE' });
    const t = await prisma.task.create({ data: { key: 'SMSDB-2', title: 'x', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id, priority: 'SUPER_URGENT', assignees: { create: [{ userId: off.id }] } } });
    const sent: string[] = [];
    const svc = service(() => new Date(), sent);
    await svc.run();
    expect(sent).toEqual([]);
    await prisma.task.update({ where: { id: t.id }, data: { priority: 'URGENT' } });
    await svc.run();
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).superUrgentAt).toBeNull();
  });

  it('counts overdue rows, cancels other reminders, lists a page and keeps old rows forever', async () => {
    const w = await world();
    const t = await prisma.task.create({ data: { key: 'SMSDB-3', title: 'x', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id } });
    const base = { taskId: t.id, userId: w.ada.id, beforeMinutes: null, phone: '+96891234567', text: 'x', nextAttemptAt: new Date() };
    const a = await store.insert({ ...base, dedupeKey: 'smsdb:o1', kind: 'OVERDUE', dueDay: '2026-12-10', status: 'HELD' });
    await store.insert({ ...base, dedupeKey: 'smsdb:o2', kind: 'OVERDUE', dueDay: '2026-12-10', status: 'SENT' });
    const c = await store.insert({ ...base, dedupeKey: 'smsdb:o3', kind: 'OVERDUE', dueDay: '2026-12-10', status: 'WAITING' });
    expect((await store.overdueCounts([t.id])).get(`${t.id}|${w.ada.id}|2026-12-10`)).toBe(3);
    expect(await store.cancelOtherReminders(t.id, w.ada.id, c!.id, 'Replaced by a newer reminder.', new Date())).toBe(1);
    expect((await store.get(a!.id))?.status).toBe('CANCELLED');
    expect((await store.overdueCounts([t.id])).get(`${t.id}|${w.ada.id}|2026-12-10`)).toBe(2);
    const page = await store.list({ taskIds: [t.id], statuses: ['SENT', 'WAITING'] }, { skip: 0, take: 1 });
    expect(page.total).toBe(2);
    expect(page.rows).toHaveLength(1);
    // Owner (12 Dec 2026): SMS records are kept forever; with no dates the log lists them all, newest first.
    await prisma.smsMessage.update({ where: { id: a!.id }, data: { createdAt: new Date(Date.now() - 2 * 365 * 86_400_000) } });
    expect('deleteOlderThan' in store).toBe(false);
    expect((await store.get(a!.id))?.text).toBe('x');
    const all = await store.list({ taskIds: [t.id] }, { skip: 0, take: 10 });
    expect(all.total).toBe(3);
    expect(all.rows.at(-1)?.id).toBe(a!.id);
    // 12 Dec 2026 (phone status): accepted 20 minutes ago, still Pending at the gateway, not sent by the phone.
    await store.update(c!.id, { status: 'SENT', gatewayState: 'Pending', acceptedAt: new Date(Date.now() - 20 * 60_000), sentAt: null });
    expect(await store.stuckCount(new Date(Date.now() - 15 * 60_000))).toBeGreaterThanOrEqual(1);
    // 12 Dec 2026 (backup phone): the phone that sent it is kept.
    await store.update(a!.id, { gateway: 'BACKUP' });
    expect((await store.get(a!.id))?.gateway).toBe('BACKUP');
    // 12 Dec 2026 (usage): rows accepted, failed or made in a period.
    expect((await store.usageRows(new Date(Date.now() - 3 * 365 * 86_400_000), new Date(Date.now() + 60_000))).map((r) => r.id)).toEqual(expect.arrayContaining([a!.id, c!.id]));
    // 12 Dec 2026 (not delivered): due once, marked once.
    const since = new Date(Date.now() - 86_400_000);
    const due = await store.notDeliveredDue({ failedSince: since, acceptedSince: since, acceptedBefore: new Date(Date.now() - 10 * 60_000) }, 50);
    expect(due.map((r) => r.id)).toContain(c!.id);
    expect(await store.markNotDelivered(c!.id, new Date())).toBe(true);
    expect(await store.markNotDelivered(c!.id, new Date())).toBe(false);
    expect((await store.notDeliveredDue({ failedSince: since, acceptedSince: since, acceptedBefore: new Date() }, 50)).map((r) => r.id)).not.toContain(c!.id);
  });

  it('allowed countries: Oman alone after the migration; saved and read back as JSON on this engine', async () => {
    const kv = prismaSettingKeyValue(prisma, SMS_COUNTRIES_KEY);
    const before = await prisma.systemSetting.findUnique({ where: { key: SMS_COUNTRIES_KEY } });
    const config = createSmsConfig({ gateway: prismaSettingKeyValue(prisma, 'sms.db-test.gateway'), reminders: prismaSettingKeyValue(prisma, 'sms.db-test.reminders'), countries: kv, box: createSecretBox([{ material: 'm', info: 'i' }]), webhookUrl: 'https://x/api/v1/sms/webhook' });
    try {
      // The migration put Oman in (a fresh database).
      expect(before).not.toBeNull();
      expect(await config.allowedCountries()).toEqual(['OM']);
      expect(await config.saveAllowedCountries({ countries: ['US', 'OM', 'AE'] })).toEqual(['OM', 'AE', 'US']);
      expect(await config.allowedCountries()).toEqual(['OM', 'AE', 'US']);
    } finally {
      if (before) await prisma.systemSetting.update({ where: { key: SMS_COUNTRIES_KEY }, data: { value: before.value as object } });
    }
  });

  it('a number of a country that isn’t allowed: logged Blocked, never given to the gateway; blocked overdue rows aren’t counted', async () => {
    const w = await world();
    const bo = await person('bo', { smsPhone: '+971501234567' });
    const t = await prisma.task.create({
      data: { key: 'SMSDB-5', title: 'Pump check', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id, priority: 'SUPER_URGENT', superUrgentAt: new Date(), superUrgentById: w.boss.id, assignees: { create: [{ userId: w.ada.id }, { userId: bo.id }] } },
    });
    const sent: string[] = [];
    const svc = service(() => new Date(), sent);
    await svc.run();
    await svc.run();
    const rows = await prisma.smsMessage.findMany({ where: { taskId: t.id }, orderBy: { userId: 'asc' } });
    expect(rows).toHaveLength(2);
    const blocked = rows.find((r) => r.userId === bo.id)!;
    expect(blocked).toMatchObject({ status: 'BLOCKED', reason: 'Not sent: country not allowed (+971)', attempts: 0, acceptedAt: null });
    expect(sent).toEqual([rows.find((r) => r.userId === w.ada.id)!.id]);
    expect((await store.list({ statuses: ['BLOCKED'], taskIds: [t.id] }, { skip: 0, take: 10 })).total).toBe(1);
    // Blocked overdue messages don't count toward the overdue limit.
    const base = { taskId: t.id, userId: bo.id, beforeMinutes: null, phone: '+971501234567', text: 'x', nextAttemptAt: new Date() };
    await store.insert({ ...base, dedupeKey: 'smsdb:ob1', kind: 'OVERDUE', dueDay: '2026-12-10', status: 'BLOCKED' });
    await store.insert({ ...base, dedupeKey: 'smsdb:ob2', kind: 'OVERDUE', dueDay: '2026-12-10', status: 'SENT' });
    expect((await store.overdueCounts([t.id])).get(`${t.id}|${bo.id}|2026-12-10`)).toBe(1);
  });
  // Offline app (final review, I1): a Super Urgent task made or changed offline reaches the server late. The row's
  // createdAt is when it was made (hours ago); the people and the Super Urgent stamp are dated on arrival.
  it('offline: a Super Urgent task made hours ago and sent now texts each other person once, never its maker, with no burst of reminders', async () => {
    const w = await world();
    const cy = await person('cy', { smsPhone: '+96871234567' });
    const now = new Date();
    const madeAt = new Date(now.getTime() - 3 * 3600_000);
    const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
    const t = await prisma.task.create({
      data: { key: 'SMSDB-6', title: 'Pump check', projectId: w.p.id, columnId: w.todo.id, createdById: cy.id, createdAt: madeAt, dueDate: yesterday, priority: 'SUPER_URGENT', superUrgentAt: now, superUrgentById: cy.id, assignees: { create: [{ userId: w.ada.id }, { userId: cy.id }] } },
    });
    const sent: string[] = [];
    const svc = service(() => new Date(), sent);
    await svc.run();
    await svc.run();
    const rows = await prisma.smsMessage.findMany({ where: { taskId: t.id } });
    expect(rows.map((r) => [r.userId, r.kind])).toEqual([[w.ada.id, 'ASSIGNED']]);
    expect(sent).toEqual([rows[0]!.id]);
  });

  it('offline: a task made Super Urgent offline (sent late) texts its person once, with no burst of reminders', async () => {
    const w = await world();
    const now = new Date();
    const long = new Date(now.getTime() - 2 * 86_400_000);
    const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
    const t = await prisma.task.create({
      data: { key: 'SMSDB-7', title: 'Pump check', projectId: w.p.id, columnId: w.todo.id, createdById: w.boss.id, createdAt: long, dueDate: yesterday, priority: 'SUPER_URGENT', superUrgentAt: now, superUrgentById: w.boss.id, assignees: { create: [{ userId: w.ada.id, assignedAt: long }] } },
    });
    const sent: string[] = [];
    const svc = service(() => new Date(), sent);
    await svc.run();
    await svc.run();
    const rows = await prisma.smsMessage.findMany({ where: { taskId: t.id } });
    expect(rows.map((r) => [r.userId, r.kind])).toEqual([[w.ada.id, 'BECAME']]);
    expect(sent).toEqual([rows[0]!.id]);
  });
});
