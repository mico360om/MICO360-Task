import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildCompanyWorld, dropCompanyWorld, sorted, type CompanyWorld } from './company-world';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { createCompanyAccess, type Viewer } from '../../src/modules/companies/company-access';
import { createPrismaProjectRepository } from '../../src/modules/projects/prisma-project-repository';
import { createPrismaProjectManagerLookup } from '../../src/modules/projects/prisma-member-repository';
import { createProjectAccess } from '../../src/modules/projects/project-access';
import { createProjectAuthz } from '../../src/modules/projects/project-authz';
import { projectAudienceIds } from '../../src/modules/tasks/prisma-assignee-repository';
import { createPrismaKpiAccess } from '../../src/modules/kpis/prisma-kpi-access';
import { createPrismaWeeklySummaryPeople } from '../../src/modules/management/prisma-weekly-summary';
import { managerCompanyIds, canLeadCompany } from '../../src/modules/auth/company-manager';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied (the MANAGER role row included).
// Manager role (owner, approved 10 Dec 2026): mia is a company Manager in company A (and on no project's team). She sees
// and runs every A project (PA, PAB), and nothing of B or C; Reports and Management show A only; admin pages are 403.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
let w: CompanyWorld;
let app: CompanyApp;
let mia: Viewer;
let miaId: string;

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  const role = await prisma.role.findUniqueOrThrow({ where: { name: 'MANAGER' } });
  miaId = (
    await prisma.user.create({
      data: {
        email: `mia.${w.tag}@world.test`,
        username: `mia_${w.tag}`,
        passwordHash: 'x',
        firstName: 'Mia',
        lastName: `Manager ${w.tag}`,
        roles: { create: { roleId: role.id } },
        primaryCompanyId: w.companies.A,
        companies: { create: [{ companyId: w.companies.A }, { companyId: w.companies.C }] },
      },
    })
  ).id;
  mia = { id: miaId, roles: ['MANAGER'] };
  app = await buildCompanyApp(prisma);
});
afterAll(async () => {
  await app?.close();
  if (miaId) {
    await prisma.activity.deleteMany({ where: { userId: miaId } });
    await prisma.user.deleteMany({ where: { id: miaId } });
  }
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

const inWorld = (ids: readonly string[]) => sorted(ids.filter((id) => Object.values(w.projects).includes(id)));

describe('Manager role — projects of their companies (database rules)', () => {
  it('the migration made the MANAGER role row', async () => {
    expect(await prisma.role.findUnique({ where: { name: 'MANAGER' }, select: { id: true } })).toEqual({ id: 'role_builtin_manager' });
  });

  it('sees every project of an ACTIVE company of theirs (not the archived company C), runs them, and nothing else', async () => {
    const repo = createPrismaProjectRepository(prisma);
    const managers = createPrismaProjectManagerLookup(prisma);
    const access = createProjectAccess({ projects: repo, managers });
    const authz = createProjectAuthz({ managers });
    expect(inWorld((await access.accessibleProjectIds(mia.id, mia.roles, null)) ?? [])).toEqual(sorted([w.projects.PA, w.projects.PAB]));
    expect(await access.canViewProject(mia.id, mia.roles, w.projects.PA)).toBe(true);
    expect(await access.canViewProject(mia.id, mia.roles, w.projects.PB)).toBe(false);
    expect(await access.canViewProject(mia.id, mia.roles, w.projects.PC)).toBe(false);
    expect(await access.canViewTask(mia.id, mia.roles, w.tasks.TA1)).toBe(true);
    expect(await access.canViewTask(mia.id, mia.roles, w.tasks.TB1)).toBe(false);
    expect(await authz.canManageProject(mia.id, mia.roles, w.projects.PA)).toBe(true);
    expect(await authz.canManageProject(mia.id, mia.roles, w.projects.PAB)).toBe(true);
    expect(await authz.canManageProject(mia.id, mia.roles, w.projects.PB)).toBe(false);
    expect(await authz.canManageTask(mia.id, mia.roles, w.tasks.TA1)).toBe(true);
    expect(await authz.canManageTask(mia.id, mia.roles, w.tasks.TB1)).toBe(false);
    // An employee of A (amy, on no team) still sees nothing: the leg needs the role.
    expect(inWorld((await access.accessibleProjectIds(w.people.amy, ['EMPLOYEE'], null)) ?? [])).toEqual([]);
  });

  it('their companies; may they lead a company; who can see a project and who may be assigned there include them', async () => {
    expect(sorted(await managerCompanyIds(prisma, mia))).toEqual(sorted([w.companies.A]));
    expect(await canLeadCompany(prisma, mia, w.companies.A)).toBe(true);
    expect(await canLeadCompany(prisma, mia, w.companies.B)).toBe(false);
    expect(await managerCompanyIds(prisma, w.as.amy)).toEqual([]);
    const companies = createCompanyAccess(prisma);
    expect([...(await companies.whoCanSeeProject(w.projects.PA, [miaId, w.people.amy]))]).toEqual([miaId]);
    expect([...(await companies.whoCanSeeProject(w.projects.PB, [miaId]))]).toEqual([]);
    expect(await projectAudienceIds(prisma, w.projects.PA, [miaId, w.people.amy])).toEqual([miaId]);
    expect(await projectAudienceIds(prisma, w.projects.PB, [miaId])).toEqual([]);
  });

  it('a role taken away counts on the next request (read from the database, nothing cached)', async () => {
    const repo = createPrismaProjectRepository(prisma);
    const access = createProjectAccess({ projects: repo, managers: createPrismaProjectManagerLookup(prisma) });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'MANAGER' } });
    await prisma.userRole.delete({ where: { userId_roleId: { userId: miaId, roleId: role.id } } });
    try {
      expect(await access.canViewProject(miaId, ['MANAGER'], w.projects.PA)).toBe(false);
    } finally {
      await prisma.userRole.create({ data: { userId: miaId, roleId: role.id } });
    }
    expect(await access.canViewProject(miaId, ['MANAGER'], w.projects.PA)).toBe(true);
  });

  it('KPIs: leads the people of their companies only; weekly summary: counted as someone who runs projects', async () => {
    const kpi = createPrismaKpiAccess(prisma, { projectAccess: createProjectAccess({ projects: createPrismaProjectRepository(prisma), managers: createPrismaProjectManagerLookup(prisma) }), projectAuthz: createProjectAuthz({ managers: createPrismaProjectManagerLookup(prisma) }) });
    expect(await kpi.leadsPerson!(miaId, w.people.amy)).toBe(true);
    expect(await kpi.leadsPerson!(miaId, w.people.cat)).toBe(true);
    expect(await kpi.leadsPerson!(miaId, w.people.bob)).toBe(false);
    expect(await kpi.leadsPerson!(w.people.ana, w.people.amy)).toBe(false);
    expect(inWorld(await kpi.runProjectIds(miaId))).toEqual(sorted([w.projects.PA, w.projects.PAB]));
    const weekly = await createPrismaWeeklySummaryPeople(prisma).find(miaId);
    expect(weekly?.roles).toEqual(['MANAGER']);
  });

  it('12 Dec 2026 — the Performance picker: the people of their projects and companies, never wider than leadsPerson', async () => {
    const kpi = createPrismaKpiAccess(prisma, { projectAccess: createProjectAccess({ projects: createPrismaProjectRepository(prisma), managers: createPrismaProjectManagerLookup(prisma) }), projectAuthz: createProjectAuthz({ managers: createPrismaProjectManagerLookup(prisma) }) });
    const world = new Set([...Object.values(w.people), miaId]);
    const ids = async (where: Parameters<NonNullable<typeof kpi.activePeople>>[0]) => sorted((await kpi.activePeople!(where)).map((p) => p.id).filter((id) => world.has(id)));
    // Mia: the teams of PA and PAB (ana, cat, ben) and company A's people (amy, herself) — not bob (B) nor gus (archived C).
    expect(await ids({ projectIds: await kpi.runProjectIds(miaId), ledBy: miaId })).toEqual(sorted([w.people.ana, w.people.cat, w.people.ben, w.people.amy, miaId]));
    // Ben runs PB (its owner): PB's owner and team only; the company leg needs the role.
    expect(await ids({ projectIds: [w.projects.PB], ledBy: null })).toEqual(sorted([w.people.ben, w.people.cat]));
    expect(await ids({ projectIds: [], ledBy: w.people.ana })).toEqual([]);
    // An administrator: everyone active.
    expect(await ids(null)).toEqual(sorted([...world]));
    // Every company-leg person is one leadsPerson agrees with.
    for (const id of await ids({ projectIds: [], ledBy: miaId })) if (id !== miaId) expect(await kpi.leadsPerson!(miaId, id)).toBe(true);
  });
});

