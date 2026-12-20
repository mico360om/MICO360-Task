import type { PrismaClient } from '@prisma/client';
import { withSentinelLock } from '../../lib/sentinel-lock';
import { ARCHIVE_SELECT, archivedOf } from '../companies/project-archive';
import { isClientRoles } from '../clients/client-kind';
import type { DeptPerson, DepartmentStore, DeptRow } from './department-service';

/** The one lock every department name/code change takes (design §8: a name clash between scopes is checked under it). */
export const DEPARTMENT_NAME_LOCK = 'departments-names';

const ROW = { id: true, name: true, scopeKey: true, companyId: true, code: true, description: true, active: true, createdAt: true, updatedAt: true } as const;
const PERSON = {
  id: true,
  firstName: true,
  lastName: true,
  username: true,
  jobTitle: true,
  avatarUrl: true,
  departmentId: true,
  status: true,
  roles: { select: { role: { select: { name: true } } } },
  companies: { select: { companyId: true } },
} as const;

type PersonRow = {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  departmentId: string | null;
  status: string;
  roles: Array<{ role: { name: string } }>;
  companies: Array<{ companyId: string }>;
};

const personOf = (u: PersonRow): DeptPerson => ({
  id: u.id,
  name: `${u.firstName} ${u.lastName}`.trim() || u.username,
  jobTitle: u.jobTitle,
  avatarUrl: u.avatarUrl,
  departmentId: u.departmentId,
  active: u.status === 'ACTIVE',
  client: isClientRoles(u.roles.map((r) => r.role.name)),
  companyIds: u.companies.map((c) => c.companyId),
});

export function createPrismaDepartmentStore(prisma: PrismaClient, tx?: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]): DepartmentStore {
  const db = (tx ?? prisma) as PrismaClient;
  const store: DepartmentStore = {
    async all() {
      return db.department.findMany({ select: ROW, orderBy: [{ name: 'asc' }, { id: 'asc' }] }) as Promise<DeptRow[]>;
    },
    async byId(id) {
      return db.department.findUnique({ where: { id }, select: ROW }) as Promise<DeptRow | null>;
    },
    async companyNames() {
      const rows = await db.company.findMany({ select: { id: true, name: true } });
      return new Map(rows.map((c) => [c.id, c.name]));
    },
    async withNameLock(work) {
      if (tx) return work(store);
      return withSentinelLock(prisma, DEPARTMENT_NAME_LOCK, (t) => work(createPrismaDepartmentStore(prisma, t)));
    },
    async create(data) {
      return db.department.create({ data, select: ROW }) as Promise<DeptRow>;
    },
    async update(id, data) {
      return db.department.update({ where: { id }, data, select: ROW }) as Promise<DeptRow>;
    },
    async remove(id) {
      await db.department.delete({ where: { id } });
    },
    async heads(ids) {
      if (ids.length === 0) return [];
      return db.departmentHead.findMany({ where: { departmentId: { in: ids } }, select: { departmentId: true, userId: true } });
    },
    async setHeads(id, userIds) {
      await prisma.$transaction([
        prisma.departmentHead.deleteMany({ where: { departmentId: id, userId: { notIn: userIds } } }),
        prisma.departmentHead.createMany({ data: userIds.map((userId) => ({ departmentId: id, userId })), skipDuplicates: true }),
      ]);
    },
    async peopleIn(ids) {
      const rows = await db.user.findMany({ where: ids === null ? { departmentId: { not: null } } : { departmentId: { in: ids } }, select: PERSON });
      return (rows as PersonRow[]).map(personOf);
    },
    async people(ids) {
      if (ids.length === 0) return [];
      const rows = await db.user.findMany({ where: { id: { in: ids } }, select: PERSON });
      return (rows as PersonRow[]).map(personOf);
    },
    async links(where) {
      if (where.projectIds?.length === 0 || where.departmentIds?.length === 0) return [];
      return db.projectDepartment.findMany({
        where: { ...(where.projectIds ? { projectId: { in: where.projectIds } } : {}), ...(where.departmentIds ? { departmentId: { in: where.departmentIds } } : {}) },
        select: { projectId: true, departmentId: true },
      });
    },
    async projects(ids) {
      if (ids.length === 0) return [];
      const rows = await db.project.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, code: true, name: true, ...ARCHIVE_SELECT, companies: { select: { companyId: true, company: { select: { status: true } } } } } });
      return rows.map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, archived: archivedOf(p), companyIds: p.companies.map((c) => c.companyId) }));
    },
    async setProjectLinks(projectId, ids) {
      await prisma.$transaction([
        prisma.projectDepartment.deleteMany({ where: { projectId, departmentId: { notIn: ids } } }),
        prisma.projectDepartment.createMany({ data: ids.map((departmentId) => ({ projectId, departmentId })), skipDuplicates: true }),
      ]);
    },
    async usage(id) {
      const [people, projects, trainingAssignments, trainingRules] = await Promise.all([
        db.user.count({ where: { departmentId: id } }),
        db.projectDepartment.count({ where: { departmentId: id } }),
        db.trainingAssignment.count({ where: { targetKind: 'DEPARTMENT', targetId: id } }),
        db.trainingRule.count({ where: { targetKind: 'DEPARTMENT', targetId: id } }),
      ]);
      return { people, projects, trainingAssignments, trainingRules };
    },
    async taskFigures(projectIds, now) {
      if (projectIds.length === 0) return { open: 0, overdue: 0 };
      const open = { projectId: { in: projectIds }, deletedAt: null, archivedAt: null, column: { category: { not: 'DONE' as const } } };
      const [o, d] = await Promise.all([db.task.count({ where: open }), db.task.count({ where: { ...open, dueDate: { lt: now } } })]);
      return { open: o, overdue: d };
    },
  };
  return store;
}
