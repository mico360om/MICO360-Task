/**
 * Birthdays: the database side of the daily check (BirthdayStore) and of the service (BirthdayData).
 * Claims use INSERT … IGNORE (createMany skipDuplicates) on unique keys, so two servers at once never both win.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { STAFF_ONLY_WHERE, isClientRoles } from '../clients/client-kind';
import { liveProjectWhere } from '../companies/project-archive';
import { managerCompanyIds } from '../auth/company-manager';
import type { Lang } from '../../lib/i18n-core';
import type { BirthdayStore, SweepPerson } from './birthday-sweep';
import { birthdaysOn } from './birthday-rules';
import type { BirthdayData } from './birthday-service';

/** Projects whose team counts as a close circle: live (not archived by either rule), not deleted, not finished. */
const TEAM_PROJECTS: Prisma.ProjectWhereInput = liveProjectWhere({ deletedAt: null, status: { in: ['PLANNING', 'ACTIVE', 'ON_HOLD'] } });

const langOf = (locale: string | null | undefined): Lang => (locale === 'ar' ? 'ar' : 'en');

export function createPrismaBirthdayStore(prisma: PrismaClient): BirthdayStore & BirthdayData {
  return {
    async anyBornOn(day: string): Promise<boolean> {
      const n = await prisma.user.count({
        where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE, OR: birthdaysOn(day).map((b) => ({ birthMonth: b.month, birthDay: b.day })) },
      });
      return n > 0;
    },
    async people(): Promise<SweepPerson[]> {
      const rows = await prisma.user.findMany({
        where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          locale: true,
          departmentId: true,
          reportsToId: true,
          birthMonth: true,
          birthDay: true,
          birthdayShared: true,
          companies: { where: { company: { status: 'ACTIVE' } }, select: { companyId: true } },
        },
        orderBy: { id: 'asc' },
      });
      return rows.map((u) => ({
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        locale: langOf(u.locale),
        companyIds: u.companies.map((c) => c.companyId),
        departmentId: u.departmentId,
        reportsToId: u.reportsToId,
        month: u.birthMonth,
        day: u.birthDay,
        shared: u.birthdayShared,
      }));
    },
    async teammates(personIds) {
      const out = new Map<string, Set<string>>(personIds.map((id) => [id, new Set<string>()]));
      if (personIds.length === 0) return out;
      const mine = await prisma.projectMember.findMany({ where: { userId: { in: personIds }, project: TEAM_PROJECTS }, select: { projectId: true, userId: true } });
      const projectIds = [...new Set(mine.map((m) => m.projectId))];
      if (projectIds.length === 0) return out;
      const all = await prisma.projectMember.findMany({ where: { projectId: { in: projectIds } }, select: { projectId: true, userId: true } });
      const byProject = new Map<string, string[]>();
      for (const m of all) byProject.set(m.projectId, [...(byProject.get(m.projectId) ?? []), m.userId]);
      for (const m of mine) for (const u of byProject.get(m.projectId) ?? []) if (u !== m.userId) out.get(m.userId)!.add(u);
      return out;
    },
    async claimGreeting(userId, year, day) {
      const { count } = await prisma.birthdayGreeting.createMany({ data: [{ userId, year, day }], skipDuplicates: true });
      return count === 1;
    },
    async greetingsOfYear(year) {
      const rows = await prisma.birthdayGreeting.findMany({ where: { year }, select: { userId: true, day: true } });
      return new Map(rows.map((r) => [r.userId, r.day]));
    },
    async toldKeys(day) {
      const rows = await prisma.reminderLog.findMany({ where: { dedupeKey: { startsWith: `bday:${day}:` } }, select: { dedupeKey: true } });
      return new Set(rows.map((r) => r.dedupeKey));
    },
    async claimKey(key) {
      const { count } = await prisma.reminderLog.createMany({ data: [{ dedupeKey: key }], skipDuplicates: true });
      return count === 1;
    },
    async addTold(userId, year, n) {
      await prisma.birthdayGreeting.updateMany({ where: { userId, year }, data: { toldCount: { increment: n } } });
    },
    async companyName(userId) {
      const u = await prisma.user.findUnique({
        where: { id: userId },
        select: { primaryCompany: { select: { name: true, status: true } }, companies: { where: { company: { status: 'ACTIVE' } }, select: { company: { select: { name: true } } }, orderBy: { addedAt: 'asc' }, take: 1 } },
      });
      const primary = u?.primaryCompany?.status === 'ACTIVE' ? u.primaryCompany.name : null;
      return primary ?? u?.companies[0]?.company.name ?? 'MICO360';
    },

    // ── BirthdayData ──
    async own(userId) {
      const u = await prisma.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: { birthMonth: true, birthDay: true, birthYear: true, birthdayShared: true, roles: { select: { role: { select: { name: true } } } } },
      });
      if (!u) return null;
      return { month: u.birthMonth, day: u.birthDay, year: u.birthYear, shared: u.birthdayShared, client: isClientRoles(u.roles.map((r) => r.role.name)) };
    },
    async save(userId, patch) {
      const data: Prisma.UserUpdateInput = {};
      if (patch.birthday !== undefined) {
        data.birthMonth = patch.birthday?.month ?? null;
        data.birthDay = patch.birthday?.day ?? null;
        data.birthYear = patch.birthday?.year ?? null;
      }
      if (patch.shared !== undefined) data.birthdayShared = patch.shared;
      await prisma.user.update({ where: { id: userId }, data });
    },
    async profiles(ids) {
      if (ids.length === 0) return new Map();
      const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, jobTitle: true, avatarUrl: true } });
      return new Map(rows.map((r) => [r.id, { email: r.email, jobTitle: r.jobTitle, avatarUrl: r.avatarUrl }]));
    },
    async greetings(year) {
      return prisma.birthdayGreeting.findMany({ where: { year }, select: { userId: true, day: true, sentAt: true, toldCount: true }, orderBy: [{ sentAt: 'desc' }] });
    },
    managerCompanyIds: (v) => managerCompanyIds(prisma, v),
    async circlePushOff() {
      const rows = await prisma.company.findMany({ where: { status: 'ACTIVE', birthdayCirclePush: false }, select: { id: true } });
      return new Set(rows.map((c) => c.id));
    },
    async companySwitches(ids) {
      const rows = await prisma.company.findMany({
        where: { status: 'ACTIVE', ...(ids ? { id: { in: ids } } : {}) },
        select: { id: true, name: true, birthdayCirclePush: true },
        orderBy: { name: 'asc' },
      });
      return rows.map((c) => ({ id: c.id, name: c.name, circlePush: c.birthdayCirclePush }));
    },
    async setCirclePush(companyId, on) {
      const c = await prisma.company.findFirst({ where: { id: companyId, status: 'ACTIVE' }, select: { birthdayCirclePush: true } });
      if (!c) return null;
      if (c.birthdayCirclePush !== on) await prisma.company.update({ where: { id: companyId }, data: { birthdayCirclePush: on } });
      return c.birthdayCirclePush;
    },
  };
}
