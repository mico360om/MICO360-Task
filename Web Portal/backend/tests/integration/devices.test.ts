import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaDeviceStore } from '../../src/modules/devices/prisma-device-store';
import { createPrismaRefreshTokenStore } from '../../src/modules/auth/prisma-refresh-token-store';
import { createTokenService, hashRefreshToken } from '../../src/modules/auth/token-service';

// 1.28 Your devices on a real database (TEST_DATABASE_URL, migrations applied). Only this file's people
// (emails ending in @pcd-dev.test) are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const store = createPrismaDeviceStore(prisma);
const tokens = createTokenService({ accessSecret: 'a', refreshSecret: 'r', accessTtl: 900, refreshTtl: 3600, refreshStore: createPrismaRefreshTokenStore(prisma) });
const DOMAIN = '@pcd-dev.test';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0';

async function person(name: string) {
  return prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `pcd-dev-${name}`, passwordHash: 'x', firstName: name, lastName: 'T' } });
}
async function clean() {
  const people = await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } });
  await prisma.endedSession.deleteMany({ where: { userId: { in: people.map((p) => p.id) } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}
const familyOf = async (refreshToken: string) => (await prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash: hashRefreshToken(refreshToken) } })).familyId!;

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('Prisma device store', () => {
  it('lists each live sign-in once: first signed in, the newest renewal’s browser and address', async () => {
    const ada = await person('ada');
    const a = await tokens.issueTokens({ id: ada.id, roles: [] }, { client: { userAgent: 'old browser', ip: '198.51.100.1' } });
    const fam = await familyOf(a.refreshToken);
    // A renewal (rotation) from somewhere else: the family's newest token says where it was last used.
    const spent = await tokens.rotateRefreshToken(a.refreshToken);
    expect(spent.ok).toBe(true);
    await tokens.issueTokens({ id: ada.id, roles: [] }, { familyId: fam, client: { userAgent: CHROME, ip: '203.0.113.7' } });
    const b = await tokens.issueTokens({ id: ada.id, roles: [] }, { client: { userAgent: 'okhttp/4.12.0', ip: '192.0.2.5' } });
    await tokens.issueBiometricKey({ id: ada.id, roles: [] }, { userAgent: 'okhttp/4.12.0', ip: '192.0.2.5' });
    // An ended (logged-out) sign-in is not listed.
    const c = await tokens.issueTokens({ id: ada.id, roles: [] });
    await tokens.endSession(c.refreshToken);

    const rows = await store.liveSignIns(ada.id, new Date());
    expect(rows).toHaveLength(3);
    const web = rows.find((r) => r.familyId === fam)!;
    expect(web).toMatchObject({ purpose: null, userAgent: CHROME, ip: '203.0.113.7' });
    expect(web.firstAt.getTime()).toBeLessThanOrEqual(web.lastAt.getTime());
    const famB = await familyOf(b.refreshToken);
    expect(rows.find((r) => r.familyId === famB)).toMatchObject({ purpose: null, userAgent: 'okhttp/4.12.0', ip: '192.0.2.5' });
    expect(rows.filter((r) => r.purpose === 'biometric')).toHaveLength(1);
  });

  it('ending sign-ins revokes their tokens, records them and removes their push registrations', async () => {
    const ada = await person('ada');
    const bob = await person('bob');
    const a = await tokens.issueTokens({ id: ada.id, roles: [] });
    const keep = await tokens.issueTokens({ id: ada.id, roles: [] });
    const famA = await familyOf(a.refreshToken);
    const famKeep = await familyOf(keep.refreshToken);
    await prisma.deviceToken.create({ data: { userId: ada.id, token: 'pcd-dev-fcm-1', familyId: famA } });
    await prisma.deviceToken.create({ data: { userId: ada.id, token: 'pcd-dev-fcm-2', familyId: famKeep } });
    await prisma.webPushSubscription.create({ data: { userId: ada.id, endpointHash: 'a'.repeat(64), endpoint: 'https://push.example/a', p256dh: 'k', auth: 'x', familyId: famA } });
    // Someone else's row in the same family id can't be touched through Ada.
    await prisma.webPushSubscription.create({ data: { userId: bob.id, endpointHash: 'b'.repeat(64), endpoint: 'https://push.example/b', p256dh: 'k', auth: 'x', familyId: famA } });

    await store.endSignIns(ada.id, [famA], new Date());
    expect(await tokens.refreshTokenValid(a.refreshToken)).toBe(false);
    expect(await tokens.refreshTokenValid(keep.refreshToken)).toBe(true);
    expect(await store.isEnded(famA)).toBe(true);
    expect(await store.isEnded(famKeep)).toBe(false);
    expect((await prisma.deviceToken.findMany({ where: { userId: ada.id } })).map((d) => d.token)).toEqual(['pcd-dev-fcm-2']);
    expect(await prisma.webPushSubscription.count({ where: { userId: ada.id } })).toBe(0);
    expect(await prisma.webPushSubscription.count({ where: { userId: bob.id } })).toBe(1);
    // Ending it again is harmless.
    await store.endSignIns(ada.id, [famA], new Date());
    expect((await store.liveSignIns(ada.id, new Date())).map((r) => r.familyId)).toEqual([famKeep]);
  });

  it('pruneEnded forgets old ended sign-ins only', async () => {
    const ada = await person('ada');
    await prisma.endedSession.create({ data: { familyId: 'pcd-dev-old', userId: ada.id, endedAt: new Date(Date.now() - 3 * 86400_000) } });
    await prisma.endedSession.create({ data: { familyId: 'pcd-dev-new', userId: ada.id } });
    expect(await store.pruneEnded(new Date(Date.now() - 86400_000))).toBeGreaterThanOrEqual(1);
    expect(await store.isEnded('pcd-dev-old')).toBe(false);
    expect(await store.isEnded('pcd-dev-new')).toBe(true);
  });
});
