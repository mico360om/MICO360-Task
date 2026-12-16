import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaApprovalFacts, createPrismaMeetingSource, createPrismaUrgentOverdueTasks } from '../../src/modules/sms/prisma-sms-kind-facts';
import { createPrismaSmsFacts } from '../../src/modules/sms/prisma-sms-facts';
import { DEFAULT_SMS_KIND_SETTINGS, EXTRA_STOP_WORDS } from '../../src/modules/sms/sms-kinds';
import type { SmsRow } from '../../src/modules/sms/sms-store';
import { createPrismaSignInChallengeStore } from '../../src/modules/auth/prisma-sign-in-challenge-store';
import { createPrismaSmsStore } from '../../src/modules/sms/prisma-sms-store';

// More SMS (12 Dec 2026): the new kinds' database reads on a real database (TEST_DATABASE_URL, migrations applied) — run on
// MySQL 8 and MariaDB 11.8. Only this file's people (@sms-kinds.test) and their meetings are made and removed.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const TZ = 'Asia/Muscat';
const settings = { ...DEFAULT_SMS_KIND_SETTINGS, meeting: true };

async function clean() {
  const users = await prisma.user.findMany({ where: { email: { endsWith: '@sms-kinds.test' } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.roomBooking.deleteMany({ where: { organizerId: { in: ids } } });
  await prisma.room.deleteMany({ where: { name: 'SMS kinds room' } });
  await prisma.task.deleteMany({ where: { createdById: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { project: { createdById: { in: ids } } } });
  await prisma.project.deleteMany({ where: { createdById: { in: ids } } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: ids } } });
  await prisma.smsMessage.deleteMany({ where: { userId: { in: ids } } });
  await prisma.signInChallenge.deleteMany({ where: { userId: { in: ids } } });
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
  prisma.user.create({ data: { email: `${name}@sms-kinds.test`, username: `smskinds-${name}`, passwordHash: 'x', firstName: name, lastName: 'T', smsPhone: '+96891234567', smsUrgent: true, ...extra } });

const rowOf = (over: Partial<SmsRow>): SmsRow => ({ id: 'r1', dedupeKey: 'k', taskId: null, userId: null, kind: 'MEETING', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 't', status: 'WAITING', reason: null, attempts: 0, nextAttemptAt: new Date(), heldUntil: null, acceptedAt: null, sentAt: null, deliveredAt: null, failedAt: null, cancelledAt: null, checkAfter: null, gatewayState: null, claimedAt: null, notDeliveredAt: null, managersTold: null, emailSentAt: null, gateway: null, gatewayName: null, refId: null, refAt: null, channel: null, providerMessageId: null, createdAt: new Date(), updatedAt: new Date(), ...over });

describe('More SMS: meeting starting soon (database)', () => {
  it('plans for the organizer and staff who accepted (not declined), 15 minutes before; stops when cancelled or moved', async () => {
    const boss = await person('boss');
    const ada = await person('ada');
    const bo = await person('bo');
    const now = new Date();
    const startAt = new Date(now.getTime() + 10 * 60_000);
    const m = await prisma.meeting.create({
      data: {
        title: 'Northwind weekly',
        status: 'SCHEDULED',
        organizerId: boss.id,
        createdById: boss.id,
        startAt,
        onlineLink: 'https://teams.example.com/x',
        attendees: { create: [{ userId: ada.id, response: 'ACCEPTED' }, { userId: bo.id, response: 'DECLINED' }] },
      },
    });
    const later = await prisma.meeting.create({ data: { title: 'Later', status: 'SCHEDULED', organizerId: boss.id, createdById: boss.id, startAt: new Date(now.getTime() + 40 * 60_000) } });
    const src = createPrismaMeetingSource({ prisma, timeZone: TZ, appUrl: 'https://task.example.com' });
    const planned = (await src.plan(now, settings)).filter((p) => p.refId === `meeting:${m.id}` || p.refId === `meeting:${later.id}`);
    expect(planned.map((p) => p.userId).sort()).toEqual([ada.id, boss.id].sort());
    expect(planned[0]!.text).toMatch(/^MICO360: Northwind weekly starts at \d\d:\d\d \(Online\)\. https:\/\/task\.example\.com\/meetings\//);

    const waiting = rowOf({ userId: ada.id, refId: `meeting:${m.id}`, refAt: startAt });
    expect((await src.stop([waiting], now)).size).toBe(0);
    await prisma.meeting.update({ where: { id: m.id }, data: { startAt: new Date(startAt.getTime() + 60_000) } });
    expect((await src.stop([waiting], now)).get('r1')).toBe(EXTRA_STOP_WORDS.meetingMoved);
    await prisma.meeting.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
    expect((await src.stop([waiting], now)).get('r1')).toBe(EXTRA_STOP_WORDS.meetingCancelled);
  });

  it('a person’s own switches and administrator flag are read for the sweep', async () => {
    const ada = await person('ada2', { smsMeeting: false, smsSystem: false });
    const facts = createPrismaSmsFacts({ prisma, timeZone: TZ, workdayEnd: async () => '17:00' });
    const p = (await facts.people([ada.id])).get(ada.id)!;
    expect(p.kinds).toEqual({ smsMeeting: false, smsApproval: true, smsUrgentOverdue: true, smsSystem: false, smsRule: true });
    expect(p.admin).toBe(false);
  });
});

describe('More SMS: the sign-in code by SMS (database)', () => {
  it('a person chooses email by default; the challenge keeps the masked number, not counted as a send', async () => {
    const boss = await person('boss3');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: boss.id } })).signInCodeBy).toBe('EMAIL');
    const store = createPrismaSignInChallengeStore(prisma);
    const at = new Date();
    await store.create({ id: `ch-${boss.id}`, userId: boss.id, kind: 'TWO_STEP', tokenHash: 't'.repeat(40) + boss.id.slice(0, 20), codeHash: 'c'.repeat(64), sentTo: 'boss3@sms-kinds.test', sends: 1, lastSentAt: at, expiresAt: new Date(at.getTime() + 600_000), createdAt: at });
    await store.setSentVia(`ch-${boss.id}`, '+968 ••••4567');
    const open = await store.findOpen(boss.id, 'TWO_STEP', 'boss3@sms-kinds.test', at);
    expect(open?.sentVia).toBe('+968 ••••4567');
    expect(await store.sendsSince(boss.id, new Date(at.getTime() - 1000))).toBe(1);
  });

  it('a sign-in code row is never the sweep’s (not open, not due, not a stale claim) and counts for the daily system limit apart', async () => {
    const boss = await person('boss4');
    const sms = createPrismaSmsStore(prisma);
    const at = new Date(Date.now() - 60 * 60_000);
    await sms.insert({ dedupeKey: `s:${boss.id}`, taskId: null, userId: boss.id, kind: 'SIGNIN', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'Sign-in code (hidden)', status: 'SENDING', claimedAt: at, nextAttemptAt: at });
    expect((await sms.open()).some((r) => r.userId === boss.id)).toBe(false);
    expect((await sms.due(new Date(), 500)).some((r) => r.userId === boss.id)).toBe(false);
    expect((await sms.staleClaims(new Date(), 500)).some((r) => r.userId === boss.id)).toBe(false);
    expect(await sms.kindCountSince('SYSTEM', boss.id, new Date(0))).toBe(0);
  });
});

