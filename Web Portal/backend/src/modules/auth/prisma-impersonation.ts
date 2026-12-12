import type { PrismaClient } from '@prisma/client';
import type { ImpersonationRouteDeps, ImpersonationTarget } from './impersonation';

/** Sign in as (12 Dec 2026) on Prisma: the account to sign in as, the administrator, and ended sessions. */
export function createPrismaSignInAs(prisma: PrismaClient): Pick<ImpersonationRouteDeps, 'targets' | 'admins' | 'endedSessions'> {
  const roleNames = { roles: { select: { role: { select: { name: true } } } } } as const;
  return {
    async targets(id): Promise<ImpersonationTarget | null> {
      const u = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          username: true,
          email: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          tokenVersion: true,
          status: true,
          deletedAt: true,
          emailVerifiedAt: true,
          lockedUntil: true,
          invitationCancelledAt: true,
          ...roleNames,
        },
      });
      if (!u) return null;
      return {
        id: u.id,
        username: u.username,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        avatarUrl: u.avatarUrl,
        roles: u.roles.map((r) => r.role.name),
        tokenVersion: u.tokenVersion,
        status: u.status,
        deleted: u.deletedAt !== null,
        emailVerifiedAt: u.emailVerifiedAt,
        lockedUntil: u.lockedUntil,
        invitationCancelledAt: u.invitationCancelledAt,
      };
    },
    async admins(id) {
      const u = await prisma.user.findUnique({ where: { id }, select: { id: true, firstName: true, lastName: true, username: true, tokenVersion: true, status: true, deletedAt: true, ...roleNames } });
      if (!u) return null;
      return {
        id: u.id,
        name: `${u.firstName} ${u.lastName}`.trim() || u.username,
        roles: u.roles.map((r) => r.role.name),
        tokenVersion: u.tokenVersion,
        active: u.status === 'ACTIVE' && u.deletedAt === null,
      };
    },
    endedSessions: {
      async end(familyId, userId, at) {
        await prisma.endedSession.createMany({ data: [{ familyId, userId, endedAt: at }], skipDuplicates: true });
      },
      async isEnded(familyId) {
        return (await prisma.endedSession.count({ where: { familyId } })) > 0;
      },
    },
  };
}
