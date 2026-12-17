import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaMicoAiData } from '../../src/modules/mico-ai/prisma-mico-ai-data';
import { createMicoAiTools } from '../../src/modules/mico-ai/mico-ai-tools';
import { createPrismaRulesPort } from '../../src/modules/mico-ai/rules/prisma-rules-port';
import { createProjectAccess } from '../../src/modules/projects/project-access';
import { createProjectAuthz } from '../../src/modules/projects/project-authz';
import { createPrismaProjectRepository } from '../../src/modules/projects/prisma-project-repository';
import { createPrismaProjectManagerLookup } from '../../src/modules/projects/prisma-member-repository';
import { createMeetingAccess } from '../../src/modules/meetings/meeting-access';
import { createPrismaMeetingRepository } from '../../src/modules/meetings/prisma-meeting-repository';
import { createPrismaFinalMinutesRepository } from '../../src/modules/meetings/final-minutes-repository';
import { createCompanyAccess } from '../../src/modules/companies/company-access';
import { DELETE_NOT_ALLOWED } from '../../src/modules/tasks/task-delete-rule';
import type { Viewer } from '../../src/modules/mico-ai/mico-ai-data';
import type { RulePersonPolicy } from '../../src/modules/mico-ai/rules/rules-port';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied. MICO AI's rule lookups
// over the real queries and access rules (17 Dec 2026): own level and own access only — an employee
// never reaches another company's task, another person's notice, or an automatic rule's name; a Manager
// runs only their own company's projects.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const NOW = new Date('2026-12-17T08:00:00Z');
const day = (key: string) => new Date(`${key}T12:00:00.000Z`);
const U = { admin: 'mar-admin', mgr: 'mar-mgr', pm: 'mar-pm', emp: 'mar-emp', other: 'mar-other' } as const;
const CO = { a: 'MAR Contoso', b: 'MAR Fabrikam' } as const;
const ids: Record<string, string> = {};
const V: Record<keyof typeof U, Viewer> = {} as never;

const POLICY: RulePersonPolicy = {
  companyName: 'MAR Contoso',
  quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true },
  quiet: { now: false, endsAt: null, nextStart: null, zone: 'Asia/Muscat' },
  pause: null,
  kinds: [
    { key: 'overdue', types: ['TASK_OVERDUE'], required: false, on: true, current: { bell: true, push: true, email: false } },
    { key: 'status', types: ['TASK_STATUS', 'TASK_RULE'], required: false, on: true, current: { bell: true, push: false, email: false } },
  ],
};

