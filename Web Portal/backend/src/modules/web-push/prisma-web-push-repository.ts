import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { WebPushRepository } from './web-push-repository';

const hashOf = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');

/** 1.28 Web Push subscriptions on Prisma: the endpoint (TEXT) is found by its SHA-256 (unique). */
export function createPrismaWebPushRepository(prisma: PrismaClient): WebPushRepository {
  return {
    async save(d) {
      const endpointHash = hashOf(d.endpoint);
      const fields = { userId: d.userId, p256dh: d.p256dh, auth: d.auth, familyId: d.familyId, userAgent: d.userAgent, lastSeenAt: new Date() };
      await prisma.webPushSubscription.upsert({ where: { endpointHash }, create: { endpointHash, endpoint: d.endpoint, ...fields }, update: fields });
    },
    async remove(userId, endpoint) {
      await prisma.webPushSubscription.deleteMany({ where: { endpointHash: hashOf(endpoint), userId } });
    },
    async removeEndpoint(endpoint) {
      await prisma.webPushSubscription.deleteMany({ where: { endpointHash: hashOf(endpoint) } });
    },
    async listForUser(userId) {
      return prisma.webPushSubscription.findMany({
        where: { userId },
        select: { id: true, userId: true, endpoint: true, p256dh: true, auth: true, familyId: true },
        orderBy: { lastSeenAt: 'desc' },
        take: 20,
      });
    },
    async removeForUser(userId) {
      return (await prisma.webPushSubscription.deleteMany({ where: { userId } })).count;
    },
    async ownerOf(endpoint) {
      return prisma.webPushSubscription.findUnique({ where: { endpointHash: hashOf(endpoint) }, select: { userId: true, familyId: true } });
    },
    async signInLive(userId, familyId) {
      const live = await prisma.refreshToken.count({ where: { userId, revokedAt: null, expiresAt: { gt: new Date() }, ...(familyId ? { familyId } : {}) } });
      return live > 0;
    },
  };
}
