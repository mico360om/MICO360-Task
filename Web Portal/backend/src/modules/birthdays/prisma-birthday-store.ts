/**
 * Birthdays: the database side of the daily check (BirthdayStore) and of the service (BirthdayData).
 * Claims use INSERT … IGNORE (createMany skipDuplicates) on unique keys, so two servers at once never both win.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { STAFF_ONLY_WHERE, isClientRoles } from '../clients/client-kind';
import { liveProjectWhere } from '../companies/project-archive';
import { managerCompanyIds } from '../auth/company-manager';
import type { Lang } from '../../lib/i18n-core';
import type { BirthdayStore, SavedOutcome, SweepPerson } from './birthday-sweep';
import { birthdaysOn, type Mark } from './birthday-rules';
import type { BirthdayData } from './birthday-service';
import type { BirthdayAdminData, CompanyRow, WordingRow } from './birthday-admin-service';

/** Projects whose team counts as a close circle: live (not archived by either rule), not deleted, not finished. */
const TEAM_PROJECTS: Prisma.ProjectWhereInput = liveProjectWhere({ deletedAt: null, status: { in: ['PLANNING', 'ACTIVE', 'ON_HOLD'] } });

const COMPANY = { id: true, name: true, logoUrl: true, birthdayCirclePush: true, birthdayPhone: true, birthdayEmail: true, birthdayCard: true } as const;
const asCompany = (c: Prisma.CompanyGetPayload<{ select: typeof COMPANY }>): CompanyRow => ({
  id: c.id,
  name: c.name,
  logoUrl: c.logoUrl,
  circle: c.birthdayCirclePush,
  phone: c.birthdayPhone,
  email: c.birthdayEmail,
  card: c.birthdayCard,
});
const WORDING = { id: true, companyId: true, titleEn: true, bodyEn: true, titleAr: true, bodyAr: true } as const;
/** The audit module of everything the Birthdays page changes (its Activity list). */
const AUDIT_MODULE = 'birthdays';
/** Long lists go to the database in parts. */
const PART = 1000;

const langOf = (locale: string | null | undefined): Lang => (locale === 'ar' ? 'ar' : 'en');

