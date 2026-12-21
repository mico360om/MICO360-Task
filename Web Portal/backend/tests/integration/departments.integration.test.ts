import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createDepartmentService, type DeptViewer } from '../../src/modules/departments/department-service';
import { createPrismaDepartmentStore } from '../../src/modules/departments/prisma-department-store';
import { createPrismaDepartments } from '../../src/modules/users/prisma-departments';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Department Management (20 Dec 2026): the migration's defaults, names unique per scope (shared, or each company),
// a company with departments can't be deleted, a department used by a project can't be deleted, Heads go with their
// department, and User Management's typed name resolves only among shared, active departments.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'DPI');
const TAG = `DPI ${Date.now().toString(36)}`;
const service = createDepartmentService({
  store: createPrismaDepartmentStore(prisma),
  access: {
    managerCompanyIds: async () => [],
    memberCompanyIds: async (userId) => (await prisma.companyMember.findMany({ where: { userId }, select: { companyId: true } })).map((m) => m.companyId),
    visibleProjectIds: async () => null,
    knownPeople: async () => 'everyone',
  },
});
let admin: DeptViewer;
let companyA = '';
let companyB = '';

async function cleanDepartments() {
  const ids = (await prisma.department.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((d) => d.id);
  await prisma.projectDepartment.deleteMany({ where: { departmentId: { in: ids } } });
  await prisma.user.updateMany({ where: { departmentId: { in: ids } }, data: { departmentId: null } });
  await prisma.department.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  await cleanDepartments();
  await w.clean();
  const a = await w.user(true);
  admin = { id: a.id, roles: ['ADMIN'] };
  companyA = (await prisma.company.create({ data: { name: `${TAG} Contoso`, code: `DA${Date.now().toString(36).slice(-6).toUpperCase()}` } })).id;
  companyB = (await prisma.company.create({ data: { name: `${TAG} Fabrikam`, code: `DB${Date.now().toString(36).slice(-6).toUpperCase()}` } })).id;
});

afterAll(async () => {
  await cleanDepartments();
  await w.clean();
  await prisma.company.deleteMany({ where: { id: { in: [companyA, companyB] } } });
  await prisma.$disconnect();
});

describe('departments on the database', () => {
  it('a department made the old way (name only, as v1.47.1 does) is shared and active', async () => {
    const d = await prisma.department.create({ data: { name: `${TAG} Legacy` } });
    expect(d).toMatchObject({ scopeKey: 'shared', companyId: null, code: null, description: null, active: true });
    expect(d.createdAt).toBeInstanceOf(Date);
  });

  it('names are unique per scope: the same name in two companies is allowed by the database, twice in one is not', async () => {
    await prisma.department.create({ data: { name: `${TAG} Site`, scopeKey: companyA, companyId: companyA } });
    await prisma.department.create({ data: { name: `${TAG} Site`, scopeKey: companyB, companyId: companyB } });
    await expect(prisma.department.create({ data: { name: `${TAG} Site`, scopeKey: companyA, companyId: companyA } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('codes are unique per scope, and many departments may have no code', async () => {
    await prisma.department.create({ data: { name: `${TAG} C1`, code: 'DPX' } });
    await prisma.department.create({ data: { name: `${TAG} C2` } });
    await prisma.department.create({ data: { name: `${TAG} C3` } });
    await expect(prisma.department.create({ data: { name: `${TAG} C4`, code: 'DPX' } })).rejects.toMatchObject({ code: 'P2002' });
    // The error names the index, so the service can say which one is taken (rethrowUnique).
    const names = async (data: object) => prisma.department.create({ data: data as never }).then(() => '', (e: Error & { meta?: unknown }) => `${e.message} ${JSON.stringify(e.meta ?? {})}`);
    expect(await names({ name: `${TAG} C4`, code: 'DPX' })).toMatch(/scopeKey_code/);
    expect(await names({ name: `${TAG} Site`, scopeKey: companyA, companyId: companyA })).not.toMatch(/scopeKey_code/);
  });

  it('the service refuses a name another scope already uses (names stay distinct across the site)', async () => {
    await service.create(admin, { name: `${TAG} Planning`, companyId: companyA });
    await expect(service.create(admin, { name: `${TAG} Planning` })).rejects.toMatchObject({ status: 409 });
  });

  it('a company with departments can’t be deleted (the department must go or move first)', async () => {
    await expect(prisma.company.delete({ where: { id: companyB } })).rejects.toBeTruthy();
  });

  it('a department used by a project can’t be deleted; Heads go with their department', async () => {
    const owner = await w.user();
    const { p } = await w.project(owner.id);
    const d = await service.create(admin, { name: `${TAG} Works` });
    await service.setProjectDepartments(admin, { id: p.id, companyIds: [] }, [d.id]);
    await service.setHeads(admin, d.id, [owner.id]);
    await expect(service.remove(admin, d.id)).rejects.toMatchObject({ status: 409 });
    await expect(prisma.department.delete({ where: { id: d.id } })).rejects.toBeTruthy();
    await service.setProjectDepartments(admin, { id: p.id, companyIds: [] }, []);
    await service.remove(admin, d.id);
    expect(await prisma.departmentHead.count({ where: { departmentId: d.id } })).toBe(0);
  });

  it('User Management’s typed name: shared and active only — a company’s name or an inactive one is refused', async () => {
    const legacy = createPrismaDepartments(prisma);
    const shared = await legacy.findOrCreate(`${TAG} Typed`);
    expect(await prisma.department.findUnique({ where: { id: shared.id } })).toMatchObject({ scopeKey: 'shared', active: true });
    expect((await legacy.findOrCreate(`${TAG} Typed`)).id).toBe(shared.id);
    await expect(legacy.findOrCreate(`${TAG} Planning`)).rejects.toMatchObject({ status: 409 });
    // Final review: the same answer from check(), which makes nothing (Edit user asks it before saving).
    const count = await prisma.department.count();
    await expect(legacy.check!(`${TAG} Planning`)).rejects.toMatchObject({ status: 409 });
    await expect(legacy.check!(`${TAG} Brand New`)).resolves.toBeUndefined();
    expect(await prisma.department.count()).toBe(count);
    await prisma.department.update({ where: { id: shared.id }, data: { active: false } });
    await expect(legacy.findOrCreate(`${TAG} Typed`)).rejects.toMatchObject({ status: 409 });
    expect((await legacy.list()).some((d) => d.id === shared.id)).toBe(false);
  });
});
