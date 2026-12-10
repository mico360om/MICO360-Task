import type { PrismaClient } from '@prisma/client';

/**
 * 1.34.1 (review 7 Dec 2026, row 14): sign-in records grew without limit — every open browser adds a refresh
 * token about every 15 minutes and nothing removed old ones, nor used one-time codes and sign-in challenges.
 * Once a day (server.ts, on one instance) what ended more than `SIGN_IN_RETENTION_DAYS` ago goes:
 *  - refresh tokens expired before then — revoked ones too only once expired (1.34.1 final review, 10 Dec 2026:
 *    reuse of a rotated token is caught for its whole life, so its row must last as long). A family that is still signed in
 *    keeps its FIRST token, because Your devices shows "signed in" from it (prisma-device-store).
 *  - one-time codes (login_otps) expired before then; an unused invitation link stays until the hourly
 *    invitation sweep has ended and audited it (users/invitation-sweep).
 *  - sign-in challenges expired before then.
 * The rate limits read at most the last day of codes and challenges, so they never miss a row that goes.
 */
export const SIGN_IN_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 1000;

export interface SignInPruneResult {
  refreshTokens: number;
  codes: number;
  challenges: number;
}

export async function pruneSignInRecords(prisma: PrismaClient, now: Date = new Date(), batch: number = BATCH): Promise<SignInPruneResult> {
  const cutoff = new Date(now.getTime() - SIGN_IN_RETENTION_DAYS * DAY_MS);
  // 1.34.1 (final review, 10 Dec 2026): by its expiry alone — a rotated (revoked) token deleted 7 days after its
  // revoke could be replayed unnoticed (reuse detection needs the row) for the rest of its life. It goes 7 days
  // after it expired, whether revoked or not.
  const ended = { expiresAt: { lt: cutoff } };

  let refreshTokens = 0;
  let after: string | undefined;
  for (;;) {
    const rows = await prisma.refreshToken.findMany({
      where: { ...ended, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, familyId: true, createdAt: true },
      orderBy: { id: 'asc' },
      take: batch,
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.id;
    const families = [...new Set(rows.map((r) => r.familyId).filter((f): f is string => f !== null))];
    // A family with any token not ended that long ago is still in use: its first token stays.
    const alive = new Set(
      families.length === 0
        ? []
        : (
            await prisma.refreshToken.findMany({
              where: { familyId: { in: families }, expiresAt: { gte: cutoff }, OR: [{ revokedAt: null }, { revokedAt: { gte: cutoff } }] },
              select: { familyId: true },
              distinct: ['familyId'],
            })
          ).map((r) => r.familyId!),
    );
    const aliveFamilies = families.filter((f) => alive.has(f));
    const firsts = new Map(
      aliveFamilies.length === 0
        ? []
        : (await prisma.refreshToken.groupBy({ by: ['familyId'], where: { familyId: { in: aliveFamilies } }, _min: { createdAt: true } })).map((g) => [
            g.familyId!,
            g._min.createdAt!.getTime(),
          ]),
    );
    const gone = rows.filter((r) => !(r.familyId && alive.has(r.familyId) && firsts.get(r.familyId) === r.createdAt.getTime())).map((r) => r.id);
    if (gone.length) refreshTokens += (await prisma.refreshToken.deleteMany({ where: { id: { in: gone }, ...ended } })).count;
    if (rows.length < batch) break;
  }

  const codes = (
    await prisma.loginOtp.deleteMany({
      where: { expiresAt: { lt: cutoff }, OR: [{ purpose: { not: 'WELCOME' } }, { consumedAt: { not: null } }] },
    })
  ).count;
  const challenges = (await prisma.signInChallenge.deleteMany({ where: { expiresAt: { lt: cutoff } } })).count;
  return { refreshTokens, codes, challenges };
}
