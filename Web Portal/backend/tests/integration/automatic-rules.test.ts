import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaRuleStore } from '../../src/modules/automation/prisma-rule-store';
import { createPrismaRuleFacts, createPrismaRuleLookups } from '../../src/modules/automation/prisma-rule-ports';
import { ruleInputSchema } from '../../src/modules/automation/rule-definition';
import { createRuleService } from '../../src/modules/automation/rule-service';
import { asRule, withRuleMarks } from '../../src/lib/rule-marks';
import { ruleOfMeta } from '../../src/modules/activity/prisma-activity-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Automatic rules (15 Dec 2026): the rules' storage (JSON round trip, "all projects" as null), the run history
// kept to the last 50, a time rule's once-per-due-date mark under a race, the "Automatic rule: <name>" stamp on
// activity and comments, and the task facts the engine reads (company, archived project, time candidates).
const prisma = testPrisma();
const marked = withRuleMarks(prisma);
const w = batch4aWorld(prisma, 'ARU');
const store = createPrismaRuleStore(prisma);
const facts = createPrismaRuleFacts(prisma);
const lookups = createPrismaRuleLookups(prisma);
const C1 = 'aru_company_contoso';
const C2 = 'aru_company_fabrikam';

async function cleanAll() {
  await prisma.automationRule.deleteMany({ where: { companyId: { in: [C1, C2] } } });
  const projects = (await prisma.project.findMany({ where: { code: { startsWith: 'ARU' } }, select: { id: true } })).map((p) => p.id);
  await prisma.comment.deleteMany({ where: { task: { projectId: { in: projects } } } });
  await prisma.projectCompany.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: [C1, C2] } } });
  await w.clean();
  await prisma.company.deleteMany({ where: { id: { in: [C1, C2] } } });
}
const input = (over: Record<string, unknown> = {}) => {
  const parsed = ruleInputSchema.parse({ companyId: C1, name: 'Late work', trigger: { type: 'OVERDUE', days: 3 }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }], ...over });
  return { name: parsed.name, enabled: parsed.enabled, projectIds: parsed.projectIds, trigger: parsed.trigger, conditions: parsed.conditions, actions: parsed.actions };
};

let admin: { id: string };
let p1: Awaited<ReturnType<typeof w.project>>;
let p2: Awaited<ReturnType<typeof w.project>>;

beforeAll(cleanAll);
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  await prisma.company.create({ data: { id: C1, name: 'ARU Contoso', code: 'ARUC' } });
  await prisma.company.create({ data: { id: C2, name: 'ARU Fabrikam', code: 'ARUF' } });
  admin = await w.user(true);
  p1 = await w.project(admin.id);
  p2 = await w.project(admin.id);
  await prisma.projectCompany.createMany({ data: [{ projectId: p1.p.id, companyId: C1 }, { projectId: p2.p.id, companyId: C2 }] });
});