describe('Manager role — over HTTP (the real routes)', () => {
  it('lists, opens and edits A’s projects (canManage); B’s and C’s are 404', async () => {
    const list = (await app.get(mia, '/projects')) as Array<{ id: string; canManage: boolean }>;
    const mine = list.filter((p) => Object.values(w.projects).includes(p.id));
    expect(sorted(mine.map((p) => p.id))).toEqual(sorted([w.projects.PA, w.projects.PAB]));
    expect(mine.every((p) => p.canManage)).toBe(true);
    expect(((await app.get(mia, `/projects/${w.projects.PA}`)) as { canManage: boolean }).canManage).toBe(true);
    expect((await app.getRaw(mia, `/projects/${w.projects.PB}`)).statusCode).toBe(404);
    expect((await app.getRaw(mia, `/projects/${w.projects.PC}`)).statusCode).toBe(404);
    const edit = await app.put(mia, `/projects/${w.projects.PA}`, { description: 'Edited by the Manager' });
    expect(edit.statusCode, edit.body).toBe(200);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: w.projects.PA } })).description).toBe('Edited by the Manager');
    expect([403, 404]).toContain((await app.put(mia, `/projects/${w.projects.PB}`, { description: 'no' })).statusCode);
    expect((await app.getRaw(mia, `/tasks/${w.tasks.TA1}`)).statusCode).toBe(200);
    expect((await app.getRaw(mia, `/tasks/${w.tasks.TB1}`)).statusCode).toBe(404);
    expect((await app.getRaw(mia, `/meetings/${w.meetings.MA}`)).statusCode).toBe(200);
    expect([403, 404]).toContain((await app.getRaw(mia, `/meetings/${w.meetings.MB}`)).statusCode);
  });

  it('Reports: A’s projects only; another company’s project named is 404; employees are refused', async () => {
    const rows = (await app.get(mia, '/reports/projects')) as Array<{ projectId: string }>;
    expect(inWorld(rows.map((r) => r.projectId))).toEqual(sorted([w.projects.PA, w.projects.PAB]));
    expect((await app.getRaw(mia, `/reports/status?projectId=${w.projects.PA}`)).statusCode).toBe(200);
    expect((await app.getRaw(mia, `/reports/status?projectId=${w.projects.PB}`)).statusCode).toBe(404);
    expect((await app.getRaw(mia, `/reports/workload?userId=${w.people.amy}`)).statusCode).toBe(200);
    expect((await app.getRaw(mia, `/reports/workload?userId=${w.people.bob}`)).statusCode).toBe(404);
    expect((await app.getRaw(w.as.amy, '/reports/projects')).statusCode).toBe(403);
    const pdf = await app.getRaw(mia, '/reports/projects.csv');
    expect(pdf.statusCode).toBe(200);
  });

  it('Management: allowed, A’s projects only', async () => {
    expect(await app.get(mia, '/management/access')).toMatchObject({ allowed: true });
    const overview = (await app.get(mia, '/management/overview')) as { options: { projects: Array<{ id: string }> } };
    expect(inWorld(overview.options.projects.map((p) => p.id))).toEqual(sorted([w.projects.PA, w.projects.PAB]));
    expect(await app.get(w.as.amy, '/management/access')).toMatchObject({ allowed: false });
  });

  it('administrators’ pages are 403: System Settings (the central check; the handler never runs)', async () => {
    expect((await app.getRaw(mia, '/system-settings')).statusCode).toBe(403);
    expect((await app.getRaw(w.as.admin, '/system-settings')).statusCode).toBe(200);
  });
});
