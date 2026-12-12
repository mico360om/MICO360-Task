import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaMeetingSource } from '../../src/modules/sms/prisma-sms-kind-facts';
import { createPrismaSmsFacts } from '../../src/modules/sms/prisma-sms-facts';
import { DEFAULT_SMS_KIND_SETTINGS, EXTRA_STOP_WORDS } from '../../src/modules/sms/sms-kinds';
import type { SmsRow } from '../../src/modules/sms/sms-store';

// More SMS (12 Dec 2026): the new kinds' database reads on a real database (TEST_DATABASE_URL, migrations applied) — run on
// MySQL 8 and MariaDB 11.8. Only this file's people (@sms-kinds.test) and their meetings are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const TZ = 'Asia/Muscat';
const settings = { ...DEFAULT_SMS_KIND_SETTINGS, meeting: true };

async function clean() {
  const users = await prisma.user.findMany({ where: { email: { endsWith: '@sms-kinds.test' } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.meeting.deleteMany({ where: { organizerId: { in: ids } } });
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

const rowOf = (over: Partial<SmsRow>): SmsRow => ({ id: 'r1', dedupeKey: 'k', taskId: null, userId: null, kind: 'MEETING', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 't', status: 'WAITING', reason: null, attempts: 0, nextAttemptAt: new Date(), heldUntil: null, acceptedAt: null, sentAt: null, deliveredAt: null, failedAt: null, cancelledAt: null, checkAfter: null, gatewayState: null, claimedAt: null, notDeliveredAt: null, managersTold: null, emailSentAt: null, gateway: null, refId: null, refAt: null, createdAt: new Date(), updatedAt: new Date(), ...over });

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
    expect(p.kinds).toEqual({ smsMeeting: false, smsApproval: true, smsUrgentOverdue: true, smsSystem: false });
    expect(p.admin).toBe(false);
  });
});
