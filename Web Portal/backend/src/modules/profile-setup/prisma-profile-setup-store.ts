import type { PrismaClient } from '@prisma/client';
import { CLIENT_ROLE, STAFF_ONLY_WHERE } from '../clients/client-kind';
import { DETAIL_SELECT } from './missing-details';
import type { ProfileSetupStore } from './profile-setup-service';
import type { ProfileSweepStore } from './profile-setup-sweep';

/** Active staff accounts (the only people ever asked). */
const ASKED = { deletedAt: null, status: 'ACTIVE' as const, ...STAFF_ONLY_WHERE };
/** The most designations suggested at once. */
const MAX_DESIGNATIONS = 300;

/**
 * `profile_setups`: one row a person who has signed in — when their three days began, when the window was shown, the
 * last reminder and how many. No row: they haven't signed in since the update (the window is still to open).
 */
export function createPrismaProfileSetupStore(prisma: PrismaClient): ProfileSetupStore & ProfileSweepStore {
  return {
    async facts(userId) {
      const u = await prisma.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: { ...DETAIL_SELECT, status: true, mustChangePassword: true, roles: { select: { role: { select: { name: true } } } }, profileSetup: { select: { guideShownAt: true } } },
      });
      if (!u) return null;
      const { status, roles, profileSetup, ...details } = u;
      return { ...details, staff: status === 'ACTIVE' && !roles.some((r) => r.role.name === CLIENT_ROLE), guideShown: !!profileSetup?.guideShownAt };
    },
    async claimGuide(userId, at) {
      // The first of these to win on the primary key (or on the empty column) opens the window.
      const made = await prisma.profileSetup.createMany({ data: [{ userId, startedAt: at, guideShownAt: at }], skipDuplicates: true });
      if (made.count === 1) return true;
      return (await prisma.profileSetup.updateMany({ where: { userId, guideShownAt: null }, data: { guideShownAt: at } })).count === 1;
    },
    async setDeclined(userId, declined) {
      return (await prisma.user.updateMany({ where: { id: userId, birthMonth: null }, data: { birthdayDeclined: declined } })).count === 1;
    },
    async setDesignation(userId, designation) {
      // One statement: of two at once (or an administrator meanwhile), only the first finds it empty.
      return (await prisma.user.updateMany({ where: { id: userId, OR: [{ jobTitle: null }, { jobTitle: '' }] }, data: { jobTitle: designation } })).count === 1;
    },
    async designations({ memberId, companyIds }) {
      let inCompanies = companyIds;
      if (memberId) inCompanies = (await prisma.companyMember.findMany({ where: { userId: memberId, company: { status: 'ACTIVE' } }, select: { companyId: true } })).map((c) => c.companyId);
      const rows = await prisma.user.findMany({
        where: { deletedAt: null, ...STAFF_ONLY_WHERE, NOT: [{ jobTitle: null }, { jobTitle: '' }], ...(inCompanies ? { companies: { some: { companyId: { in: inCompanies } } } } : {}) },
        distinct: ['jobTitle'],
        select: { jobTitle: true },
        orderBy: { jobTitle: 'asc' },
        take: MAX_DESIGNATIONS,
      });
      return rows.flatMap((r) => (r.jobTitle ? [r.jobTitle] : []));
    },

    async adopt(now) {
      const fresh = await prisma.user.findMany({ where: { ...ASKED, lastLoginAt: { not: null }, profileSetup: null }, select: { id: true } });
      if (fresh.length === 0) return 0;
      return (await prisma.profileSetup.createMany({ data: fresh.map((u) => ({ userId: u.id, startedAt: now })), skipDuplicates: true })).count;
    },
    async rows() {
      const rows = await prisma.profileSetup.findMany({
        where: { user: ASKED },
        select: { userId: true, startedAt: true, guideShownAt: true, lastReminderAt: true, user: { select: { ...DETAIL_SELECT, birthdayAsk: { select: { askedAt: true } } } } },
        orderBy: { userId: 'asc' },
      });
      return rows.map(({ user: { birthdayAsk, ...details }, ...r }) => ({ ...details, ...r, askedAt: birthdayAsk?.askedAt ?? null }));
    },
    async closeGuide(userIds, at) {
      await prisma.profileSetup.updateMany({ where: { userId: { in: userIds }, guideShownAt: null }, data: { guideShownAt: at } });
    },
    async claim(key) {
      return (await prisma.reminderLog.createMany({ data: [{ dedupeKey: key }], skipDuplicates: true })).count === 1;
    },
    async reminded(userId, at) {
      await prisma.profileSetup.updateMany({ where: { userId }, data: { lastReminderAt: at, reminders: { increment: 1 } } });
    },
  };
}
