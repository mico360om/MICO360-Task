import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaDailyEmailSources } from '../../src/modules/daily-emails/prisma-daily-email-sources';
import { createPrismaApprovalSource } from '../../src/modules/tasks/prisma-approval-source';
import { COMPANY_MANAGER_ROLE } from '../../src/modules/auth/company-manager';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL (TEST_DATABASE_URL) with migrations applied.
// Owner, 30 Dec 2026: the Good morning email follows "Show my projects only" — other people's work comes only
// from the projects the person owns, manages or is on the team of. Their own tasks and meetings always show.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const sources = createPrismaDailyEmailSources(prisma);
const approvals = createPrismaApprovalSource(prisma, { canManageProject: async () => true });
const NOW = new Date('2026-12-30T04:00:00Z');
const day = { now: NOW, timeZone: 'Asia/Muscat' };
const EMAILS = ['dmp-boss@mico360.test', 'dmp-lead@mico360.test', 'dmp-worker@mico360.test'];
const CODES = ['DMPMINE', 'DMPTEAM', 'DMPOTHER'];
const COMPANY = 'DMPCO';
let boss = '';
let lead = '';
let worker = '';
/** Waiting tasks of other suites' projects (an administrator counts every project). */
let elsewhere = 0;

async function cleanup() {
  const ids = (await prisma.project.findMany({ where: { code: { in: CODES } }, select: { id: true } })).map((p) => p.id);
  await prisma.meeting.deleteMany({ where: { title: 'DMP meeting' } });
  await prisma.task.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
  await prisma.company.deleteMany({ where: { code: COMPANY } });
}
const setting = (id: string, on: boolean) => prisma.user.update({ where: { id }, data: { myProjectsOnly: on } });
const inEmail = async (id: string) => ({
  managed: [...new Set((await sources.tasks.managed(id, NOW)).map((t) => t.project.code))].sort(),
  projects: (await sources.tasks.projectFigures(id, day)).map((f) => f.project.code).sort(),
  approvals: await approvals.countFor(id),
});

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const role = (name: string) => prisma.role.upsert({ where: { name }, update: {}, create: { name } });
  const [admin, manager] = [await role('ADMIN'), await role(COMPANY_MANAGER_ROLE)];
  const user = async (email: string, roleId?: string) =>
    (await prisma.user.create({ data: { email, username: email.split('@')[0]!, passwordHash: 'x', firstName: 'Test', lastName: 'Person', ...(roleId ? { roles: { create: { roleId } } } : {}) } })).id;
  boss = await user(EMAILS[0]!, admin.id);
  lead = await user(EMAILS[1]!, manager.id);
  worker = await user(EMAILS[2]!);
  const company = await prisma.company.create({ data: { code: COMPANY, name: 'Fabrikam', members: { create: [boss, lead, worker].map((userId) => ({ userId })) } } });
  elsewhere = await approvals.countFor(boss);
  let n = 0;
  const project = async (code: string, extra: Record<string, unknown>) => {
    const p = await prisma.project.create({ data: { code, name: code, status: 'ACTIVE', createdById: worker, ownerId: worker, companies: { create: { companyId: company.id } }, ...extra } });
    const column = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'Doing', category: 'IN_PROGRESS', position: 0 } });
    const task = (who: string, more: Record<string, unknown> = {}) =>
      prisma.task.create({ data: { key: `${code}-${++n}`, title: `Task ${n}`, projectId: p.id, columnId: column.id, createdById: worker, dueDate: new Date('2026-12-20T00:00:00Z'), assignees: { create: { userId: who } }, ...more } });
    await task(worker, { needsApproval: true, approvalRequestedAt: new Date('2026-12-29T08:00:00Z') });
    return { p, task };
  };
  await project('DMPMINE', { managerId: lead });
  await project('DMPTEAM', { members: { create: [{ userId: lead }, { userId: boss }] } });
  const other = await project('DMPOTHER', {});
  await other.task(lead);
  await other.task(boss);
  await prisma.meeting.create({
    data: { title: 'DMP meeting', projectId: other.p.id, organizerId: worker, createdById: worker, status: 'SCHEDULED', startAt: new Date('2026-12-30T06:00:00Z'), endAt: new Date('2026-12-30T07:00:00Z'), attendees: { create: [{ userId: lead }, { userId: boss }] } },
  });
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('The Good morning email and “Show my projects only” (integration)', () => {
  it('a Manager with it off: every project of their companies, as before', async () => {
    await setting(lead, false);
    expect(await inEmail(lead)).toEqual({ managed: ['DMPMINE', 'DMPOTHER', 'DMPTEAM'], projects: ['DMPMINE', 'DMPOTHER', 'DMPTEAM'], approvals: 3 });
  });

  it('a Manager with it on: only the projects they own, manage or are on the team of', async () => {
    await setting(lead, true);
    expect(await inEmail(lead)).toEqual({ managed: ['DMPMINE', 'DMPTEAM'], projects: ['DMPMINE', 'DMPTEAM'], approvals: 2 });
  });

  it('an administrator: the count of tasks to approve follows it too', async () => {
    await setting(boss, false);
    expect((await inEmail(boss)).approvals).toBe(elsewhere + 3);
    await setting(boss, true);
    expect((await inEmail(boss)).approvals).toBe(1);
  });

  it('their own tasks and meetings always show, whatever the project', async () => {
    for (const id of [lead, boss]) {
      await setting(id, true);
      expect((await sources.tasks.pending(id)).map((t) => t.project.code)).toEqual(['DMPOTHER']);
      expect((await sources.tasks.meetingsBetween(id, new Date('2026-12-30T00:00:00Z'), new Date('2026-12-31T00:00:00Z'))).map((m) => m.title)).toEqual(['DMP meeting']);
    }
  });

  it('left on by someone who no longer has the setting (not a Manager or administrator): it changes nothing', async () => {
    await setting(worker, true);
    const on = await inEmail(worker);
    await setting(worker, false);
    expect(on).toEqual(await inEmail(worker));
    expect(on.projects).toEqual(['DMPMINE', 'DMPOTHER', 'DMPTEAM']);
  });
});