describe('More SMS: approval waiting too long (database)', () => {
  it('a finished task waiting for approval: its approvers, never the one who asked; decided: closed', async () => {
    const boss = await person('boss5');
    const ada = await person('ada5');
    const project = await prisma.project.create({ data: { code: 'SMSKA', name: 'Acme approvals', createdById: boss.id, ownerId: boss.id } });
    const col = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
    const asked = new Date(Date.now() - 30 * 3_600_000);
    const t = await prisma.task.create({ data: { key: 'SMSKA-1', title: 'Fabrikam drawings', projectId: project.id, columnId: col.id, createdById: boss.id, approvalRequestedAt: asked, approvalRequestedById: ada.id } });
    const calls: [string, string | null][] = [];
    const facts = createPrismaApprovalFacts({
      prisma,
      timeZone: TZ,
      approvers: async (p, except) => (calls.push([p, except]), [boss.id]),
      rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, hours: { start: '00:00', end: '23:59' } }),
    });
    const list = (await facts.waiting(new Date(), new Date(Date.now() - 10 * 24 * 3_600_000))).filter((a) => a.ref === `task:${t.id}`);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: 'TASK', key: 'SMSKA-1', title: 'Fabrikam drawings', approverIds: [boss.id], open: true });
    expect(calls).toContainEqual([project.id, ada.id]);
    expect(await facts.workingHours(null, asked, new Date(asked.getTime() + 5 * 3_600_000), TZ)).toBeGreaterThan(4.9);
    await prisma.task.update({ where: { id: t.id }, data: { approvalRequestedAt: null } });
    expect((await facts.byRefs([`task:${t.id}`]))[0]!.open).toBe(false);
  });
});

describe('More SMS: urgent task overdue (database)', () => {
  it('open Urgent tasks due before today (within the window) with people; not Super Urgent, done or unassigned ones', async () => {
    const boss = await person('boss6');
    const ada = await person('ada6');
    const project = await prisma.project.create({ data: { code: 'SMSKU', name: 'Acme urgent', createdById: boss.id, ownerId: boss.id } });
    const todo = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
    const done = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'Done', category: 'DONE', position: 1 } });
    const mk = (key: string, extra: Record<string, unknown>) => prisma.task.create({ data: { key, title: key, projectId: project.id, columnId: todo.id, createdById: boss.id, priority: 'URGENT', dueDate: new Date('2026-12-12T00:00:00Z'), assignees: { create: { userId: ada.id } }, ...extra } });
    const hit = await mk('SMSKU-1', {});
    await mk('SMSKU-2', { priority: 'SUPER_URGENT' });
    await mk('SMSKU-3', { columnId: done.id });
    await mk('SMSKU-4', { dueDate: new Date('2026-12-14T00:00:00Z') });
    await mk('SMSKU-5', { dueDate: new Date('2026-12-01T00:00:00Z') });
    await prisma.task.create({ data: { key: 'SMSKU-6', title: 'x', projectId: project.id, columnId: todo.id, createdById: boss.id, priority: 'URGENT', dueDate: new Date('2026-12-12T00:00:00Z') } });
    const found = (await createPrismaUrgentOverdueTasks(prisma)('2026-12-14', '2026-12-07')).filter((t) => t.key.startsWith('SMSKU-'));
    expect(found).toEqual([{ id: hit.id, key: 'SMSKU-1', title: 'SMSKU-1', dueDay: '2026-12-12', assigneeIds: [ada.id] }]);
  });
});

describe('Several gateways (database)', () => {
  it('a row keeps the gateway id (up to 40) and its name at send time', async () => {
    const boss = await person('boss7');
    const sms = createPrismaSmsStore(prisma);
    const row = await sms.insert({ dedupeKey: `gw:${boss.id}`, taskId: null, userId: boss.id, kind: 'TEST', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'SENDING', claimedAt: new Date(), nextAttemptAt: new Date() });
    await sms.update(row!.id, { gateway: 'a1b2c3d4e5f6', gatewayName: 'Northwind site phone' });
    expect(await sms.get(row!.id)).toMatchObject({ gateway: 'a1b2c3d4e5f6', gatewayName: 'Northwind site phone' });
  });
});
