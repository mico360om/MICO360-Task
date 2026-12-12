import type { PrismaClient } from '@prisma/client';
import type { DeviceStore, SignInRow } from './device-store';

/**
 * 1.28 Your devices on Prisma. A family's live token is its newest (each renewal revokes the one before), so
 * it gives the last use, browser and address; the family's first token gives when it signed in.
 */
export function createPrismaDeviceStore(prisma: PrismaClient): DeviceStore {
  return {
    async liveSignIns(userId, now) {
      const live = await prisma.refreshToken.findMany({
        // Sign in as (12 Dec 2026): a session an administrator started as this person is never listed (they aren't told).
        where: { userId, revokedAt: null, expiresAt: { gt: now }, familyId: { not: null }, OR: [{ purpose: null }, { purpose: { not: 'impersonation' } }] },
        select: { familyId: true, purpose: true, createdAt: true, userAgent: true, ip: true },
        orderBy: { createdAt: 'desc' },
      });
      // Normally one live token per family; a renewal racing another tab can leave two for a moment.
      const newest = new Map<string, (typeof live)[number]>();
      for (const t of live) if (!newest.has(t.familyId!)) newest.set(t.familyId!, t);
      if (newest.size === 0) return [];
      const firsts = await prisma.refreshToken.groupBy({
        by: ['familyId'],
        where: { userId, familyId: { in: [...newest.keys()] } },
        _min: { createdAt: true },
      });
      const firstOf = new Map(firsts.map((f) => [f.familyId!, f._min.createdAt]));
      return [...newest.values()].map(
        (t): SignInRow => ({
          familyId: t.familyId!,
          purpose: t.purpose === 'biometric' ? 'biometric' : null,
          firstAt: firstOf.get(t.familyId!) ?? t.createdAt,
          lastAt: t.createdAt,
          userAgent: t.userAgent,
          ip: t.ip,
        }),
      );
    },

    async endSignIns(userId, familyIds, at) {
      if (familyIds.length === 0) return;
      await prisma.$transaction([
        prisma.refreshToken.updateMany({ where: { userId, familyId: { in: familyIds }, revokedAt: null }, data: { revokedAt: at } }),
        prisma.endedSession.createMany({ data: familyIds.map((familyId) => ({ familyId, userId, endedAt: at })), skipDuplicates: true }),
        prisma.deviceToken.deleteMany({ where: { userId, familyId: { in: familyIds } } }),
        prisma.webPushSubscription.deleteMany({ where: { userId, familyId: { in: familyIds } } }),
      ]);
    },

    async isEnded(familyId) {
      return (await prisma.endedSession.count({ where: { familyId } })) > 0;
    },

    async pruneEnded(before) {
      const { count } = await prisma.endedSession.deleteMany({ where: { endedAt: { lt: before } } });
      return count;
    },
  };
}