export function createPrismaBirthdayStore(prisma: PrismaClient): BirthdayStore & BirthdayData & BirthdayAdminData {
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
          birthYear: true,
          birthdayShared: true,
          birthdayDeclined: true,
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
        year: u.birthYear,
        declined: u.birthdayDeclined,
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
    async greetingCompany(userId) {
      const u = await prisma.user.findUnique({
        where: { id: userId },
        select: { primaryCompany: { select: { id: true, name: true, status: true } }, companies: { where: { company: { status: 'ACTIVE' } }, select: { company: { select: { id: true, name: true } } }, orderBy: { addedAt: 'asc' }, take: 1 } },
      });
      const c = u?.primaryCompany?.status === 'ACTIVE' ? u.primaryCompany : u?.companies[0]?.company;
      return c ? { id: c.id, name: c.name } : null;
    },
    async settings() {
      const [companies, departments] = await Promise.all([
        prisma.company.findMany({ where: { status: 'ACTIVE' }, select: COMPANY }),
        prisma.department.findMany({ where: { active: true, birthdayCircle: { not: null } }, select: { id: true, birthdayCircle: true } }),
      ]);
      return { companies: new Map(companies.map((c) => [c.id, asCompany(c)])), departments: new Map(departments.map((d) => [d.id, d.birthdayCircle!])) };
    },
    async wordings(companyId): Promise<WordingRow[]> {
      return prisma.birthdayWording.findMany({ where: { companyId }, select: WORDING, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    },
    async saveNotices(rows) {
      for (let i = 0; i < rows.length; i += PART) await prisma.birthdayNotice.createMany({ data: rows.slice(i, i + PART), skipDuplicates: true });
    },
    async withDevices(ids) {
      const out = new Set<string>();
      for (let i = 0; i < ids.length; i += PART) {
        const where = { userId: { in: ids.slice(i, i + PART) } };
        const [phones, browsers] = await Promise.all([
          prisma.deviceToken.findMany({ where, select: { userId: true }, distinct: ['userId'] }),
          prisma.webPushSubscription.findMany({ where, select: { userId: true }, distinct: ['userId'] }),
        ]);
        for (const r of [...phones, ...browsers]) out.add(r.userId);
      }
      return out;
    },
    async settleHeld(now) {
      // Only recent rows can still wait (a list is out of date at midnight; quiet hours and a Pause end within days).
      const rows = await prisma.birthdayNotice.findMany({
        where: { sentAt: { gte: new Date(now.getTime() - 40 * 86_400_000) }, OR: [{ push: 'HELD' }, { email: 'HELD' }] },
        select: { id: true, notificationId: true, push: true, email: true },
        take: PART,
      });
      const ids = [...new Set(rows.flatMap((r) => (r.notificationId ? [r.notificationId] : [])))];
      const holds = await prisma.notificationHold.findMany({ where: { notificationId: { in: ids } }, select: { notificationId: true, channel: true, outcome: true } });
      const done = (o: string | null): SavedOutcome | null => (o === 'SENT' || o === 'FOLDED' ? 'SENT' : o === 'DROPPED' ? 'LATE' : null);
      const known = new Map(holds.map((h) => [`${h.notificationId}:${h.channel}`, done(h.outcome)]));
      const change = new Map<string, { data: { push?: SavedOutcome; email?: SavedOutcome }; ids: string[] }>();
      for (const r of rows) {
        const push = r.push === 'HELD' ? known.get(`${r.notificationId}:PUSH`) : null;
        const email = r.email === 'HELD' ? known.get(`${r.notificationId}:EMAIL`) : null;
        if (!push && !email) continue;
        const data = { ...(push ? { push } : {}), ...(email ? { email } : {}) };
        const key = JSON.stringify(data);
        change.set(key, { data, ids: [...(change.get(key)?.ids ?? []), r.id] });
      }
      for (const c of change.values()) await prisma.birthdayNotice.updateMany({ where: { id: { in: c.ids } }, data: c.data });
      // A greeting's email the mail service asked to send again: what its log says now.
      const again = await prisma.birthdayNotice.findMany({ where: { sentAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, email: 'RETRY' }, select: { id: true, sentAt: true, recipient: { select: { email: true } } }, take: PART });
      for (const r of again) {
        const log = await prisma.emailLog.findFirst({ where: { template: 'birthday-greeting', toAddress: r.recipient.email, createdAt: { gte: new Date(r.sentAt.getTime() - 3_600_000) } }, orderBy: { createdAt: 'desc' }, select: { status: true } });
        if (!log || log.status === 'QUEUED') continue;
        await prisma.birthdayNotice.update({ where: { id: r.id }, data: { email: ['FAILED', 'BOUNCED', 'BLOCKED', 'SPAM'].includes(log.status) ? 'FAILED' : 'SENT' } });
      }
    },

    // ── BirthdayData ──
    async own(userId) {
      const u = await prisma.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: { birthMonth: true, birthDay: true, birthYear: true, birthdayShared: true, birthdayDeclined: true, roles: { select: { role: { select: { name: true } } } } },
      });
      if (!u) return null;
      return { month: u.birthMonth, day: u.birthDay, year: u.birthYear, shared: u.birthdayShared, declined: u.birthdayDeclined, client: isClientRoles(u.roles.map((r) => r.role.name)) };
    },
    async save(userId, patch) {
      const data: Prisma.UserUpdateInput = {};
      if (patch.birthday !== undefined) {
        data.birthMonth = patch.birthday?.month ?? null;
        data.birthDay = patch.birthday?.day ?? null;
        data.birthYear = patch.birthday?.year ?? null;
        // An answer after all: "Prefers not to say" is over.
        if (patch.birthday) data.birthdayDeclined = false;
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

    // ── BirthdayAdminData ──
    async companies(ids) {
      return (await prisma.company.findMany({ where: { status: 'ACTIVE', ...(ids ? { id: { in: ids } } : {}) }, select: COMPANY, orderBy: { name: 'asc' } })).map(asCompany);
    },
    async saveCompany(id, patch) {
      const data: Prisma.CompanyUpdateInput = {};
      if (patch.circle !== undefined) data.birthdayCirclePush = patch.circle;
      if (patch.phone !== undefined) data.birthdayPhone = patch.phone;
      if (patch.email !== undefined) data.birthdayEmail = patch.email;
      if (patch.card !== undefined) data.birthdayCard = patch.card;
      if (Object.keys(data).length) await prisma.company.update({ where: { id }, data });
    },
    async departments() {
      const rows = await prisma.department.findMany({
        where: { active: true, OR: [{ companyId: null }, { company: { status: 'ACTIVE' } }] },
        select: { id: true, name: true, companyId: true, birthdayCircle: true },
        orderBy: { name: 'asc' },
      });
      return rows.map((d) => ({ id: d.id, name: d.name, companyId: d.companyId, circle: d.birthdayCircle }));
    },
    async saveDepartment(id, circle) {
      await prisma.department.update({ where: { id }, data: { birthdayCircle: circle } });
    },
    async allWordings() {
      return prisma.birthdayWording.findMany({ select: WORDING, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    },
    async wording(id) {
      return prisma.birthdayWording.findUnique({ where: { id }, select: WORDING });
    },
    async addWording(companyId, w) {
      return prisma.birthdayWording.create({ data: { companyId, ...w }, select: WORDING });
    },
    async saveWording(id, w) {
      return (await prisma.birthdayWording.updateMany({ where: { id }, data: w })).count === 1;
    },
    async removeWording(id) {
      return (await prisma.birthdayWording.deleteMany({ where: { id } })).count === 1;
    },
    async claimAsk(userId, askedById, now, before) {
      // The first ask wins the row; later ones only when the last is old enough (both safe with two at once).
      const { count } = await prisma.birthdayAsk.createMany({ data: [{ userId, askedAt: now, askedById }], skipDuplicates: true });
      if (count === 1) return true;
      return (await prisma.birthdayAsk.updateMany({ where: { userId, askedAt: { lte: before } }, data: { askedAt: now, askedById, times: { increment: 1 } } })).count === 1;
    },
    async releaseAsk(userId, at, previous) {
      // Only the ask that was just taken: another administrator's later one stays.
      if (previous) await prisma.birthdayAsk.updateMany({ where: { userId, askedAt: at }, data: { askedAt: previous, times: { decrement: 1 } } });
      else await prisma.birthdayAsk.deleteMany({ where: { userId, askedAt: at } });
    },
    async asks() {
      return new Map((await prisma.birthdayAsk.findMany({ select: { userId: true, askedAt: true } })).map((a) => [a.userId, a.askedAt]));
    },
    async setDeclined(userId, declined) {
      return (await prisma.user.updateMany({ where: { id: userId, birthMonth: null }, data: { birthdayDeclined: declined } })).count === 1;
    },
    async greetingYears() {
      return (await prisma.birthdayGreeting.findMany({ distinct: ['year'], select: { year: true }, orderBy: { year: 'desc' } })).map((r) => r.year);
    },
    async persons(ids) {
      const out = new Map<string, { name: string; avatarUrl: string | null; departmentId: string | null; shared: boolean; companyIds: string[] }>();
      for (let n = 0; n < ids.length; n += PART) {
        const rows = await prisma.user.findMany({
          where: { id: { in: ids.slice(n, n + PART) } },
          select: { id: true, firstName: true, lastName: true, avatarUrl: true, departmentId: true, birthdayShared: true, companies: { select: { companyId: true } } },
        });
        for (const r of rows) out.set(r.id, { name: `${r.firstName} ${r.lastName}`.trim(), avatarUrl: r.avatarUrl, departmentId: r.departmentId, shared: r.birthdayShared, companyIds: r.companies.map((c) => c.companyId) });
      }
      return out;
    },
    async ownNotices(year) {
      return prisma.$queryRaw<{ userId: string; bell: SavedOutcome | null; push: SavedOutcome | null; email: SavedOutcome | null }[]>`SELECT userId, bell, push, email FROM birthday_notices WHERE year = ${year} AND recipientId = userId`;
    },
    async noticeCounts(year) {
      const rows = await prisma.birthdayNotice.groupBy({ by: ['userId'], where: { year }, _count: { _all: true } });
      return new Map(rows.map((r) => [r.userId, r._count._all]));
    },
    async noticesOf(userId, year) {
      const rows = await prisma.birthdayNotice.findMany({ where: { userId, year }, select: { recipientId: true, mark: true, bell: true, push: true, email: true, sentAt: true }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }] });
      return rows.map((r) => ({ ...r, mark: r.mark as Mark | null, bell: r.bell as SavedOutcome | null, push: r.push as SavedOutcome | null, email: r.email as SavedOutcome | null }));
    },
    async activity(skip, take) {
      const where = { module: AUDIT_MODULE };
      const [total, rows] = await Promise.all([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
          select: { id: true, createdAt: true, action: true, entityId: true, oldValue: true, newValue: true, user: { select: { firstName: true, lastName: true } } },
        }),
      ]);
      return { total, rows: rows.map((r) => ({ id: r.id, at: r.createdAt, action: r.action, entityId: r.entityId, oldValue: r.oldValue, newValue: r.newValue, who: r.user ? `${r.user.firstName} ${r.user.lastName}`.trim() : null })) };
    },
    async names(ids) {
      const where = { id: { in: ids } };
      const [companies, departments, users] = await Promise.all([
        prisma.company.findMany({ where, select: { id: true, name: true } }),
        prisma.department.findMany({ where, select: { id: true, name: true } }),
        prisma.user.findMany({ where, select: { id: true, firstName: true, lastName: true } }),
      ]);
      return new Map([...companies, ...departments, ...users.map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim() }))].map((r) => [r.id, r.name]));
    },
  };
}