async function cleanup() {
  const users = await prisma.user.findMany({ where: { username: { in: Object.values(U) } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({ where: { name: { in: Object.values(CO) } }, select: { id: true } });
  const cids = companies.map((c) => c.id);
  const projects = await prisma.project.findMany({ where: { code: { in: ['MARA', 'MARB'] } }, select: { id: true } });
  const pids = projects.map((p) => p.id);
  await prisma.automationRule.deleteMany({ where: { companyId: { in: cids } } });
  await prisma.notification.deleteMany({ where: { userId: { in: uids } } });
  await prisma.smsMessage.deleteMany({ where: { userId: { in: uids } } });
  await prisma.activity.deleteMany({ where: { userId: { in: uids } } });
  await prisma.task.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.projectCompany.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.project.deleteMany({ where: { id: { in: pids } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: cids } } });
  await prisma.user.updateMany({ where: { id: { in: uids } }, data: { primaryCompanyId: null } }).catch(() => undefined);
  await prisma.company.deleteMany({ where: { id: { in: cids } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: uids } } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}

function tools() {
  const projectAccess = createProjectAccess({ projects: createPrismaProjectRepository(prisma), managers: createPrismaProjectManagerLookup(prisma) });
  const projectAuthz = createProjectAuthz({ managers: createPrismaProjectManagerLookup(prisma) });
  const meetingAccess = createMeetingAccess({
    meetings: createPrismaMeetingRepository(prisma),
    projectAccess: {
      canViewProject: (u, r, p) => projectAccess.canViewProject(u, r, p),
      accessibleProjectIds: (u, r, pick?: string | null) => projectAccess.accessibleProjectIds(u, r, pick),
      canManageProject: (u, r, p) => projectAuthz.canManageProject(u, r, p),
    },
  });
  const data = createPrismaMicoAiData({ prisma, projectAccess, meetingAccess, conversationIdsFor: async () => [], finalMinutes: createPrismaFinalMinutesRepository(prisma) });
  const companyAccess = createCompanyAccess(prisma);
  const settingCalls: string[] = [];
  const rules = createPrismaRulesPort({
    prisma,
    data,
    projectAccess,
    projectAuthz,
    activeCompanyIds: (u) => companyAccess.activeCompanyIds(u),
    personPolicy: async () => POLICY,
    companyPolicy: async () => ({ required: ['escalation'] }),
    projectHealth: async () => ({ rag: 'GREEN', reasons: [], completion: { mode: 'COUNT', pct: 0 }, timeUsedPct: null, risks: [], counts: { open: 2, overdue: 1 } }),
    carryForward: async () => ({ enabled: true, statuses: ['TODO'] }),
    smsSetup: async () => {
      settingCalls.push('sms');
      return { on: true };
    },
    aiSetup: async () => {
      settingCalls.push('ai');
      return { aiAnswersReady: false };
    },
  });
  return { t: createMicoAiTools({ data, rules, timeZone: 'Asia/Muscat', now: () => NOW }), settingCalls };
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const role = (name: string) => prisma.role.upsert({ where: { name }, update: {}, create: { name } });
  const user = async (username: string, firstName: string, lastName: string, roleName = 'EMPLOYEE') => {
    const r = await role(roleName);
    return prisma.user.create({ data: { username, email: `${username}@mico360.test`, passwordHash: 'x', firstName, lastName, roles: { create: { roleId: r.id } } } });
  };
  const admin = await user(U.admin, 'Nadia', 'Karim', 'ADMIN');
  const mgr = await user(U.mgr, 'Hana', 'Yusuf', 'MANAGER');
  const pm = await user(U.pm, 'Omar', 'Haddad');
  const emp = await user(U.emp, 'Sara', 'Nasser');
  const other = await user(U.other, 'Layla', 'Faris');
  Object.assign(ids, { admin: admin.id, mgr: mgr.id, pm: pm.id, emp: emp.id, other: other.id });
  V.admin = { userId: admin.id, roles: ['ADMIN'] };
  V.mgr = { userId: mgr.id, roles: ['MANAGER'] };
  V.pm = { userId: pm.id, roles: ['EMPLOYEE'] };
  V.emp = { userId: emp.id, roles: ['EMPLOYEE'] };
  V.other = { userId: other.id, roles: ['EMPLOYEE'] };

  const ca = await prisma.company.create({ data: { name: CO.a, code: 'MARA' } });
  const cb = await prisma.company.create({ data: { name: CO.b, code: 'MARB' } });
  ids.ca = ca.id;
  ids.cb = cb.id;
  for (const [c, us] of [
    [ca.id, [admin.id, mgr.id, pm.id, emp.id]],
    [cb.id, [admin.id, other.id]],
  ] as const) {
    for (const u of us) await prisma.companyMember.create({ data: { companyId: c, userId: u } });
  }

  const project = async (code: string, name: string, companyId: string, ownerId: string, memberIds: string[]) => {
    const p = await prisma.project.create({
      data: { code, name, status: 'ACTIVE', ownerId, createdById: admin.id, mainCompanyId: companyId, companies: { create: { companyId } }, members: { create: [ownerId, ...memberIds].map((userId) => ({ userId })) } },
    });
    const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
    await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'Done', category: 'DONE', position: 1 } });
    return { p, todo };
  };
  const a = await project('MARA', 'MAR Rig Inspection', ca.id, pm.id, [emp.id]);
  const b = await project('MARB', 'MAR Fabrikam Rollout', cb.id, other.id, []);
  ids.pa = a.p.id;
  ids.pb = b.p.id;

  const task = (key: string, title: string, projectId: string, columnId: string, createdById: string, assignee: string, extra: Record<string, unknown> = {}) =>
    prisma.task.create({ data: { key, title, projectId, columnId, createdById, dueDate: day('2026-12-10'), boardDate: day('2026-12-10'), assignees: { create: { userId: assignee } }, ...extra } });
  const t1 = await task('MARA-1', 'Pressure test', a.p.id, a.todo.id, pm.id, emp.id);
  const t2 = await task('MARA-2', 'Follow-up of MARA-1', a.p.id, a.todo.id, pm.id, pm.id);
  const f1 = await task('MARB-1', 'Fabrikam secret contract', b.p.id, b.todo.id, other.id, other.id);
  Object.assign(ids, { t1: t1.id, t2: t2.id, f1: f1.id });

  const rule = await prisma.automationRule.create({ data: { companyId: ca.id, name: 'Escalate late pressure tests', trigger: {}, conditions: [], actions: [], createdById: admin.id } });
  await prisma.automationRuleRun.create({ data: { ruleId: rule.id, taskId: t1.id, taskKey: 'MARA-1', result: 'DONE', summary: 'Created the follow-up task MARA-2 for Omar Haddad.', createdAt: new Date(t2.createdAt.getTime() - 1000) } });
  await prisma.automationRuleRun.create({ data: { ruleId: rule.id, taskId: t1.id, taskKey: 'MARA-1', result: 'DONE', summary: 'Told Sara.', createdAt: new Date('2026-12-16T05:59:00Z') } });

  await prisma.notification.create({ data: { userId: emp.id, type: 'TASK_OVERDUE', title: 'MARA-1 is overdue', entityType: 'task', entityId: t1.id, projectId: a.p.id, createdAt: new Date('2026-12-16T05:00:00Z') } });
  await prisma.notification.create({ data: { userId: emp.id, type: 'TASK_RULE', title: 'Automatic rule: Escalate late pressure tests', entityType: 'task', entityId: t1.id, projectId: a.p.id, createdAt: new Date('2026-12-16T06:00:00Z') } });
  const secret = await prisma.notification.create({ data: { userId: other.id, type: 'TASK_ASSIGNED', title: 'MARB-1 assigned to you', entityType: 'task', entityId: f1.id, projectId: b.p.id } });
  ids.secretNotice = secret.id;
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const row = (r: { rows: Array<{ values: Record<string, unknown> }> }, action: string) => r.rows.find((x) => x.values.action === action)?.values;

describe('MICO AI rule lookups on the database', () => {
  it('my_access: each role’s own projects and companies', async () => {
    const { t } = tools();
    const emp = await t.run(V.emp, 'my_access', {});
    expect(emp.rows.map((r) => r.values.project)).toEqual(['MAR Rig Inspection']);
    expect(emp.details).toMatchObject({ role: 'Employee', companies: ['MAR Contoso'] });
    const pm = await t.run(V.pm, 'my_access', {});
    expect(pm.rows[0]!.values).toMatchObject({ yourRole: 'Owner', runsIt: 'Yes' });
    const mgr = await t.run(V.mgr, 'my_access', {});
    expect(mgr.rows.map((r) => r.values.project)).toEqual(['MAR Rig Inspection']);
    expect(mgr.rows[0]!.values.runsIt).toBe('Yes');
    expect(JSON.stringify(mgr)).not.toContain('Fabrikam Rollout');
  });

  it('why_task: the delete rule and overdue from the real records', async () => {
    const { t } = tools();
    const r = await t.run(V.emp, 'why_task', { task: 'MARA-1' });
    expect(row(r, 'Delete')).toMatchObject({ allowed: 'No' });
    expect((r.details as { overdue: string }).overdue).toMatch(/^Overdue:/);
    expect((r.details as { askAbout: string }).askAbout).toBe('Its project is run by Omar Haddad.');
    const mgr = await t.run(V.mgr, 'why_task', { task: 'MARA-1' });
    expect(row(mgr, 'Delete')).toMatchObject({ allowed: 'No', why: DELETE_NOT_ALLOWED }); // runs it, but didn't make it
    expect(row(mgr, 'Set or remove Super Urgent')!.allowed).toBe('Yes');
  });

  it('why_task: a rule-made task — the rule’s name only for its company’s leads', async () => {
    const { t } = tools();
    const pm = await t.run(V.pm, 'why_task', { task: 'MARA-2' });
    expect(JSON.stringify(pm)).not.toContain('Escalate late pressure tests');
    expect((pm.details as { cameFrom: string }).cameFrom).toMatch(/automatic rule of your company .*Nadia Karim, Hana Yusuf/);
    const mgr = await t.run(V.mgr, 'why_task', { task: 'MARA-2' });
    expect((mgr.details as { cameFrom: string }).cameFrom).toBe('Created by the automatic rule “Escalate late pressure tests”.');
  });

  it('MUST NOT: another company’s task, for an employee and for a Manager', async () => {
    const { t } = tools();
    for (const v of [V.emp, V.mgr, V.pm]) {
      const r = await t.run(v, 'why_task', { task: 'MARB-1' });
      expect(r.error).toBe('No task you can see matches “MARB-1”.');
      expect(JSON.stringify(r)).not.toContain('secret');
    }
    expect((await t.run(V.admin, 'why_task', { task: 'MARB-1' })).error).toBeUndefined();
  });

  it('why_notified: own notices only; the rule behind one is named only to its leads', async () => {
    const { t } = tools();
    const mine = await t.run(V.emp, 'why_notified', { text: 'overdue' });
    expect(mine.details).toMatchObject({ channel: 'bell', title: 'MARA-1 is overdue' });
    expect(mine.detailRefs?.map((x) => x.type)).toEqual(['task', 'page']);
    const ruled = await t.run(V.emp, 'why_notified', { text: 'Automatic rule' });
    expect((ruled.details as { sentBy: { automaticRule: string } }).sentBy.automaticRule).toBe('an automatic rule of your company');
    const theirs = await t.run(V.emp, 'why_notified', { notice: ids.secretNotice });
    expect(theirs.error).toMatch(/Only your own/);
    expect(JSON.stringify(theirs)).not.toContain('MARB-1');
  });

  it('who_to_ask: the project’s managers; the company’s leads — never another company’s', async () => {
    const { t } = tools();
    const p = await t.run(V.emp, 'who_to_ask', { project: 'MARA' });
    expect(p.rows.map((r) => r.values.person)).toEqual(['Omar Haddad']);
    const c = await t.run(V.emp, 'who_to_ask', { topic: 'notifications' });
    expect(c.rows.map((r) => r.values.person)).toContain('Hana Yusuf');
    const o = await t.run(V.other, 'who_to_ask', { topic: 'notifications' });
    expect(o.rows.map((r) => r.values.person)).not.toContain('Hana Yusuf');
    expect((await t.run(V.mgr, 'who_to_ask', { project: 'MARB' })).error).toBe('No project you can see matches “MARB”.');
  });

  it('setting_explained: values only for who can change them; a Manager’s rules list is their own company’s', async () => {
    const e = tools();
    const emp = await e.t.run(V.emp, 'setting_explained', { setting: 'SMS gateway' });
    expect(e.settingCalls).toEqual([]);
    expect((emp.details as { notForYou: { managedBy: string[] } }).notForYou.managedBy).toEqual(['Nadia Karim']);
    const mgr = await e.t.run(V.mgr, 'setting_explained', { setting: 'automatic rules' });
    expect((mgr.details as { value: unknown }).value).toEqual({ rules: [{ name: 'Escalate late pressure tests', on: true, company: 'MAR Contoso' }] });
    const other = await e.t.run(V.other, 'setting_explained', { setting: 'automatic rules' });
    expect(JSON.stringify(other)).not.toContain('Escalate late pressure tests');
  });
});
