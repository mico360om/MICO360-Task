import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaSmsStore } from '../../src/modules/sms/prisma-sms-store';
import { createPrismaSmsFacts } from '../../src/modules/sms/prisma-sms-facts';
import { createSmsService } from '../../src/modules/sms/sms-service';
import { DEFAULT_SMS_REMINDERS } from '../../src/modules/sms/sms-config';
import type { GatewayClient } from '../../src/modules/sms/gateway-client';
import type { NotificationPolicy } from '../../src/modules/notify-policy/policy';
import { createPrismaRemindFacts } from '../../src/modules/tasks/task-remind-prisma';
import { createUrgentTaskDetails } from '../../src/modules/sms/prisma-urgent-task-details';
import { REMINDER_SENT } from '../../src/modules/tasks/task-remind';

// Send reminder (20 Dec 2026): its database reads and its SMS rows on a real database (TEST_DATABASE_URL, migrations
// applied) — run on MySQL 8 and MariaDB 11.8. Only this file's people (@remind-db.test) and project (RMDDB) are made
// and removed.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const TZ = 'Asia/Muscat';
const store = createPrismaSmsStore(prisma);
const facts = createPrismaRemindFacts(prisma);

async function clean() {
  const users = await prisma.user.findMany({ where: { email: { endsWith: '@remind-db.test' } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  const tasks = await prisma.task.findMany({ where: { project: { code: 'RMDDB' } }, select: { id: true } });
  await prisma.smsMessage.deleteMany({ where: { taskId: { in: tasks.map((t) => t.id) } } });
  await prisma.activity.deleteMany({ where: { taskId: { in: tasks.map((t) => t.id) } } });
  await prisma.task.deleteMany({ where: { project: { code: 'RMDDB' } } });
  await prisma.kanbanColumn.deleteMany({ where: { project: { code: 'RMDDB' } } });
  await prisma.project.deleteMany({ where: { code: 'RMDDB' } });
  await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

const person = (name: string, extra: Record<string, unknown> = {}) =>
  prisma.user.create({ data: { email: `${name}@remind-db.test`, username: `rmddb-${name}`, passwordHash: 'x', firstName: name, lastName: 'Acme', smsPhone: '+96891234567', smsUrgent: false, ...extra } });

async function world() {
  const sara = await person('sara');
  const omar = await person('omar');
  const hana = await person('hana', { smsPhone: null, status: 'INACTIVE' });
  const watcher = await person('wade');
  const p = await prisma.project.create({ data: { code: 'RMDDB', name: 'Contoso Tower', createdById: sara.id } });
  const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
  const t = await prisma.task.create({
    data: {
      key: 'RMDDB-1',
      title: 'Pour the slab',
      projectId: p.id,
      columnId: todo.id,
      createdById: sara.id,
      dueDate: new Date('2026-12-22T00:00:00Z'),
      assignees: { create: [{ userId: omar.id, assignedAt: new Date('2026-12-01T00:00:00Z') }, { userId: hana.id, assignedAt: new Date('2026-12-02T00:00:00Z') }] },
      watchers: { create: [{ userId: watcher.id }] },
    },
  });
  return { sara, omar, hana, watcher, p, t };
}

describe('a Super Urgent SMS that didn’t arrive: the task for its email (31 Dec 2026)', () => {
  const read = (canView = true) => createUrgentTaskDetails({ prisma, timeZone: TZ, canView: async () => canView, now: () => new Date('2026-12-24T08:00:00Z') });
  it('reads the whole task; nothing for someone who may not open it, nor for a deleted task', async () => {
    const w = await world();
    await prisma.project.update({ where: { id: w.p.id }, data: { managerId: w.omar.id } });
    await prisma.task.update({ where: { id: w.t.id }, data: { priority: 'SUPER_URGENT', progress: 25, description: 'Two trucks.', startDate: new Date('2026-12-20T00:00:00Z'), checklist: { create: [{ text: 'a', done: true }, { text: 'b' }, { text: 'gone', deletedAt: new Date() }] } } });
    expect(await read()(w.t.id, w.omar.id)).toEqual({
      key: 'RMDDB-1', title: 'Pour the slab', projectName: 'Contoso Tower', status: 'To do', priority: 'SUPER_URGENT', startDay: '2026-12-20', dueDay: '2026-12-22', daysLeft: -2, progress: 25,
      assignees: ['omar Acme', 'hana Acme'], projectManager: 'omar Acme', createdBy: 'sara Acme', checklist: { done: 1, total: 2 }, attachments: 0, description: 'Two trucks.',
    });
    expect(await read(false)(w.t.id, w.omar.id)).toBeNull();
    await prisma.task.update({ where: { id: w.t.id }, data: { deletedAt: new Date() } });
    expect(await read()(w.t.id, w.omar.id)).toBeNull();
  });
});

describe('Send reminder (database)', () => {
  it('reads the task with its people in the order they were added, its watchers, and whether it may be changed', async () => {
    const w = await world();
    expect(await facts.task(w.t.id)).toEqual({
      id: w.t.id,
      key: 'RMDDB-1',
      title: 'Pour the slab',
      projectId: w.p.id,
      projectName: 'Contoso Tower',
      dueDate: new Date('2026-12-22T00:00:00Z'),
      createdById: w.sara.id,
      assigneeIds: [w.omar.id, w.hana.id],
      watcherIds: [w.watcher.id],
      deleted: false,
      merged: false,
      archived: false,
      projectArchived: false,
    });
    await prisma.project.update({ where: { id: w.p.id }, data: { status: 'ARCHIVED' } });
    await prisma.task.update({ where: { id: w.t.id }, data: { deletedAt: new Date(), archivedAt: new Date() } });
    expect(await facts.task(w.t.id)).toMatchObject({ deleted: true, archived: true, projectArchived: true });
    expect(await facts.task('missing')).toBeNull();
  });

  it('reads the people: name, email, mobile, active (an inactive account, a client, a removed address)', async () => {
    const w = await world();
    const client = await person('cli', { email: 'gone@removed.invalid' });
    const role = await prisma.role.upsert({ where: { name: 'CLIENT' }, update: {}, create: { name: 'CLIENT' } });
    await prisma.userRole.create({ data: { userId: client.id, roleId: role.id } });
    const people = await facts.people([w.omar.id, w.hana.id, client.id]);
    expect(people.get(w.omar.id)).toEqual({ id: w.omar.id, name: 'omar Acme', email: 'omar@remind-db.test', phone: '+96891234567', active: true, avatarUrl: null });
    expect(people.get(w.hana.id)).toMatchObject({ phone: null, active: false });
    expect(people.get(client.id)).toMatchObject({ email: null, active: false });
  });

  it('finds a sender’s reminder lines of the last seconds (the double-click check across servers)', async () => {
    const w = await world();
    await prisma.activity.create({ data: { taskId: w.t.id, userId: w.sara.id, action: REMINDER_SENT, meta: { channels: ['email', 'sms'] } } });
    await prisma.activity.create({ data: { taskId: w.t.id, userId: w.sara.id, action: REMINDER_SENT, meta: { channels: ['email'] }, createdAt: new Date(Date.now() - 60_000) } });
    const recent = await facts.recentlySent(w.t.id, w.sara.id, new Date(Date.now() - 10_000));
    expect(recent.map((r) => r.meta)).toEqual([{ channels: ['email', 'sms'] }]);
    expect(await facts.recentlySent(w.t.id, w.omar.id, new Date(Date.now() - 10_000))).toEqual([]);
  });

  it('an SMS reminder is logged as REMIND, sent at once (the person’s own switch off), once per task per person per hour', async () => {
    const w = await world();
    const sent: string[] = [];
    const gateway: GatewayClient = {
      health: async () => ({ ok: true, online: true, lastSeen: null, reason: null }),
      send: async (_c, m) => {
        sent.push(m.id);
        return { ok: true, state: 'Pending' };
      },
      status: async () => ({ ok: true, state: 'Processed', error: null }),
      listWebhooks: async () => ({ ok: true, hooks: [] }),
      registerWebhook: async () => ({ ok: true, id: 'w' }),
    };
    const policy = { quietHours: { mode: 'custom', start: '00:00', end: '23:59', meetings: true, mentions: true } } as unknown as NotificationPolicy;
    const svc = createSmsService({
      store,
      facts: createPrismaSmsFacts({ prisma, timeZone: TZ, workdayEnd: async () => '17:00' }),
      config: { isOn: async () => true, gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }), reminders: async () => DEFAULT_SMS_REMINDERS, allowedCountries: async () => ['OM'] },
      gateway,
      person: async (_u, at) => ({ prefs: { muted: [], quietHours: { mode: 'custom', start: '00:00', end: '23:59', daysOff: false } }, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
      timeZone: TZ,
      appUrl: 'https://task.example.com',
    });
    const input = { taskId: w.t.id, userId: w.omar.id, phone: '+96891234567', text: 'MICO360 reminder from sara Acme: #RMDDB-1 Pour the slab. https://task.example.com/tasks/x' };
    expect((await svc.sendReminderNow(input)).status).toBe('sent');
    expect((await svc.sendReminderNow(input)).status).toBe('limit');
    expect((await svc.sendReminderNow({ ...input, phone: '+971501234567' })).status).toBe('blocked');
    const rows = await prisma.smsMessage.findMany({ where: { taskId: w.t.id } });
    expect(rows.map((r) => [r.kind, r.status, r.channel].join(' ')).sort()).toEqual(['REMIND BLOCKED SMS', 'REMIND CANCELLED SMS', 'REMIND SENT SMS']);
    expect(sent).toEqual([rows.find((r) => r.status === 'SENT')!.id]);
    // The sweep leaves them be (nothing waiting, nothing sent again).
    await svc.run();
    expect(sent).toHaveLength(1);
  });

  it('two at once give one SMS; a reminder waiting for its retry counts as the hour’s SMS', async () => {
    const w = await world();
    const sent: string[] = [];
    let failFirst = false;
    const gateway: GatewayClient = {
      health: async () => ({ ok: true, online: true, lastSeen: null, reason: null }),
      send: async (_c, m) => {
        sent.push(m.id);
        if (failFirst) {
          failFirst = false;
          return { ok: false, retry: true, status: 503, reason: 'busy' };
        }
        return { ok: true, state: 'Pending' };
      },
      status: async () => ({ ok: true, state: 'Processed', error: null }),
      listWebhooks: async () => ({ ok: true, hooks: [] }),
      registerWebhook: async () => ({ ok: true, id: 'w' }),
    };
    const policy = { quietHours: { mode: 'off', meetings: true, mentions: true } } as unknown as NotificationPolicy;
    const svc = createSmsService({
      store,
      facts: createPrismaSmsFacts({ prisma, timeZone: TZ, workdayEnd: async () => '17:00' }),
      config: { isOn: async () => true, gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }), reminders: async () => DEFAULT_SMS_REMINDERS, allowedCountries: async () => ['OM'] },
      gateway,
      person: async (_u, at) => ({ prefs: { muted: [] }, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
      timeZone: TZ,
      appUrl: 'https://task.example.com',
    });
    const input = { taskId: w.t.id, userId: w.omar.id, phone: '+96891234567', text: 'MICO360 reminder: #RMDDB-1 Pour the slab.' };
    const both = await Promise.all([svc.sendReminderNow(input), svc.sendReminderNow(input), svc.sendReminderNow(input)]);
    expect(both.map((r) => r.status).sort()).toEqual(['limit', 'limit', 'sent']);
    expect(sent).toHaveLength(1);

    // Another person on the same task: the first try fails and waits for its retry.
    failFirst = true;
    const again = { ...input, userId: w.watcher.id, phone: '+96891234568' };
    expect((await svc.sendReminderNow(again)).status).toBe('retrying');
    expect((await svc.sendReminderNow(again)).status).toBe('limit');
    expect(sent).toHaveLength(2);
  });
});
