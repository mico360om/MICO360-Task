import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaSmsFacts } from '../../src/modules/sms/prisma-sms-facts';
import { createPrismaSmsStore } from '../../src/modules/sms/prisma-sms-store';

// WhatsApp notifications (15 Dec 2026): the new columns on a real database (TEST_DATABASE_URL, migrations applied) — run
// on MySQL 8 and MariaDB 11.8. Only this file's people (@whatsapp.test) and their messages are made and removed.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const store = createPrismaSmsStore(prisma);
const NOW = new Date('2026-12-15T08:00:00Z');

async function clean() {
  const ids = (await prisma.user.findMany({ where: { email: { endsWith: '@whatsapp.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.smsMessage.deleteMany({ where: { OR: [{ userId: { in: ids } }, { dedupeKey: { startsWith: 'watest:' } }] } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

const row = (key: string, userId: string, channel: 'SMS' | 'WHATSAPP' | null) =>
  store.insert({ dedupeKey: `watest:${key}`, taskId: 'task-wa', userId, kind: 'BECAME', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 't', status: 'WAITING', nextAttemptAt: NOW, channel });

describe('WhatsApp (database)', () => {
  it('a person’s channel defaults to SMS with the SMS fallback on; the sweep reads both', async () => {
    const u = await prisma.user.create({ data: { email: 'ada@whatsapp.test', username: 'wa-ada', passwordHash: 'x', firstName: 'Ada', lastName: 'T', smsPhone: '+96891234567', smsUrgent: true } });
    expect(u).toMatchObject({ urgentChannel: 'SMS', whatsappFallback: true });
    await prisma.user.update({ where: { id: u.id }, data: { urgentChannel: 'BOTH', whatsappFallback: false, signInCodeBy: 'WHATSAPP' } });
    const p = (await createPrismaSmsFacts({ prisma, timeZone: 'Asia/Muscat', workdayEnd: async () => '17:00' }).people([u.id])).get(u.id);
    expect(p).toMatchObject({ channel: 'BOTH', waFallback: false });
    expect((await prisma.user.findUnique({ where: { id: u.id } }))?.signInCodeBy).toBe('WHATSAPP');
  });

  it('keeps the channel and Meta’s id; finds a row by it; filters the log; WhatsApp "sent" is never "no report"', async () => {
    const u = await prisma.user.create({ data: { email: 'bo@whatsapp.test', username: 'wa-bo', passwordHash: 'x', firstName: 'Bo', lastName: 'T' } });
    const wa = (await row('1', u.id, 'WHATSAPP'))!;
    const sms = (await row('2', u.id, null))!;
    const before = new Date(NOW.getTime() - 20 * 60_000);
    await store.update(wa.id, { status: 'SENT', providerMessageId: 'wamid.HBgLOTY4OTEyMzQ1Njc', acceptedAt: before });
    await store.update(sms.id, { status: 'SENT', acceptedAt: before });
    expect((await store.byProviderId('wamid.HBgLOTY4OTEyMzQ1Njc'))?.id).toBe(wa.id);
    expect(await store.byProviderId('wamid.none')).toBeNull();
    const list = async (channel: 'SMS' | 'WHATSAPP') => (await store.list({ userId: u.id, channel }, { skip: 0, take: 10 })).rows.map((r) => r.id);
    expect(await list('WHATSAPP')).toEqual([wa.id]);
    expect(await list('SMS')).toEqual([sms.id]);
    const due = await store.notDeliveredDue({ failedSince: new Date(0), acceptedSince: new Date(0), acceptedBefore: NOW }, 50);
    expect(due.map((r) => r.id).filter((id) => id === wa.id || id === sms.id)).toEqual([sms.id]);
  });
});
