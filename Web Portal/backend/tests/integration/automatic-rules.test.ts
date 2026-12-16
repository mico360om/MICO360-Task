import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaRuleStore } from '../../src/modules/automation/prisma-rule-store';
import { createPrismaRuleFacts, createPrismaRuleLookups, createPrismaRuleReachFacts } from '../../src/modules/automation/prisma-rule-ports';
import { ruleInputSchema } from '../../src/modules/automation/rule-definition';
import { createRuleService } from '../../src/modules/automation/rule-service';
import { asRule, withRuleMarks } from '../../src/lib/rule-marks';
import { ruleOfMeta } from '../../src/modules/activity/prisma-activity-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Automatic rules (15 Dec 2026): the rules' storage (JSON round trip, "all projects" as null), the run history
// (16 Dec 2026: kept to the last 1,000, filtered, counted per 7/30 days), the rules' order, delayed runs (one per rule and
// task, even under a race), a time rule's once-per-due-date mark under a race, the "Automatic rule: <name>" stamp on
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
  await prisma.taskFieldValue.deleteMany({ where: { task: { projectId: { in: projects } } } });
  await prisma.projectTaskField.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.projectCompany.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: [C1, C2] } } });
  await w.clean();
  await prisma.company.deleteMany({ where: { id: { in: [C1, C2] } } });
}
const input = (over: Record<string, unknown> = {}) => {
  const parsed = ruleInputSchema.parse({ companyId: C1, name: 'Late work', trigger: { type: 'OVERDUE', days: 3 }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }], ...over });
  return { name: parsed.name, enabled: parsed.enabled, projectIds: parsed.projectIds, trigger: parsed.trigger, conditions: parsed.conditions, actions: parsed.actions, delayMinutes: parsed.delayMinutes };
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

  it('the run history: newest first, filtered by result, words and time, counted per span; every run counted', async () => {
    const r = await store.create(C1, input(), admin.id);
    for (let i = 0; i < 53; i++) await store.recordRun(r.id, { taskId: null, taskKey: `ACME-${i}`, result: i % 10 === 0 ? 'FAILED' : 'DONE', summary: `Run ${i}` }, new Date(Date.UTC(2026, 11, 15, 0, i)));
    const runs = await store.runs(r.id, {}, 50);
    expect(runs).toHaveLength(50);
    expect(runs[0]!.summary).toBe('Run 52');
    expect(runs.at(-1)!.summary).toBe('Run 3');
    expect((await store.runs(r.id, { result: 'FAILED' })).map((x) => x.taskKey)).toEqual(['ACME-50', 'ACME-40', 'ACME-30', 'ACME-20', 'ACME-10', 'ACME-0']);
    expect((await store.runs(r.id, { q: 'acme-5' })).map((x) => x.taskKey)).toEqual(['ACME-52', 'ACME-51', 'ACME-50', 'ACME-5']);
    expect(await store.runs(r.id, { from: new Date(Date.UTC(2026, 11, 15, 0, 50)), to: new Date(Date.UTC(2026, 11, 15, 0, 51)) })).toHaveLength(2);
    const counts = await store.runCounts([r.id, 'aru-none'], new Date(Date.UTC(2026, 11, 15, 0, 43)), new Date(Date.UTC(2026, 11, 15, 0, 3)));
    expect(counts.get(r.id)).toEqual({ week: 10, month: 50 });
    expect(counts.get('aru-none')).toEqual({ week: 0, month: 0 });
    const after = (await store.get(r.id))!;
    expect(after.runCount).toBe(53);
    expect(after.lastRunAt?.toISOString()).toBe('2026-12-15T00:52:00.000Z');
  });

  it('keeps a delay and a place: new rules go last, the order is saved, the delay round-trips', async () => {
    const a = await store.create(C1, input({ name: 'A', trigger: { type: 'TASK_DONE' }, delayMinutes: 90 }), admin.id);
    const b = await store.create(C1, input({ name: 'B' }), admin.id);
    const other = await store.create(C2, input({ name: 'F' }), admin.id);
    expect([a.position, b.position, other.position]).toEqual([0, 1, 0]);
    expect((await store.get(a.id))!.delayMinutes).toBe(90);
    await store.reorder(C1, [b.id, a.id]);
    expect((await store.list(C1)).map((r) => r.name)).toEqual(['B', 'A']);
    expect((await store.update(a.id, { delayMinutes: null }, admin.id)).delayMinutes).toBeNull();
    // A rule of another company is never moved by this company's order.
    await store.reorder(C1, [other.id]);
    expect((await store.get(other.id))!.position).toBe(0);
  });

  it('a delayed run: one per rule and task (even when two changes race), due ones in time order, taken once', async () => {
    const r = await store.create(C1, input({ trigger: { type: 'TASK_DONE' }, delayMinutes: 60 }), admin.id);
    const t1 = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    const t2 = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    const at = new Date('2026-12-16T08:00:00Z');
    const both = await Promise.all([
      store.delay({ ruleId: r.id, taskId: t1.id, actorId: admin.id, runAt: new Date('2026-12-16T09:00:00Z') }, at),
      store.delay({ ruleId: r.id, taskId: t1.id, actorId: null, runAt: new Date('2026-12-16T09:05:00Z') }, at),
    ]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await store.delay({ ruleId: r.id, taskId: t2.id, actorId: null, runAt: new Date('2026-12-16T08:30:00Z') }, at)).toBe(true);
    expect(await store.dueDelays(new Date('2026-12-16T08:45:00Z'), 10)).toEqual([expect.objectContaining({ taskId: t2.id, actorId: null })]);
    expect((await store.dueDelays(new Date('2026-12-16T10:00:00Z'), 10)).map((d) => d.taskId)).toEqual([t2.id, t1.id]);
    const taken = await Promise.all([store.takeDelay(r.id, t2.id), store.takeDelay(r.id, t2.id)]);
    expect(taken.filter(Boolean)).toHaveLength(1);
    // Deleting the rule takes its waiting runs with it.
    await store.remove(r.id);
    expect(await prisma.automationRuleDelay.count({ where: { ruleId: r.id } })).toBe(0);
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
    expect((await facts.timeCandidates(C1, null, 'due')).map((x) => x.id)).toEqual([open.id]);
    expect(await facts.timeCandidates(C1, [p2.p.id], 'due')).toEqual([]);
    // "open" (a scheduled rule): every open task of the company's live projects (the engine puts them in due order).
    const all = (await facts.timeCandidates(C1, null, 'open')).map((x) => x.id);
    expect(all).toHaveLength(2);
    expect(all).toContain(open.id);
    expect(await facts.timeCandidates(C1, null, 'start')).toEqual([]);
  });

  it('16 Dec 2026: start date, last activity, approval and custom field values', async () => {
    const t = await w.task(p1.p.id, p1.p.code, p1.todo.id, admin.id);
    const start = new Date('2026-12-01T00:00:00Z');
    await prisma.task.update({ where: { id: t.id }, data: { startDate: start, description: '<p>Gate at Rig 3</p>', approvalRequestedAt: new Date('2026-12-02T06:00:00Z') } });
    const field = await prisma.projectTaskField.create({ data: { projectId: p1.p.id, name: 'Site', nameKey: 'site', type: 'TEXT', createdById: admin.id } });
    await prisma.taskFieldValue.create({ data: { taskId: t.id, fieldId: field.id, value: 'Rig 3' } });
    const later = new Date(Date.now() + 60 * 60 * 1000);
    await prisma.activity.create({ data: { taskId: t.id, projectId: p1.p.id, userId: admin.id, action: 'COMMENTED', createdAt: later } });
    const f = (await facts.task(t.id))!;
    expect(f.startDate?.toISOString()).toBe(start.toISOString());
    expect(f.description).toContain('Rig 3');
    expect(f.approvalRequestedAt?.toISOString()).toBe('2026-12-02T06:00:00.000Z');
    expect(f.lastActivityAt?.toISOString()).toBe(later.toISOString());
    expect(f.fields).toEqual([{ def: expect.objectContaining({ id: field.id, name: 'Site', type: 'TEXT', archived: false }), value: 'Rig 3' }]);
    expect((await facts.timeCandidates(C1, null, 'start')).map((x) => x.id)).toEqual([t.id]);
    expect((await facts.timeCandidates(C1, null, 'approval')).map((x) => x.id)).toEqual([t.id]);
    // The form's choices include the company's custom fields, by name.
    expect((await lookups.options([C1])).fields).toEqual([expect.objectContaining({ name: 'Site', type: 'TEXT', projectIds: [p1.p.id] })]);
    // An archived field is left out.
    await prisma.projectTaskField.update({ where: { id: field.id }, data: { archivedAt: new Date() } });
    expect((await facts.task(t.id))!.fields).toEqual([]);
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

describe('a rule’s reach (17 Dec 2026)', () => {
  it('projects, project managers, people on open tasks, active staff, outside contacts and a task to preview with', async () => {
    const reach = createPrismaRuleReachFacts(prisma, { timeZone: 'Asia/Muscat', now: () => new Date('2026-12-16T08:00:00Z') });
    expect(reach.today()).toBe('2026-12-16');
    const boss = await w.user();
    const omar = await w.user();
    const sara = await w.user();
    const gone = await w.user();
    await prisma.user.update({ where: { id: gone.id }, data: { status: 'INACTIVE' } });
    await prisma.companyMember.create({ data: { companyId: C1, userId: boss.id } });
    const p3 = await w.project(boss.id);
    await prisma.projectCompany.create({ data: { projectId: p3.p.id, companyId: C1 } });

    // C1 has p1 and p3 (p2 is Fabrikam's): all of them, or the chosen ones that are in it.
    expect((await reach.projects(C1, null)).sort()).toEqual([p1.p.id, p3.p.id].sort());
    expect(await reach.projects(C1, [p3.p.id, p2.p.id])).toEqual([p3.p.id]);
    // p3 is run by its owner (a member of C1); p1's owner isn't in C1, so its notices go to the administrators.
    expect(await reach.runners([p3.p.id])).toEqual([boss.id]);
    const both = await reach.runners([p1.p.id, p3.p.id]);
    expect(both).toContain(boss.id);
    expect(both).toContain(admin.id);

    const open = await w.task(p3.p.id, p3.p.code, p3.todo.id, boss.id, { dueDate: new Date('2026-12-19T08:00:00Z') });
    const done = await w.task(p3.p.id, p3.p.code, p3.done.id, admin.id, { completedAt: new Date() });
    await prisma.taskAssignee.createMany({ data: [{ taskId: open.id, userId: omar.id }, { taskId: open.id, userId: gone.id }, { taskId: done.id, userId: sara.id }] });
    await prisma.taskWatcher.create({ data: { taskId: open.id, userId: sara.id } });
    await prisma.taskExternalContact.createMany({
      data: [
        { taskId: open.id, name: 'Site office', email: 'site@fabrikam.example' },
        { taskId: open.id, name: 'Site office (again)', email: 'SITE@fabrikam.example' },
        { taskId: open.id, name: 'No email', email: null },
        { taskId: done.id, name: 'Done task contact', email: 'pm@northwind.example' },
      ],
    });
    // Open tasks only (the finished one's people and contact don't count).
    const people = await reach.openTaskPeople([p3.p.id], { assignees: true, creators: true, watchers: true });
    expect(people.assignees.sort()).toEqual([omar.id, gone.id].sort());
    expect(people.creators).toEqual([boss.id]);
    expect(people.watchers).toEqual([sara.id]);
    expect(await reach.openTaskPeople([p3.p.id], { assignees: false, creators: false, watchers: true })).toEqual({ assignees: [], creators: [], watchers: [sara.id] });
    expect(await reach.activeStaff([omar.id, gone.id])).toEqual([omar.id]);
    expect(await reach.contactEmails([p3.p.id])).toBe(1);
    expect(await reach.sample([p3.p.id])).toEqual({ key: open.key, title: open.title, project: p3.p.name, dueDay: '2026-12-19' });
    expect(await reach.sample([p2.p.id])).toBeNull();
  });
});
