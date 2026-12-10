import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { pruneSignInRecords } from '../../src/modules/auth/sign-in-retention';
import { createPrismaDeviceStore } from '../../src/modules/devices/prisma-device-store';

// 1.34.1 (review 7 Dec 2026, row 14): the daily sign-in clean-up on a real database (TEST_DATABASE_URL,
// migrations applied). Only this file's people (emails ending in @sir-dev.test) are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const DOMAIN = '@sir-dev.test';
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-03-01T08:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
let n = 0;

async function person(name: string) {
  return prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `sir-dev-${name}`, passwordHash: 'x', firstName: name, lastName: 'T' } });
}
async function token(userId: string, t: { familyId?: string | null; createdAt: Date; expiresAt: Date; revokedAt?: Date | null }) {
  n += 1;
  return prisma.refreshToken.create({
    data: { userId, tokenHash: `sir-dev-${Date.now()}-${n}`, familyId: t.familyId ?? null, createdAt: t.createdAt, expiresAt: t.expiresAt, revokedAt: t.revokedAt ?? null },
  });
}
async function clean() {
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}
const exists = async (id: string) => (await prisma.refreshToken.count({ where: { id } })) === 1;

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('daily sign-in clean-up', () => {
  // 1.34.1 (final review, 10 Dec 2026): a revoked (rotated) token stays until 7 days after its own expiry — reuse of a
  // stolen token is detected (its family revoked) for as long as the token could be used at all.
  it('removes refresh tokens that expired more than 7 days ago; a revoked one stays until then', async () => {
    const ada = await person('ada');
    const oldExpired = await token(ada.id, { createdAt: ago(60), expiresAt: ago(30) });
    const oldRevoked = await token(ada.id, { createdAt: ago(20), expiresAt: ago(-10), revokedAt: ago(8) });
    const revokedExpired = await token(ada.id, { createdAt: ago(40), expiresAt: ago(8), revokedAt: ago(39) });
    const recentRevoked = await token(ada.id, { createdAt: ago(3), expiresAt: ago(-27), revokedAt: ago(2) });
    const recentExpired = await token(ada.id, { createdAt: ago(40), expiresAt: ago(6) });
    const live = await token(ada.id, { createdAt: ago(1), expiresAt: ago(-29) });

    const r = await pruneSignInRecords(prisma, NOW);

    expect(r.refreshTokens).toBe(2);
    expect(await exists(oldExpired.id)).toBe(false);
    expect(await exists(revokedExpired.id)).toBe(false);
    expect(await exists(oldRevoked.id)).toBe(true);
    expect(await exists(recentRevoked.id)).toBe(true);
    expect(await exists(recentExpired.id)).toBe(true);
    expect(await exists(live.id)).toBe(true);
  });

  it('a sign-in still in use keeps its first token, so Your devices still shows when it signed in', async () => {
    const ada = await person('ada');
    const fam = `sir-fam-${Date.now()}`;
    const first = await token(ada.id, { familyId: fam, createdAt: ago(50), expiresAt: ago(20), revokedAt: ago(49) });
    const middle = await token(ada.id, { familyId: fam, createdAt: ago(30), expiresAt: ago(10), revokedAt: ago(29) });
    // Rotated, but it could still be used (not expired): kept, so a reuse is still caught.
    const rotated = await token(ada.id, { familyId: fam, createdAt: ago(10), expiresAt: ago(-20), revokedAt: ago(9) });
    const newest = await token(ada.id, { familyId: fam, createdAt: ago(0.01), expiresAt: ago(-30) });
    // A finished sign-in goes whole.
    const done = `sir-done-${Date.now()}`;
    const doneFirst = await token(ada.id, { familyId: done, createdAt: ago(80), expiresAt: ago(40), revokedAt: ago(79) });
    const doneLast = await token(ada.id, { familyId: done, createdAt: ago(79), expiresAt: ago(40), revokedAt: ago(41) });

    // Small batches: the walk carries on past a batch that only holds kept tokens.
    const r = await pruneSignInRecords(prisma, NOW, 1);

    expect(r.refreshTokens).toBe(3);
    expect(await exists(first.id)).toBe(true);
    expect(await exists(middle.id)).toBe(false);
    expect(await exists(rotated.id)).toBe(true);
    expect(await exists(newest.id)).toBe(true);
    expect(await exists(doneFirst.id)).toBe(false);
    expect(await exists(doneLast.id)).toBe(false);
    const [row] = await createPrismaDeviceStore(prisma).liveSignIns(ada.id, NOW);
    expect(row!.firstAt.getTime()).toBe(ago(50).getTime());
  });

  it('removes one-time codes and sign-in challenges that expired more than 7 days ago; an unended invitation waits for its sweep', async () => {
    const ada = await person('ada');
    const code = (purpose: 'LOGIN' | 'PASSWORD_RESET' | 'WELCOME', expiresAt: Date, consumedAt: Date | null = null) =>
      prisma.loginOtp.create({ data: { userId: ada.id, codeHash: `sir-${Math.random()}`, purpose, expiresAt, consumedAt, createdAt: new Date(expiresAt.getTime() - DAY) } });
    const oldLogin = await code('LOGIN', ago(9));
    const oldReset = await code('PASSWORD_RESET', ago(9), ago(9.5));
    const oldWelcomeEnded = await code('WELCOME', ago(9), ago(9));
    const oldWelcomeOpen = await code('WELCOME', ago(9));
    const recentLogin = await code('LOGIN', ago(1));
    const challenge = (expiresAt: Date) =>
      prisma.signInChallenge.create({
        data: { userId: ada.id, kind: 'VERIFY_EMAIL', tokenHash: `sir-${Math.random()}`.slice(0, 60), codeHash: 'x', sentTo: `ada${DOMAIN}`, lastSentAt: expiresAt, expiresAt },
      });
    const oldChallenge = await challenge(ago(8));
    const recentChallenge = await challenge(ago(2));

    const r = await pruneSignInRecords(prisma, NOW);

    expect(r.codes).toBeGreaterThanOrEqual(3);
    const codes = new Set((await prisma.loginOtp.findMany({ where: { userId: ada.id }, select: { id: true } })).map((c) => c.id));
    expect(codes.has(oldLogin.id)).toBe(false);
    expect(codes.has(oldReset.id)).toBe(false);
    expect(codes.has(oldWelcomeEnded.id)).toBe(false);
    expect(codes.has(oldWelcomeOpen.id)).toBe(true);
    expect(codes.has(recentLogin.id)).toBe(true);
    const challenges = new Set((await prisma.signInChallenge.findMany({ where: { userId: ada.id }, select: { id: true } })).map((c) => c.id));
    expect(challenges.has(oldChallenge.id)).toBe(false);
    expect(challenges.has(recentChallenge.id)).toBe(true);
  });
});
