import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaSiteAlertFacts, SITE_WATCH_ID } from '../../src/modules/site-alerts/prisma-site-alerts';
import { secretBoxFromEnv } from '../../src/modules/settings/secret-box';
import { openDb, readSetup, runOnce } from '../../scripts/site-watchdog.mjs';

// Site-down alert (Dec 2026) on a real database (TEST_DATABASE_URL, migrations applied) — run on MySQL 8 and MariaDB 11.8:
// the Error log's last 15 minutes as the sweep counts them, and the standalone site check reading the SMS set-up,
// logging its SMS and writing its heartbeat with the database driver alone. Only this file's rows are made and removed.

const URL = process.env.TEST_DATABASE_URL!;
const prisma = createPrismaClient(URL);
const MAIL = '@site-alerts.test';
const FP = (n: number) => `sitealerts${String(n).padStart(54, '0')}`;
const JWT = 'site-alerts-db-test-jwt-secret-0123456789';
const SMS_KEYS = ['sms.gateways', 'sms.kinds', 'sms.countries'];

let savedSettings: { key: string; value: unknown }[] = [];

async function clean() {
  await prisma.errorGroup.deleteMany({ where: { fingerprint: { startsWith: 'sitealerts' } } });
  const users = await prisma.user.findMany({ where: { email: { endsWith: MAIL } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.smsMessage.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.siteWatch.deleteMany({ where: { id: SITE_WATCH_ID } });
}

beforeAll(async () => {
  await prisma.$connect();
  savedSettings = (await prisma.systemSetting.findMany({ where: { key: { in: SMS_KEYS } } })).map((s) => ({ key: s.key, value: s.value }));
});
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.systemSetting.deleteMany({ where: { key: { in: SMS_KEYS } } });
  for (const s of savedSettings) await prisma.systemSetting.create({ data: { key: s.key, value: s.value as never } });
  await prisma.$disconnect();
});

async function group(n: number, kind: string, opts: { firstSeenAt: Date; lastSeenAt: Date; count: number; status?: string; events?: { at: Date; count?: number }[] }) {
  return prisma.errorGroup.create({
    data: {
      fingerprint: FP(n),
      kind,
      title: `Site alerts test ${n}`,
      count: opts.count,
      firstSeenAt: opts.firstSeenAt,
      lastSeenAt: opts.lastSeenAt,
      status: opts.status ?? 'OPEN',
      events: { create: (opts.events ?? []).map((e) => ({ at: e.at, kind, message: 'x', count: e.count ?? 1 })) },
    },
  });
}

describe('the Error log’s last 15 minutes (database)', () => {
  it('counts a new row in full, an older one by its occurrences in the window; leaves out network, blocked, update and fixed rows', async () => {
    const now = new Date();
    const ago = (min: number) => new Date(now.getTime() - min * 60_000);
    const since = ago(15);
    const facts = createPrismaSiteAlertFacts(prisma);
    const before = await facts.errors(since, ago(60));
    // New in the window: all 7 count.
    await group(1, 'SERVER', { firstSeenAt: ago(10), lastSeenAt: ago(1), count: 7, events: [{ at: ago(1) }] });
    // Old (seen yesterday), 3 occurrences in the window (one of them a batch of 2) and 1 before it.
    await group(2, 'SERVER', { firstSeenAt: ago(60 * 24), lastSeenAt: ago(2), count: 500, events: [{ at: ago(20) }, { at: ago(5) }, { at: ago(2), count: 2 }] });
    await group(3, 'ERROR', { firstSeenAt: ago(12), lastSeenAt: ago(3), count: 4, events: [{ at: ago(3) }] });
    await group(4, 'NETWORK', { firstSeenAt: ago(12), lastSeenAt: ago(3), count: 40 });
    await group(5, 'BLOCKED', { firstSeenAt: ago(12), lastSeenAt: ago(3), count: 40 });
    await group(6, 'UPDATE', { firstSeenAt: ago(12), lastSeenAt: ago(3), count: 40 });
    await group(7, 'SERVER', { firstSeenAt: ago(12), lastSeenAt: ago(3), count: 40, status: 'FIXED' });
    // Not in the window at all.
    await group(8, 'SERVER', { firstSeenAt: ago(50), lastSeenAt: ago(40), count: 9, events: [{ at: ago(40) }] });
    const f = await facts.errors(since, ago(60));
    expect(f.server - before.server).toBe(7 + 3);
    expect(f.any - before.any).toBe(7 + 3 + 4);
    // New server errors within the hour (any time in it), most first.
    const mine = f.newServer.filter((g) => g.title.startsWith('Site alerts test'));
    expect(mine.map((g) => [g.title, g.count])).toEqual([
      ['Site alerts test 8', 9],
      ['Site alerts test 1', 7],
    ]);
  });

  it('no site check yet: null; the script’s heartbeat is read back', async () => {
    const facts = createPrismaSiteAlertFacts(prisma);
    expect(await facts.watch()).toBeNull();
  });
});

describe('the site check on a real database (the driver alone)', () => {
  it('reads the SMS set-up and the administrators, logs its SMS in the SMS log and writes its heartbeat', async () => {
    const box = secretBoxFromEnv({ JWT_ACCESS_SECRET: JWT });
    const details = { serverUrl: 'https://sms.fabrikam.example/3rdparty/v1', username: 'gw', password: box.encrypt('gw-pass'), signingKey: null, enabled: true, detailsId: 'd1', testedDetailsId: 'd1', webhooks: [], updatedAt: new Date().toISOString(), updatedById: null };
    await prisma.systemSetting.deleteMany({ where: { key: { in: SMS_KEYS } } });
    await prisma.systemSetting.create({ data: { key: 'sms.gateways', value: { gateways: [{ id: 'g1', name: 'Office phone', order: 0, isDefault: true, active: true, details }] } } });
    await prisma.systemSetting.create({ data: { key: 'sms.kinds', value: { meeting: false, signIn: true, approval: false, urgentOverdue: false, system: true, approvalHours: 24 } } });
    const adminRole = await prisma.role.upsert({ where: { name: 'ADMIN' }, update: {}, create: { name: 'ADMIN' } });
    const empRole = await prisma.role.upsert({ where: { name: 'EMPLOYEE' }, update: {}, create: { name: 'EMPLOYEE' } });
    const mk = (name: string, role: string, extra: Record<string, unknown> = {}) =>
      prisma.user.create({ data: { email: `${name}${MAIL}`, username: `sitealerts-${name}`, passwordHash: 'x', firstName: name, lastName: 'T', smsPhone: '+96891234567', smsUrgent: true, smsSystem: true, roles: { create: { roleId: role } }, ...extra } });
    const ada = await mk('ada', adminRole.id);
    await mk('bo', adminRole.id, { smsSystem: false });
    await mk('cy', adminRole.id, { status: 'INACTIVE' });
    await mk('di', empRole.id);

    const db = await openDb(URL);
    try {
      const setup = await readSetup(db);
      expect(setup.sms.on).toBe(true);
      expect(setup.sms.gateways.map((g) => g.name)).toEqual(['Office phone']);
      const mine = setup.people.filter((p) => p.email?.endsWith(MAIL));
      expect(mine.map((p) => [p.email, p.phone])).toEqual(
        expect.arrayContaining([
          [`ada${MAIL}`, '+96891234567'],
          [`bo${MAIL}`, null],
        ]),
      );
      expect(mine).toHaveLength(2);
    } finally {
      await db.end();
    }

    const dir = mkdtempSync(path.join(tmpdir(), 'wd-db-'));
    const sent: { auth: string; text: string; id: string }[] = [];
    const fake = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/v1/health')) return new Response('', { status: 502 });
      if (url === 'https://sms.fabrikam.example/3rdparty/v1/messages') {
        const b = JSON.parse(String(init!.body));
        sent.push({ auth: String((init!.headers as Record<string, string>).authorization), text: b.textMessage.text, id: b.id });
        return new Response(JSON.stringify({ id: b.id, state: 'Pending' }), { status: 202 });
      }
      throw new Error(`unexpected ${url}`);
    };
    const env = { DATABASE_URL: URL, APP_URL: 'https://tasks.contoso.example', JWT_ACCESS_SECRET: JWT, EMAIL_OUTBOX_DIR: path.join(dir, 'mail'), COMPANY_TIMEZONE: 'Asia/Muscat' };
    const t0 = new Date(Math.floor(Date.now() / 1000) * 1000);
    const stateFile = path.join(dir, 'state.json');
    await runOnce({ env, stateFile, now: t0, fetchImpl: fake });
    const second = await runOnce({ env, stateFile, now: new Date(t0.getTime() + 5 * 60_000), fetchImpl: fake });
    expect(second).toMatchObject({ ok: false, send: 'down' });
    const toAda = sent.filter((s) => s.auth === `Basic ${Buffer.from('gw:gw-pass').toString('base64')}`);
    expect(toAda.length).toBeGreaterThanOrEqual(1);

    const row = await prisma.smsMessage.findFirst({ where: { userId: ada.id } });
    expect(row).toMatchObject({ kind: 'SYSTEM', status: 'SENT', phone: '+96891234567', gateway: 'g1', gatewayName: 'Office phone', refId: 'system:site', attempts: 1 });
    expect(row!.text).toMatch(/^MICO360 alert: tasks\.contoso\.example is not answering since/);
    expect(row!.acceptedAt!.getTime()).toBe(t0.getTime() + 5 * 60_000);
    expect(sent.some((s) => s.id === row!.id)).toBe(true);

    const hb = await createPrismaSiteAlertFacts(prisma).watch();
    expect(hb).toMatchObject({ ok: false, detail: 'The site answered 502.', lastAlert: 'DOWN' });
    expect(hb!.checkedAt.getTime()).toBe(t0.getTime() + 5 * 60_000);
    expect(hb!.downSince!.getTime()).toBe(t0.getTime());
    const raw = await prisma.siteWatch.findUnique({ where: { id: SITE_WATCH_ID } });
    expect(raw).toMatchObject({ failsInARow: 2, siteUrl: 'https://tasks.contoso.example' });
  });
});