describe('automatic rules storage', () => {
  it('saves and reads a rule as it was written; "all projects" stays null; edits and deletes', async () => {
    const r = await store.create(C1, input({ conditions: { tags: ['Site'] }, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], message: '{task} is late' }] }), admin.id);
    const back = (await store.get(r.id))!;
    expect(back.projectIds).toBeNull();
    expect(back.trigger).toEqual({ type: 'OVERDUE', days: 3, workingDays: false });
    expect(back.conditions.tags).toEqual(['Site']);
    expect(back.actions).toEqual([{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: '{task} is late' }]);
    expect(await store.count(C1)).toBe(1);
    expect(await store.count(C2)).toBe(0);

    const edited = await store.update(r.id, { enabled: false, projectIds: [p1.p.id] }, admin.id);
    expect(edited).toMatchObject({ enabled: false, projectIds: [p1.p.id], updatedById: admin.id });
    expect(await store.enabledTimeRules()).toHaveLength(0);
    await store.update(r.id, { enabled: true, projectIds: null }, admin.id);
    expect((await store.get(r.id))!.projectIds).toBeNull();
    expect((await store.enabledTimeRules()).map((x) => x.id)).toEqual([r.id]);
    expect(await store.enabledFor([C2])).toHaveLength(0);
    await store.remove(r.id);
    expect(await store.get(r.id)).toBeNull();
  });

  it('keeps the last 50 runs, newest first, and counts every run', async () => {
    const r = await store.create(C1, input(), admin.id);
    for (let i = 0; i < 53; i++) await store.recordRun(r.id, { taskId: null, taskKey: `ACME-${i}`, result: 'DONE', summary: `Run ${i}` }, new Date(Date.UTC(2026, 11, 15, 0, i)));
    const runs = await store.runs(r.id);
    expect(runs).toHaveLength(50);
    expect(runs[0]!.summary).toBe('Run 52');
    expect(runs.at(-1)!.summary).toBe('Run 3');
    const after = (await store.get(r.id))!;
    expect(after.runCount).toBe(53);
    expect(after.lastRunAt?.toISOString()).toBe('2026-12-15T00:52:00.000Z');
  });

  it('a time rule acts once per task and due date, even when two sweeps race; a failed run can try again', async () => {
    const r = await store.create(C1, input(), admin.id);
    const t = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    const both = await Promise.all([store.claimFire(r.id, t.id, 'od:2026-12-10'), store.claimFire(r.id, t.id, 'od:2026-12-10')]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await store.claimFire(r.id, t.id, 'od:2026-12-11')).toBe(true);
    await store.releaseFire(r.id, t.id, 'od:2026-12-10');
    expect(await store.claimFire(r.id, t.id, 'od:2026-12-10')).toBe(true);
    // Deleting the rule takes its marks and runs with it.
    await store.recordRun(r.id, { taskId: t.id, taskKey: t.key, result: 'DONE', summary: 'x' }, new Date());
    await store.remove(r.id);
    expect(await prisma.automationRuleFire.count({ where: { ruleId: r.id } })).toBe(0);
    expect(await prisma.automationRuleRun.count({ where: { ruleId: r.id } })).toBe(0);
  });
});

describe('what a rule writes is marked as the rule’s', () => {
  it('activity rows carry the rule; comments carry its name; nothing is marked outside a rule', async () => {
    const t = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    await asRule({ id: 'rule-1', name: 'Late work' }, async () => {
      await marked.activity.create({ data: { taskId: t.id, projectId: p1.p.id, userId: admin.id, action: 'RULE_RAN', meta: { did: ['Notified Sara Ali.'] } } });
      await marked.comment.create({ data: { taskId: t.id, userId: admin.id, body: 'Three days late.' } });
    });
    await marked.comment.create({ data: { taskId: t.id, userId: admin.id, body: 'By hand.' } });
    const a = await prisma.activity.findFirstOrThrow({ where: { taskId: t.id, action: 'RULE_RAN' } });
    expect(a.meta).toMatchObject({ did: ['Notified Sara Ali.'], byRule: { id: 'rule-1', name: 'Late work' } });
    expect(ruleOfMeta(a.meta)).toEqual({ id: 'rule-1', name: 'Late work' });
    const comments = await prisma.comment.findMany({ where: { taskId: t.id }, orderBy: { createdAt: 'asc' } });
    expect(comments.map((c) => [c.body, c.byRule])).toEqual([['Three days late.', 'Late work'], ['By hand.', null]]);
  });
});

