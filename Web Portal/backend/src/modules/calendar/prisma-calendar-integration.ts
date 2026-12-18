import type { Prisma, PrismaClient } from '@prisma/client';
import { LIVE_PROJECT_WHERE, inCompanyWhere, isAdminRoles, type CompanyAccess } from '../companies/company-access';
import { canLeadCompany, managerCompanyIds } from '../auth/company-manager';
import { managedVisibleWhere } from '../projects/project-managers';
import { NOT_ARCHIVED } from '../tasks/task-archive-where';
import type { CalendarEventStore, EventAccessDeps, EventRow, Viewer } from './calendar-events';
import type { LayersSource } from './calendar-layers';

/** Calendar integration on Prisma: important events, who may see and change them, and the Calendar's other layers. */

const DAY = 86_400_000;

export function createPrismaCalendarEventStore(prisma: PrismaClient): CalendarEventStore {
  const live: Prisma.CalendarEventWhereInput = { OR: [{ projectId: null }, { project: { deletedAt: null } }] };
  return {
    async get(id) {
      return (await prisma.calendarEvent.findFirst({ where: { id, ...live } })) as EventRow | null;
    },
    async create(data) {
      return (await prisma.calendarEvent.create({ data })) as EventRow;
    },
    async update(id, patch) {
      return (await prisma.calendarEvent.update({ where: { id }, data: patch })) as EventRow;
    },
    async remove(id) {
      await prisma.calendarEvent.deleteMany({ where: { id } });
    },
    async between(q) {
      const scopes: Prisma.CalendarEventWhereInput[] = [];
      if (q.projectIds === null) scopes.push({ projectId: { not: null }, project: { deletedAt: null } });
      else if (q.projectIds.length) scopes.push({ projectId: { in: q.projectIds }, project: { deletedAt: null } });
      if (q.companyIds === null) scopes.push({ companyId: { not: null } });
      else if (q.companyIds.length) scopes.push({ companyId: { in: q.companyIds } });
      if (!scopes.length) return [];
      // An all-day event's endAt is its last day's midnight: a day earlier covers it, then the exact rule.
      const rows = (await prisma.calendarEvent.findMany({
        where: { OR: scopes, startAt: { lt: q.to }, endAt: { gte: new Date(q.from.getTime() - DAY) } },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        take: Math.min(q.limit ?? 1000, 1000) * 2,
      })) as EventRow[];
      return rows.filter((r) => (r.allDay ? r.endAt.getTime() + DAY : r.endAt.getTime()) > q.from.getTime()).slice(0, q.limit ?? 1000);
    },
  };
}

