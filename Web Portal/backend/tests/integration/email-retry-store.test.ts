import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaEmailLogStore } from '../../src/modules/email/prisma-email-event-store';
import { createPrismaEmailLogReader, createPrismaEmailRetryStore } from '../../src/modules/email/prisma-email-retry-store';
import { createEmailRetrier } from '../../src/modules/email/email-retry';
import { pruneByDataPolicy } from '../../src/modules/data-policy/retention';

// Failed emails tried again + the Email log page (owner, 12 Dec 2026), on a real database (TEST_DATABASE_URL).
// Only this file's rows (addresses ending in @retry-dev.test) are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const DOMAIN = '@retry-dev.test';
const T0 = new Date('2027-01-10T08:00:00.000Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
const clean = () => prisma.emailLog.deleteMany({ where: { toAddress: { endsWith: DOMAIN } } });
const payload = JSON.stringify({ subject: 'Task assigned', html: '<p>Hi</p>' });

async function row(data: { to?: string; status?: 'SENT' | 'FAILED' | 'QUEUED'; template?: string; createdAt?: Date; nextAttemptAt?: Date | null; payload?: string | null; attempts?: number }) {
  return prisma.emailLog.create({
    data: {
      toAddress: data.to ?? `ada${DOMAIN}`,
      template: data.template ?? 'task-assigned',
      subject: 'Task assigned',
      status: data.status ?? 'QUEUED',
      createdAt: data.createdAt ?? T0,
      nextAttemptAt: data.nextAttemptAt === undefined ? min(1) : data.nextAttemptAt,
      payload: data.payload === undefined ? payload : data.payload,
      attempts: data.attempts ?? 1,
    },
  });
}

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('the email log keeps queued emails', () => {
  it('records a queued email with its tries, next try and copy', async () => {
    const log = createPrismaEmailLogStore(prisma);
    expect(log.keepsContent).toBe(true);
    await log.record({ toAddress: `ada${DOMAIN}`, template: 'mention', subject: 'You were mentioned', status: 'QUEUED', attempts: 1, nextAttemptAt: min(1), error: 'The mail service had a problem (HTTP 503).', payload });
    const saved = await prisma.emailLog.findFirstOrThrow({ where: { toAddress: `ada${DOMAIN}` } });
    expect(saved).toMatchObject({ status: 'QUEUED', attempts: 1, nextAttemptAt: min(1), payload, error: 'The mail service had a problem (HTTP 503).' });
  });
});

describe('the retry store (claims, like the SMS outbox)', () => {
  it('lists only waiting emails whose time has come', async () => {
    const due = await row({});
    await row({ nextAttemptAt: min(30) });
    await row({ status: 'FAILED' });
    const store = createPrismaEmailRetryStore(prisma);
    const rows = (await store.due(min(2), 50)).filter((r) => r.toAddress.endsWith(DOMAIN));
    expect(rows.map((r) => r.id)).toEqual([due.id]);
  });

  it('only one of two claims wins; a stale claim can be taken again; the outcome needs the claim', async () => {
    const r = await row({});
    const store = createPrismaEmailRetryStore(prisma);
    expect(await store.claim(r.id, min(2), min(-8))).toBe(true);
    expect(await store.claim(r.id, min(2), min(-8))).toBe(false);
    expect(await store.settle(r.id, min(3), { status: 'SENT', attempts: 2, nextAttemptAt: null, error: null })).toBe(false);
    // 11 minutes later the claim is stale (a server stopped mid-send).
    expect(await store.claim(r.id, min(13), min(3))).toBe(true);
    expect(await store.settle(r.id, min(13), { status: 'SENT', attempts: 2, nextAttemptAt: null, error: null, providerMessageId: 'mj-1', payload: null })).toBe(true);
    expect(await prisma.emailLog.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: 'SENT', attempts: 2, claimedAt: null, payload: null, providerMessageId: 'mj-1' });
  });

  it('Send again takes only a failed email that still has its copy', async () => {
    const failed = await row({ status: 'FAILED', nextAttemptAt: null });
    const bare = await row({ status: 'FAILED', nextAttemptAt: null, payload: null });
    const store = createPrismaEmailRetryStore(prisma);
    expect(await store.claimForResend(bare.id, min(5), min(-5))).toBeNull();
    expect((await store.claimForResend(failed.id, min(5), min(-5)))?.id).toBe(failed.id);
    expect(await store.claimForResend(failed.id, min(5), min(-5))).toBeNull();
  });

  it('two sweeps on the real table send a due email once', async () => {
    const r = await row({});
    const sent: string[] = [];
    const transport = { async send(input: { to: string }) { sent.push(input.to); await new Promise((x) => setTimeout(x, 20)); return { ok: true, status: 200 }; } };
    const store = createPrismaEmailRetryStore(prisma);
    await Promise.all([createEmailRetrier({ transport, store, now: () => min(2) }).run(), createEmailRetrier({ transport, store, now: () => min(2) }).run()]);
    expect(sent.filter((t) => t.endsWith(DOMAIN))).toHaveLength(1);
    expect((await prisma.emailLog.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('SENT');
  });
});

describe('the Email log page', () => {
  it('pages newest first and filters by status, type, dates and recipient', async () => {
    await row({ to: `ada${DOMAIN}`, status: 'SENT', template: 'mention', createdAt: day(-3), payload: null });
    const failed = await row({ to: `bo.northwind${DOMAIN}`, status: 'FAILED', template: 'task-assigned', createdAt: day(-2), nextAttemptAt: null });
    const waiting = await row({ to: `cy${DOMAIN}`, status: 'QUEUED', template: 'meeting-invite', createdAt: day(-1), attempts: 3 });
    const reader = createPrismaEmailLogReader(prisma);
    const mine = { q: DOMAIN };

    const all = await reader.list(mine, { skip: 0, take: 2 });
    expect(all.total).toBe(3);
    expect(all.rows.map((r) => r.toAddress)).toEqual([`cy${DOMAIN}`, `bo.northwind${DOMAIN}`]);
    expect(all.rows[0]).toMatchObject({ status: 'QUEUED', attempts: 3, canResend: false });
    expect(all.rows[1]).toMatchObject({ id: failed.id, status: 'FAILED', canResend: true });
    expect((await reader.list(mine, { skip: 2, take: 2 })).rows).toHaveLength(1);

    expect((await reader.list({ ...mine, statuses: ['QUEUED'] }, { skip: 0, take: 50 })).rows.map((r) => r.id)).toEqual([waiting.id]);
    expect((await reader.list({ ...mine, templates: ['task-assigned'] }, { skip: 0, take: 50 })).rows.map((r) => r.id)).toEqual([failed.id]);
    expect((await reader.list({ ...mine, from: day(-2), to: day(-1) }, { skip: 0, take: 50 })).rows.map((r) => r.id)).toEqual([failed.id]);
    expect((await reader.list({ q: 'BO.NORTHWIND' }, { skip: 0, take: 50 })).rows.map((r) => r.id)).toEqual([failed.id]);
    expect(await reader.templates()).toEqual(expect.arrayContaining(['mention', 'task-assigned', 'meeting-invite']));
  });
});

describe('the 90-day clean-up', () => {
  it('never deletes an email still waiting to be tried again', async () => {
    const waiting = await row({ createdAt: day(-100) });
    const old = await row({ status: 'SENT', createdAt: day(-100), payload: null });
    await pruneByDataPolicy(prisma, T0);
    expect(await prisma.emailLog.count({ where: { id: waiting.id } })).toBe(1);
    expect(await prisma.emailLog.count({ where: { id: old.id } })).toBe(0);
  });
});