describe('the facts the rules read', () => {
  it('a task’s company, status, tags and people; an archived project is left alone', async () => {
    const t = await w.task(p1.p.id, p1.p.code, p1.doing.id, admin.id, { priority: 'HIGH', dueDate: new Date('2026-12-01T00:00:00Z') });
    const f = (await facts.task(t.id))!;
    expect(f).toMatchObject({ key: t.key, companyIds: [C1], category: 'IN_PROGRESS', priority: 'HIGH', done: false, projectClosed: false });
    await prisma.project.update({ where: { id: p1.p.id }, data: { status: 'ARCHIVED' } });
    expect((await facts.task(t.id))!.projectClosed).toBe(true);
  });

  it('time candidates: open tasks with a due date in the company’s live projects only', async () => {
    const due = new Date('2026-12-01T00:00:00Z');
    const open = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id, { dueDate: due });
    await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    await w.task(p1.p.id, p1.p.code, p1.done.id, admin.id, { dueDate: due });
    await w.task(p2.p.id, p2.p.code, p2.todo.id, admin.id, { dueDate: due });
    expect((await facts.timeCandidates(C1, null)).map((x) => x.id)).toEqual([open.id]);
    expect(await facts.timeCandidates(C1, [p2.p.id])).toEqual([]);
  });

  it('lookups: active company, its projects, a task by number', async () => {
    const t = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    expect(await lookups.companyActive(C1)).toBe(true);
    expect(await lookups.companyActive('aru_nope')).toBe(false);
    expect(await lookups.projectsInCompany(C1, [p1.p.id, p2.p.id])).toEqual([p1.p.id]);
    expect(await lookups.taskIdByKey(t.key)).toBe(t.id);
    expect(await lookups.taskIdByKey('ARU-NOPE-1')).toBeNull();
  });

  it('a company Manager (owner, 15 Dec 2026) manages only their own companies’ rules, read from the database', async () => {
    const mgr = await w.user();
    await prisma.userRole.create({ data: { userId: mgr.id, roleId: 'role_builtin_manager' } });
    const colleague = await w.user();
    const outsider = await w.user();
    await prisma.companyMember.createMany({ data: [{ companyId: C1, userId: mgr.id }, { companyId: C1, userId: colleague.id }, { companyId: C2, userId: outsider.id }] });
    const manager = { id: mgr.id, roles: ['MANAGER'] };
    const rules = createRuleService({ store, lookups, engine: { test: async () => ({ matches: true, steps: [] }) as never } });

    expect(await lookups.companiesLedBy({ id: admin.id, roles: ['ADMIN'] })).toBeNull();
    expect(await lookups.companiesLedBy(manager)).toEqual([C1]);
    expect(await lookups.companiesLedBy({ id: colleague.id, roles: ['EMPLOYEE'] })).toEqual([]);
    expect((await lookups.peopleInCompany(C1, [colleague.id, outsider.id])).sort()).toEqual([colleague.id]);

    // The form's choices: their company, its projects and its people only.
    const opts = await lookups.options([C1]);
    expect(opts.companies.map((c) => c.id).filter((id) => [C1, C2].includes(id))).toEqual([C1]);
    expect(opts.projects.map((p) => p.id)).toContain(p1.p.id);
    expect(opts.projects.map((p) => p.id)).not.toContain(p2.p.id);
    expect(opts.people.map((p) => p.id)).toContain(colleague.id);
    expect(opts.people.map((p) => p.id)).not.toContain(outsider.id);
    expect((await lookups.options(null)).projects.map((p) => p.id)).toEqual(expect.arrayContaining([p1.p.id, p2.p.id]));

    const theirs = await rules.create({ companyId: C2, name: 'Fabrikam rule', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] }, { id: admin.id, roles: ['ADMIN'] });
    const mine = await rules.create({ companyId: C1, name: 'Contoso rule', projectIds: [p1.p.id], trigger: { type: 'TASK_DONE' }, actions: [{ type: 'NOTIFY', userIds: [colleague.id] }] }, manager);
    expect(mine.createdById).toBe(mgr.id);
    expect((await rules.list(null, manager)).map((r) => r.id)).toEqual([mine.id]);
    await expect(rules.create({ companyId: C1, name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'NOTIFY', userIds: [outsider.id] }] }, manager)).rejects.toMatchObject({ status: 400 });
    await expect(rules.create({ companyId: C2, name: 'x', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] }, manager)).rejects.toMatchObject({ status: 403 });
    await expect(rules.update(theirs.id, { enabled: false }, manager)).rejects.toMatchObject({ status: 403 });
    await expect(rules.remove(theirs.id, manager)).rejects.toMatchObject({ status: 403 });
    expect((await store.get(theirs.id))!.enabled).toBe(true);
    expect((await rules.update(mine.id, { enabled: false }, manager)).enabled).toBe(false);
    await rules.remove(mine.id, manager);

    // Leaving the company (or the company closing) ends it at once: read on every request, never cached.
    await prisma.companyMember.deleteMany({ where: { companyId: C1, userId: mgr.id } });
    expect(await lookups.companiesLedBy(manager)).toEqual([]);
    expect(await rules.list(null, manager)).toEqual([]);
  });
});