export function createPrismaEventAccess(
  prisma: PrismaClient,
  deps: {
    companyAccess: CompanyAccess;
    runsProject: (viewer: Viewer, projectId: string) => Promise<boolean>;
    /** Of these projects, the ones this person may manage (projectAuthz.manageableProjectIds: one query). */
    manageable?: (viewer: Viewer, projectIds: string[]) => Promise<Set<string>>;
  },
): EventAccessDeps {
  const { companyAccess } = deps;
  return {
    canSeeProject: (viewer, projectId) => companyAccess.canSeeProject(viewer, projectId),
    // An archived project is read-only: its events are not changed (nor added).
    runsProject: async (viewer, projectId) =>
      (await prisma.project.count({ where: { AND: [{ id: projectId, deletedAt: null }, LIVE_PROJECT_WHERE] } })) > 0 &&
      (await companyAccess.canSeeProject(viewer, projectId)) &&
      deps.runsProject(viewer, projectId),
    async inCompany(viewer, companyId) {
      if (isAdminRoles(viewer.roles)) return (await prisma.company.count({ where: { id: companyId } })) > 0;
      return (await prisma.companyMember.count({ where: { userId: viewer.id, companyId, company: { status: 'ACTIVE' } } })) > 0;
    },
    async leadsCompany(viewer, companyId) {
      // An archived company's events are read-only (review, 18 Dec 2026: administrators too).
      if (isAdminRoles(viewer.roles)) return (await prisma.company.count({ where: { id: companyId, status: 'ACTIVE' } })) > 0;
      return canLeadCompany(prisma, viewer, companyId);
    },
    async runsProjects(viewer, projectIds) {
      const ids = [...new Set(projectIds)];
      if (!ids.length) return new Set();
      const live = (await prisma.project.findMany({ where: { AND: [{ id: { in: ids } }, { deletedAt: null }, LIVE_PROJECT_WHERE] }, select: { id: true } })).map((p) => p.id);
      if (!live.length) return new Set();
      if (isAdminRoles(viewer.roles)) return new Set(live);
      // Running a project (managedVisibleWhere) already needs one of its active companies: it is seen.
      if (deps.manageable) return deps.manageable(viewer, live);
      const runs = await Promise.all(live.map((id) => deps.runsProject(viewer, id)));
      return new Set(live.filter((_, i) => runs[i]));
    },
    async leadsCompanies(viewer, companyIds) {
      const ids = [...new Set(companyIds)];
      if (!ids.length) return new Set();
      if (isAdminRoles(viewer.roles)) return new Set((await prisma.company.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true } })).map((c) => c.id));
      const mine = new Set(await managerCompanyIds(prisma, viewer));
      return new Set(ids.filter((id) => mine.has(id)));
    },
    async projectsRun(viewer, pick, limit) {
      const where: Prisma.ProjectWhereInput = {
        AND: [{ deletedAt: null }, LIVE_PROJECT_WHERE, ...(pick ? [inCompanyWhere(pick)] : []), ...(isAdminRoles(viewer.roles) ? [] : [managedVisibleWhere(viewer.id)])],
      };
      return prisma.project.findMany({ where, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: Math.min(limit ?? 500, 500) });
    },
    async companiesLed(viewer, pick) {
      if (isAdminRoles(viewer.roles)) {
        return prisma.company.findMany({ where: { status: 'ACTIVE', ...(pick ? { id: pick } : {}) }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
      }
      const ids = (await managerCompanyIds(prisma, viewer)).filter((id) => !pick || id === pick);
      if (!ids.length) return [];
      return prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    },
    async projectNames(ids) {
      return new Map((await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    },
    async companyNames(ids) {
      return new Map((await prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    },
    async projectCompanyIds(projectId) {
      return (await prisma.projectCompany.findMany({ where: { projectId }, select: { companyId: true } })).map((r) => r.companyId);
    },
  };
}

/** The Calendar's list scope: the projects the person's lists show and their companies (an administrator: every company, or the pick). */
export function createLayerScope(companyAccess: CompanyAccess) {
  return async (viewer: Viewer, pick: string | null) => {
    const projectIds = await companyAccess.visibleProjectIds(viewer, pick);
    if (isAdminRoles(viewer.roles)) return { projectIds, companyIds: pick ? [pick] : null };
    const companies = await companyAccess.activeCompanyIds(viewer.id);
    return { projectIds, companyIds: pick ? companies.filter((c) => c === pick) : companies };
  };
}

export function createPrismaLayersSource(prisma: PrismaClient): LayersSource {
  const inScope = (projectIds: string[] | null): Prisma.ProjectWhereInput => ({ AND: [{ deletedAt: null }, LIVE_PROJECT_WHERE, ...(projectIds ? [{ id: { in: projectIds } }] : [])] });
  return {
    async milestones(q) {
      if (q.projectIds && !q.projectIds.length) return [];
      const rows = await prisma.task.findMany({
        where: { isMilestone: true, deletedAt: null, ...NOT_ARCHIVED, dueDate: { gte: q.from, lt: q.to }, project: { is: inScope(q.projectIds) } },
        select: { id: true, key: true, title: true, projectId: true, dueDate: true, completedAt: true, project: { select: { name: true } } },
        orderBy: [{ dueDate: 'asc' }, { key: 'asc' }],
        take: 500,
      });
      return rows.map((t) => ({ taskId: t.id, key: t.key, title: t.title, projectId: t.projectId, projectName: t.project.name, due: t.dueDate!.toISOString(), done: t.completedAt !== null }));
    },
    async projectDates(q) {
      if (q.projectIds && !q.projectIds.length) return [];
      const rows = await prisma.project.findMany({
        where: { AND: [inScope(q.projectIds), { OR: [{ startDate: { gte: q.from, lt: q.to } }, { targetDate: { gte: q.from, lt: q.to } }] }] },
        select: { id: true, name: true, color: true, startDate: true, targetDate: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      const out: Array<{ projectId: string; projectName: string; color: string; kind: 'start' | 'end'; day: string }> = [];
      const inWindow = (d: Date | null): d is Date => !!d && d >= q.from && d < q.to;
      for (const p of rows) {
        if (inWindow(p.startDate)) out.push({ projectId: p.id, projectName: p.name, color: p.color, kind: 'start', day: p.startDate.toISOString().slice(0, 10) });
        if (inWindow(p.targetDate)) out.push({ projectId: p.id, projectName: p.name, color: p.color, kind: 'end', day: p.targetDate.toISOString().slice(0, 10) });
      }
      return out;
    },
    async bookings(userId, from, to) {
      // The person's own bookings; a meeting's booking already shows as the meeting (no second copy).
      const rows = await prisma.roomBooking.findMany({
        where: { organizerId: userId, meetingId: null, status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] }, startAt: { lt: to }, endAt: { gt: from } },
        select: { id: true, title: true, startAt: true, endAt: true, status: true, room: { select: { name: true } } },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      return rows.map((b) => ({ id: b.id, title: b.title, roomName: b.room.name, start: b.startAt.toISOString(), end: b.endAt.toISOString(), status: b.status }));
    },
  };
}
