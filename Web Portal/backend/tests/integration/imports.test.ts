import { categoryNameKey } from '../../src/modules/tasks/task-categories';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createImportService, type ImportActor, type ImportInput } from '../../src/modules/imports/import-service';
import { createTaskService } from '../../src/modules/tasks/task-service';
import { createPrismaProjectLookup, createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createAssigneeService } from '../../src/modules/tasks/assignee-service';
import { createPrismaAssigneeRepository, createPrismaTaskLookup } from '../../src/modules/tasks/prisma-assignee-repository';
import { createProjectService } from '../../src/modules/projects/project-service';
import { createPrismaPeopleLookup, createPrismaProjectRepository } from '../../src/modules/projects/prisma-project-repository';
import { createProjectCompanies } from '../../src/modules/companies/project-companies';
import { createProjectAccess } from '../../src/modules/projects/project-access';
import { createProjectAuthz } from '../../src/modules/projects/project-authz';
import { createPrismaProjectManagerLookup } from '../../src/modules/projects/prisma-member-repository';
import { createUserService } from '../../src/modules/users/user-service';
import { createPrismaUserRepository } from '../../src/modules/users/prisma-user-repository';
import { SAMPLE_TITLES, suggestMatches } from '../../src/modules/imports/import-fields';
import { readImportFile } from '../../src/modules/imports/import-read';
import { SAMPLE_ROW, STARTS_LATER } from '../../src/modules/imports/import-service';
import { SUPER_URGENT_WORDS } from '../../src/modules/tasks/task-service';
import { projectTemplateFile, taskListFile } from '../../src/modules/project-tasks-excel/project-tasks-files';
import { createPrismaProjectTasksSource } from '../../src/modules/project-tasks-excel/project-tasks-source';
import { ConflictError, ForbiddenError, ValidationError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Excel/CSV import (3 Dec 2026): tasks, users, guests and projects — ready / already here / problems, the
// import itself (only ready rows, checked again), the batch, and Undo within 24 hours.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'IMP');
const TZ = 'Asia/Muscat';

const taskService = createTaskService({ tasks: createPrismaTaskRepository(prisma), projects: createPrismaProjectLookup(prisma), timeZone: TZ });
const assignees = createAssigneeService({ repo: createPrismaAssigneeRepository(prisma), taskLookup: createPrismaTaskLookup(prisma) });
const projectService = createProjectService({
  projects: createPrismaProjectRepository(prisma),
  people: createPrismaPeopleLookup(prisma),
  companies: createProjectCompanies(prisma, { site: async () => ({ timeZone: TZ, weekStart: 0 }) }),
});
const authz = createProjectAuthz({ managers: createPrismaProjectManagerLookup(prisma) });
const access = createProjectAccess({ projects: createPrismaProjectRepository(prisma), managers: createPrismaProjectManagerLookup(prisma) });
const userService = createUserService({ users: createPrismaUserRepository(prisma) });

let clock = new Date('2026-12-03T08:00:00.000Z');
const welcomes: string[][] = [];
const binned: Array<{ taskIds: string[]; batchId: string | null }> = [];
const audits: Array<{ action: string; newValue?: unknown }> = [];
const changed: Array<{ projectId: string; event: string; ids: string[] }> = [];
let emailReady = true;

const svc = createImportService({
  prisma,
  timeZone: TZ,
  now: () => clock,
  canViewProject: (userId, roles, projectId) => access.canViewProject(userId, roles, projectId),
  canManageProject: (userId, roles, projectId) => authz.canManageProject(userId, roles, projectId),
  eligibleAssignees: (projectId, ids) => assignees.eligibleAssignees(projectId, ids),
  createTask: (input) => taskService.createTask(input),
  createUser: (input) => userService.createUser(input),
  deleteUser: (id) => userService.deleteUser(id),
  createProject: (input, actor, pick) => projectService.createProject(input, actor, pick),
  welcome: {
    isConfigured: () => emailReady,
    async sendMany(ids) {
      welcomes.push(ids);
      return ids.map((userId) => ({ userId, sent: true }));
    },
  },
  binDeleted: async (e) => {
    binned.push({ taskIds: e.taskIds, batchId: e.batchId });
  },
  audit: async (e) => {
    audits.push(e);
  },
  onTasksChanged: (projectId, event, ids) => {
    changed.push({ projectId, event, ids });
  },
});

let admin: ImportActor;
let manager: ImportActor;
let member: ImportActor;
let memberUser: { id: string; email: string; firstName: string; lastName: string };
let outsider: { id: string; email: string };
let proj: Awaited<ReturnType<typeof w.project>>;
let contoso: { id: string };
let fabrikam: { id: string };
const tag = Date.now().toString(36).slice(-4).toUpperCase();

async function cleanAll() {
  const batchIds = (await prisma.importBatch.findMany({ where: { fileName: { startsWith: 'imp-' } }, select: { id: true } })).map((b) => b.id);
  await prisma.importBatch.deleteMany({ where: { id: { in: batchIds } } });
  const companies = (await prisma.company.findMany({ where: { code: { startsWith: 'IMQ' } }, select: { id: true } })).map((c) => c.id);
  await prisma.guestContact.deleteMany({ where: { companyId: { in: companies } } });
  const projects = (await prisma.project.findMany({ where: { code: { startsWith: 'IMP' } }, select: { id: true } })).map((p) => p.id);
  // Rows that point at a project without a foreign key (left behind if a project is removed).
  const convs = (await prisma.conversation.findMany({ where: { projectId: { in: projects } }, select: { id: true } })).map((c) => c.id);
  await prisma.chatMessage.deleteMany({ where: { conversationId: { in: convs } } });
  await prisma.conversation.deleteMany({ where: { id: { in: convs } } });
  await prisma.actionItem.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.decision.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.meetingSeries.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.meetingTemplate.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.taskTag.deleteMany({ where: { task: { projectId: { in: projects } } } });
  await prisma.checklistItem.deleteMany({ where: { task: { projectId: { in: projects } } } });
  await prisma.checklistList.deleteMany({ where: { task: { projectId: { in: projects } } } });
  await prisma.projectCompany.deleteMany({ where: { projectId: { in: projects } } });
  await prisma.projectDepartment.deleteMany({ where: { projectId: { in: projects } } });
  await w.clean();
  const users = (await prisma.user.findMany({ where: { OR: [{ email: { contains: '@imp' } }, { email: { contains: 'imp.test~deleted' } }] }, select: { id: true } })).map((u) => u.id);
  await prisma.companyMember.deleteMany({ where: { userId: { in: users } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: companies } } });
  await prisma.user.updateMany({ where: { department: { name: { startsWith: 'IMP Dept' } } }, data: { departmentId: null } });
  await prisma.projectDepartment.deleteMany({ where: { department: { name: { startsWith: 'IMP Dept' } } } });
  await prisma.department.deleteMany({ where: { name: { startsWith: 'IMP Dept' } } });
  await prisma.company.deleteMany({ where: { id: { in: companies } } });
}

beforeAll(async () => {
  await cleanAll();
});
afterAll(async () => {
  await cleanAll();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanAll();
  clock = new Date('2026-12-03T08:00:00.000Z');
  welcomes.length = 0;
  binned.length = 0;
  audits.length = 0;
  changed.length = 0;
  emailReady = true;
  contoso = await prisma.company.create({ data: { name: `IMP Contoso ${tag}`, code: `IMQC${tag}`.slice(0, 10) } });
  fabrikam = await prisma.company.create({ data: { name: `IMP Fabrikam ${tag}`, code: `IMQF${tag}`.slice(0, 10) } });
  const a = await w.user(true);
  const m = await w.user();
  const t = await w.user();
  const o = await w.user();
  await prisma.user.update({ where: { id: t.id }, data: { firstName: 'Mariam', lastName: `Teammate${tag}` } });
  admin = { id: a.id, roles: ['ADMIN'] };
  manager = { id: m.id, roles: ['EMPLOYEE'] };
  member = { id: t.id, roles: ['EMPLOYEE'] };
  memberUser = { id: t.id, email: t.email, firstName: 'Mariam', lastName: `Teammate${tag}` };
  outsider = { id: o.id, email: o.email };
  proj = await w.project(m.id, [m.id, t.id]);
  await prisma.projectMember.update({ where: { projectId_userId: { projectId: proj.p.id, userId: m.id } }, data: { role: 'MANAGER' } });
  // The project is Contoso's; its manager and teammate are Contoso people (running a project, and being given
  // its tasks, needs a shared company).
  await prisma.projectCompany.create({ data: { projectId: proj.p.id, companyId: contoso.id } });
  await prisma.project.update({ where: { id: proj.p.id }, data: { mainCompanyId: contoso.id } });
  await prisma.companyMember.createMany({ data: [m.id, t.id].map((userId) => ({ companyId: contoso.id, userId })) });
});

const rowsOf = (lines: string[][]) => lines.map((cells, i) => ({ rowNumber: i + 2, cells }));
const tasksInput = (lines: string[][], headers = ['Title', 'Assignees', 'Due date', 'Priority', 'Status', 'Tags', 'Checklist']): ImportInput => ({
  kind: 'tasks',
  projectId: proj.p.id,
  fileName: 'imp-tasks.xlsx',
  headers,
  matches: ['title', 'assignees', 'dueDate', 'priority', 'status', 'tags', 'checklist'].slice(0, headers.length),
  rows: rowsOf(lines),
});

describe('tasks import', () => {
  it('previews ready, already-here and problem rows, in words', async () => {
    await w.task(proj.p.id, proj.p.code, proj.todo.id, manager.id, { title: 'Pour the slab' });
    const out = await svc.preview(manager, tasksInput([
      ['Order steel', memberUser.email, '31/12/2026', 'High', 'In progress', 'Steel, Fabrikam', 'Get quotes\nPick supplier'],
      ['  pour THE slab ', '', '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
      ['Paint fence', 'Nobody Known', '31/02/2026', 'soon', 'Nowhere', '', ''],
      ['Order steel', '', '', '', '', '', ''],
      ['Fix gate', outsider.email, '', '', '', '', ''],
      ['Mariam’s job', `mariam teammate${tag.toLowerCase()}`, '', '', 'done', '', ''],
    ]));
    expect(out.counts).toEqual({ ready: 2, skipped: 2, problems: 3 });
    const by = new Map(out.rows.map((r) => [r.rowNumber, r]));
    expect(by.get(2)).toMatchObject({ status: 'ready', label: 'Order steel' });
    expect(by.get(3)).toMatchObject({ status: 'skipped', reason: 'Already here — skipped' });
    expect(by.get(4)).toMatchObject({ status: 'problem', problems: ['No title.'] });
    expect(by.get(5)!.problems).toEqual([
      // Security review (Dec 2026): a project manager isn't told whether a name or email is on the site.
      'Nobody Known isn’t on this project’s team.',
      '“31/02/2026” isn’t a real date.',
      '“soon” isn’t a priority. Use Low, Normal, High or Urgent.',
      '“Nowhere” isn’t one of this project’s columns (To do, In progress, Done).',
    ]);
    expect(by.get(6)).toMatchObject({ status: 'skipped', reason: 'Same as row 2 in this file — skipped' });
    expect(by.get(7)!.problems).toEqual([`${outsider.email} isn’t on this project’s team.`]);
    expect(by.get(8)).toMatchObject({ status: 'ready' });
    // Nothing was written by a preview.
    expect(await prisma.task.count({ where: { projectId: proj.p.id } })).toBe(1);
  });

  it('tells a project manager only “isn’t on this project’s team”, whether the person is unknown, inactive or elsewhere; an administrator gets the detail', async () => {
    await prisma.user.update({ where: { id: outsider.id }, data: { status: 'INACTIVE' } });
    const lines = [
      ['Paint fence', 'nobody@nowhere.test', '', '', '', '', ''],
      ['Fix gate', outsider.email, '', '', '', '', ''],
    ];
    const asManager = await svc.preview(manager, tasksInput(lines));
    expect(asManager.rows.map((r) => r.problems)).toEqual([
      ['nobody@nowhere.test isn’t on this project’s team.'],
      [`${outsider.email} isn’t on this project’s team.`],
    ]);
    const asAdmin = await svc.preview(admin, tasksInput(lines));
    expect(asAdmin.rows.map((r) => r.problems)).toEqual([['Unknown assignee: nobody@nowhere.test'], [`${outsider.email} isn’t an active user.`]]);
  });

  it('imports only the ready rows with every field, records the batch and the audit line', async () => {
    const res = await svc.run(manager, tasksInput([
      ['Order steel', `${memberUser.firstName} ${memberUser.lastName}`, '2026-12-31', 'High', 'in progress', 'Steel; Fabrikam', 'Get quotes; Pick supplier'],
      ['Bad date', '', 'soon', '', '', '', ''],
      ['Finish survey', '', '', '', 'Done', '', ''],
    ]));
    expect(res.batch).toMatchObject({ kind: 'tasks', added: 2, skipped: 0, problems: 1, canUndo: true, target: { type: 'project', id: proj.p.id } });
    const made = await prisma.task.findMany({ where: { projectId: proj.p.id }, include: { assignees: true, tags: { include: { tag: true } }, checklist: true, column: true }, orderBy: { key: 'asc' } });
    expect(made).toHaveLength(2);
    const steel = made.find((t) => t.title === 'Order steel')!;
    expect(steel.priority).toBe('HIGH');
    expect(steel.dueDate!.toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(steel.column.name).toBe('In progress');
    expect(steel.assignees.map((a) => a.userId)).toEqual([memberUser.id]);
    expect(steel.tags.map((t) => t.tag.name).sort()).toEqual(['Fabrikam', 'Steel']);
    expect(steel.checklist.map((c) => c.text)).toEqual(['Get quotes', 'Pick supplier']);
    expect(steel.createdById).toBe(manager.id);
    const done = made.find((t) => t.title === 'Finish survey')!;
    expect(done.completedAt).not.toBeNull();
    expect(await prisma.importBatchItem.count({ where: { batchId: res.batch.id } })).toBe(2);
    expect(audits.find((a) => a.action === 'import.tasks')!.newValue).toMatchObject({ fileName: 'imp-tasks.xlsx', added: 2, skipped: 0, problems: 1, projectId: proj.p.id });
    // Importing the same file again adds nothing: every row is already here.
    const again = await svc.run(manager, tasksInput([['Order steel', '', '', '', '', '', '']]));
    expect(again.batch).toMatchObject({ added: 0, skipped: 1 });
  });

  it('an employee imports only into a project they belong to, and undoes only their own import', async () => {
    const stranger: ImportActor = { id: outsider.id, roles: ['EMPLOYEE'] };
    await expect(svc.preview(stranger, tasksInput([['A', '', '', '', '', '', '']]))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.run(stranger, tasksInput([['A', '', '', '', '', '', '']]))).rejects.toBeInstanceOf(ForbiddenError);
    const mine = await svc.run(member, tasksInput([['Mine', '', '', '', '', '', '']]));
    const theirs = await svc.run(manager, tasksInput([['Theirs', '', '', '', '', '', '']]));
    await expect(svc.undo(member, theirs.batch.id)).rejects.toThrow('not found');
    expect(await svc.undo(member, mine.batch.id)).toMatchObject({ removed: 1 });
    expect(await prisma.task.count({ where: { projectId: proj.p.id, deletedAt: null } })).toBe(1);
    // Super Urgent stays with the people who run the project: said in the preview.
    const urgent = tasksInput([['Hot', '', '', 'Super Urgent', '', '', '']]);
    expect((await svc.preview(member, urgent)).rows[0]).toMatchObject({ status: 'problem', problems: [SUPER_URGENT_WORDS.set] });
    expect((await svc.preview(manager, urgent)).counts.ready).toBe(1);
    // Taken off the project: no more importing, nor undoing.
    const later = await svc.run(member, tasksInput([['Later', '', '', '', '', '', '']]));
    await prisma.projectMember.deleteMany({ where: { projectId: proj.p.id, userId: member.id } });
    await expect(svc.undo(member, later.batch.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('start date, estimated hours and categories; the column each row goes to; sample rows are never imported', async () => {
    const civil = await prisma.projectCategory.create({ data: { projectId: proj.p.id, name: 'Civil', nameKey: 'civil', color: 'blue' } });
    const headers = ['Title', 'Start date', 'Due date', 'Estimated hours', 'Categories', 'Status'];
    const input: ImportInput = { ...tasksInput([
      ['Dig', '05/12/2026', '10/12/2026', '7.5', 'civil', 'In progress'],
      ['Late start', '11/12/2026', '10/12/2026', 'some', 'Marine', ''],
      [SAMPLE_TITLES[0], '', '', '', '', ''],
      ['Sample: concrete cube test', '', '', '', '', 'Done'],
    ], headers), matches: ['title', 'startDate', 'dueDate', 'estimatedHours', 'categories', 'status'] };
    const p = await svc.preview(member, input);
    expect(p.counts).toEqual({ ready: 2, skipped: 1, problems: 1 });
    expect(p.columns!.map((c) => c.name)).toEqual(['To do', 'In progress', 'Done']);
    expect(p.rows[0]).toMatchObject({ columnId: p.columns![1]!.id, warnings: [STARTS_LATER] });
    expect(p.rows[1]!.problems).toEqual(['The start date must be on or before the due date.', '“some” isn’t a number of hours. Use a number such as 4 or 7.5.', '“Marine” isn’t one of this project’s categories (Civil).']);
    expect(p.rows[2]).toMatchObject({ status: 'skipped', reason: SAMPLE_ROW });
    const res = await svc.run(member, input);
    expect(res.rows[0]).toMatchObject({ status: 'added', columnId: p.columns![1]!.id });
    const dig = await prisma.task.findFirstOrThrow({ where: { projectId: proj.p.id, title: 'Dig' }, include: { categories: true } });
    expect(dig.startDate!.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    expect(dig.estimatedHours).toBe(7.5);
    expect(dig.categories.map((c) => c.categoryId)).toEqual([civil.id]);
    await prisma.project.update({ where: { id: proj.p.id }, data: { requireCategory: true } });
    expect((await svc.preview(member, tasksInput([['No category', '', '', '', '', '', '']]))).rows[0]!.problems).toEqual(['This project asks for a category on every task.']);
  });

  it('the project template and the exported list come back through the import', async () => {
    await prisma.projectTaskField.create({ data: { projectId: proj.p.id, name: 'Cost', nameKey: 'cost', type: 'MONEY', currency: 'OMR' } });
    const source = createPrismaProjectTasksSource(prisma, TZ, () => clock);
    const project = (await source.project(proj.p.id))!;
    const lists = await source.templateLists(proj.p.id);
    expect(lists.team).toContain(`${memberUser.firstName} ${memberUser.lastName}`);
    const template = readImportFile(projectTemplateFile({ ...project, ...lists }, { now: clock, timeZone: TZ }).body, 't.xlsx');
    const send = (f: ReturnType<typeof readImportFile>, projectId = proj.p.id): ImportInput => ({ kind: 'tasks', projectId, fileName: 'imp-x.xlsx', headers: f.headers, matches: suggestMatches('tasks', f.headers), rows: f.rows });
    expect((await svc.preview(member, send(template))).counts).toEqual({ ready: 0, skipped: 2, problems: 0 });

    await svc.run(manager, { ...tasksInput([['=1+1', 'High', '31/12/2026', '1250.5', 'One\nTwo', 'Done']], ['Title', 'Priority', 'Due date', 'Cost', 'Checklist', 'Status']), matches: ['title', 'priority', 'dueDate', null, 'checklist', 'status'] });
    await svc.run(manager, tasksInput([['Second', '', '', '', '', '', '']]));
    const gone = await w.task(proj.p.id, proj.p.code, proj.todo.id, manager.id, { title: 'Archived one' });
    await prisma.task.update({ where: { id: gone.id }, data: { archivedAt: clock } });
    const { rows, total } = await source.tasks(proj.p.id, 100);
    expect([rows.map((r) => r.title), total]).toEqual([['Second', '=1+1'], 2]);
    expect((await source.tasks(proj.p.id, 100, [gone.id])).rows).toEqual([]);
    const other = await w.project(manager.id, [manager.id]);
    await prisma.projectCompany.create({ data: { projectId: other.p.id, companyId: contoso.id } });
    await prisma.project.update({ where: { id: other.p.id }, data: { mainCompanyId: contoso.id } });
    for (const lang of ['en', 'ar'] as const) {
      const read = readImportFile(taskListFile(project, rows, { lang, now: clock, timeZone: TZ, selected: false, total }).body, 'list.xlsx');
      expect((await svc.preview(member, send(read))).counts).toEqual({ ready: 0, skipped: 2, problems: 0 });
      const there = await svc.preview(manager, { ...send(read, other.p.id) });
      expect([lang, there.rows.map((r) => r.problems ?? r.status)]).toEqual([lang, ['ready', 'ready']]);
    }
    await prisma.projectTaskField.create({ data: { projectId: other.p.id, name: 'Cost', nameKey: 'cost', type: 'MONEY', currency: 'OMR' } });
    const read = readImportFile(taskListFile(project, rows, { lang: 'ar', now: clock, timeZone: TZ, selected: false, total }).body, 'list.xlsx');
    await svc.run(manager, send(read, other.p.id));
    const copy = await prisma.task.findFirstOrThrow({ where: { projectId: other.p.id, title: '=1+1' }, include: { checklist: true, fieldValues: true } });
    expect([copy.priority, copy.dueDate!.toISOString().slice(0, 10), copy.checklist.map((c) => c.text), copy.fieldValues[0]!.value, copy.progress]).toEqual(['HIGH', '2026-12-31', ['One', 'Two'], '1250.500', 100]);
  });

  it('the exported list keeps a Date field, a long description, a category with a comma and a shared name', async () => {
    const twin = await w.user();
    await prisma.user.update({ where: { id: twin.id }, data: { firstName: memberUser.firstName, lastName: memberUser.lastName } });
    const other = await w.project(manager.id, [manager.id, member.id]);
    await prisma.projectCompany.create({ data: { projectId: other.p.id, companyId: contoso.id } });
    await prisma.project.update({ where: { id: other.p.id }, data: { mainCompanyId: contoso.id } });
    for (const projectId of [proj.p.id, other.p.id]) {
      await prisma.projectTaskField.create({ data: { projectId, name: 'Handover', nameKey: 'handover', type: 'DATE' } });
      await prisma.projectCategory.create({ data: { projectId, name: 'Concrete, steel', nameKey: categoryNameKey('Concrete, steel'), color: 'blue' } });
    }
    const long = 'Long words. '.repeat(900).trim();
    await svc.run(manager, { ...tasksInput([['Slab', long, '46387', 'Concrete, steel', memberUser.email]], ['Title', 'Description', 'Handover', 'Categories', 'Assignees']), matches: ['title', 'description', null, 'categories', 'assignees'] });
    const source = createPrismaProjectTasksSource(prisma, TZ, () => clock);
    const { rows, total } = await source.tasks(proj.p.id, 10);
    const read = readImportFile(taskListFile((await source.project(proj.p.id))!, rows, { now: clock, timeZone: TZ, selected: false, total }).body, 'list.xlsx');
    const input: ImportInput = { kind: 'tasks', projectId: other.p.id, fileName: 'imp-list.xlsx', headers: read.headers, matches: suggestMatches('tasks', read.headers), rows: read.rows };
    expect((await svc.preview(manager, input)).rows.map((r) => r.problems ?? r.status)).toEqual(['ready']);
    await svc.run(manager, input);
    const copy = await prisma.task.findFirstOrThrow({ where: { projectId: other.p.id, title: 'Slab' }, include: { fieldValues: true, categories: true, assignees: true } });
    expect([copy.description, copy.fieldValues.map((v) => v.value), copy.categories.length, copy.assignees.map((x) => x.userId)]).toEqual([long, ['2026-12-31'], 1, [member.id]]);
  });

  it('nobody imports into an archived project; an administrator imports anywhere', async () => {
    expect((await svc.preview(admin, tasksInput([['A', '', '', '', '', '', '']]))).counts.ready).toBe(1);
    await prisma.project.update({ where: { id: proj.p.id }, data: { status: 'ARCHIVED' } });
    await expect(svc.preview(admin, tasksInput([['A', '', '', '', '', '', '']]))).rejects.toThrow('This project is archived');
  });

  it('custom task fields: columns named like a field fill it; a value that doesn’t fit is the row’s problem', async () => {
    const site = await prisma.projectTaskField.create({ data: { projectId: proj.p.id, name: 'Site', nameKey: 'site', type: 'TEXT' } });
    const cost = await prisma.projectTaskField.create({ data: { projectId: proj.p.id, name: 'Cost', nameKey: 'cost', type: 'MONEY', currency: 'OMR', position: 1 } });
    const input = { ...tasksInput([['Fence', 'Rig 3', '1,250'], ['Gate', 'Yard', 'lots']], ['Title', 'Site', 'Cost (OMR)']), matches: ['title', null, null] };
    const preview = await svc.preview(manager, input);
    expect(preview.counts).toEqual({ ready: 1, skipped: 0, problems: 1 });
    expect(preview.rows[1]!.problems).toEqual([expect.stringContaining('Cost must be an amount')]);
    await svc.run(manager, input);
    const made = await prisma.task.findFirstOrThrow({ where: { projectId: proj.p.id, title: 'Fence' }, include: { fieldValues: true } });
    expect(Object.fromEntries(made.fieldValues.map((v) => [v.fieldId, v.value]))).toEqual({ [site.id]: 'Rig 3', [cost.id]: '1250.000' });
  });

  it('refuses matches without Title, in words', async () => {
    await expect(svc.preview(manager, { ...tasksInput([['x']], ['Notes']), matches: ['description'] })).rejects.toThrow('Match a column to Title.');
  });

  it('Undo within 24 hours: the tasks go to the Recycle Bin together; once; not after 24 hours; only the importer', async () => {
    const res = await svc.run(manager, tasksInput([['One', '', '', '', '', '', ''], ['Two', '', '', '', '', '', '']]));
    await expect(svc.undo(member, res.batch.id)).rejects.toThrow('not found');
    clock = new Date(clock.getTime() + 23 * 3600_000);
    const undone = await svc.undo(manager, res.batch.id);
    expect(undone).toMatchObject({ removed: 2, kept: [] });
    const tasks = await prisma.task.findMany({ where: { projectId: proj.p.id } });
    expect(tasks.every((t) => t.deletedAt && t.deletedById === manager.id && t.binExpiresAt && t.deleteBatchId)).toBe(true);
    expect(new Set(tasks.map((t) => t.deleteBatchId)).size).toBe(1);
    expect(binned[0]!.taskIds.sort()).toEqual(tasks.map((t) => t.id).sort());
    await expect(svc.undo(manager, res.batch.id)).rejects.toBeInstanceOf(ConflictError);
    const list = await svc.list(manager);
    expect(list[0]).toMatchObject({ id: res.batch.id, canUndo: false, undone: { removed: 2, kept: [] } });
    const later = await svc.run(manager, tasksInput([['Three', '', '', '', '', '', '']]));
    clock = new Date(clock.getTime() + 24 * 3600_000 + 1000);
    await expect(svc.undo(manager, later.batch.id)).rejects.toThrow('24 hours');
    expect(audits.some((a) => a.action === 'import.undo')).toBe(true);
  });

  it('Undo leaves a task that was moved to another project since, and says so; the board refresh names only the binned ones', async () => {
    const res = await svc.run(manager, tasksInput([['Stays', '', '', '', '', '', ''], ['Moves', '', '', '', '', '', '']]));
    const other = await w.project(manager.id, [manager.id]);
    const moved = await prisma.task.findFirstOrThrow({ where: { projectId: proj.p.id, title: 'Moves' } });
    const stays = await prisma.task.findFirstOrThrow({ where: { projectId: proj.p.id, title: 'Stays' } });
    await prisma.task.update({ where: { id: moved.id }, data: { projectId: other.p.id, columnId: other.todo.id } });
    changed.length = 0;
    const out = await svc.undo(manager, res.batch.id);
    expect(out).toMatchObject({ removed: 1, kept: [{ label: 'Moves', reason: 'Moved to another project.' }] });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: moved.id } })).deletedAt).toBeNull();
    expect((await prisma.task.findUniqueOrThrow({ where: { id: stays.id } })).deletedAt).not.toBeNull();
    expect(binned.at(-1)!.taskIds).toEqual([stays.id]);
    expect(changed).toEqual([{ projectId: proj.p.id, event: 'task:deleted', ids: [stays.id] }]);
  });
});

describe('users import (administrators)', () => {
  const usersInput = (lines: string[][], sendWelcome = true): ImportInput => ({
    kind: 'users',
    fileName: 'imp-users.csv',
    headers: ['Full name', 'Email', 'Job title', 'Company', 'Role'],
    matches: ['name', 'email', 'jobTitle', 'company', 'role'],
    rows: rowsOf(lines),
    sendWelcome,
  });

  it('previews: same email already here, bad rows in words', async () => {
    const out = await svc.preview(admin, usersInput([
      ['Amal Haddad', `amal.${tag}@imp.test`, 'Site Engineer', `IMP Contoso ${tag}`, 'Employee'],
      ['Mariam T', memberUser.email.toUpperCase(), '', '', ''],
      ['Solo', 'not-an-email', '', 'Northwind', 'Client'],
      ['Amal Again', `AMAL.${tag}@imp.test`, '', '', ''],
    ]));
    expect(out.counts).toEqual({ ready: 1, skipped: 2, problems: 1 });
    expect(out.rows[1]).toMatchObject({ status: 'skipped', reason: 'Already here — skipped' });
    expect(out.rows[2]!.problems).toEqual([
      'Enter a last name (the full name has one word).',
      'Enter a valid email address, like name@company.com.',
      'Unknown company: Northwind',
      'Client accounts are made on the Clients page.',
    ]);
    expect(out.welcome).toEqual({ available: true });
    await expect(svc.preview(manager, usersInput([]))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('imports accounts with a job title, company and role; welcome emails when ticked; none when not', async () => {
    const res = await svc.run(admin, usersInput([
      ['Amal Haddad', `amal.${tag}@imp.test`, 'Site Engineer', `IMQC${tag}`.slice(0, 10), 'Employee'],
      ['Omar Saleh', `omar.${tag}@imp.test`, '', `IMP Fabrikam ${tag}`, 'Administrator'],
    ]));
    expect(res.batch).toMatchObject({ added: 2 });
    const amal = await prisma.user.findFirstOrThrow({ where: { email: `amal.${tag}@imp.test` }, include: { roles: { include: { role: true } }, companies: true } });
    expect(amal).toMatchObject({ firstName: 'Amal', lastName: 'Haddad', jobTitle: 'Site Engineer', primaryCompanyId: contoso.id });
    expect(amal.username).toMatch(/^amal\./);
    expect(amal.roles.map((r) => r.role.name)).toEqual(['EMPLOYEE']);
    const omar = await prisma.user.findFirstOrThrow({ where: { email: `omar.${tag}@imp.test` }, include: { roles: { include: { role: true } } } });
    expect(omar.roles.map((r) => r.role.name)).toEqual(['ADMIN']);
    await svc.flushWelcomes();
    expect(welcomes.flat().sort()).toEqual([amal.id, omar.id].sort());
    expect(res.welcome).toEqual({ sending: 2 });
    welcomes.length = 0;
    const quiet = await svc.run(admin, usersInput([['Bilal Noor', `bilal.${tag}@imp.test`, '', `IMP Contoso ${tag}`, '']], false));
    await svc.flushWelcomes();
    expect(quiet.batch.added).toBe(1);
    expect(welcomes).toEqual([]);
  });

  it('Designation (owner, 21 Dec 2026): a row without one still imports, with a plain warning in the preview', async () => {
    const lines = [['Hana Noor', `hana.${tag}@imp.test`, '', `IMP Contoso ${tag}`, ''], ['Saif Noor', `saif.${tag}@imp.test`, 'Engineer', `IMP Contoso ${tag}`, '']];
    const out = await svc.preview(admin, usersInput(lines, false));
    expect(out.counts).toMatchObject({ ready: 2, problems: 0 });
    expect(out.rows[0]).toMatchObject({ status: 'ready', warnings: ['No designation: the profile will show it as missing.'] });
    expect(out.rows[1]).not.toHaveProperty('warnings');
    expect((await svc.run(admin, usersInput(lines, false))).batch).toMatchObject({ added: 2 });
    expect((await prisma.user.findFirstOrThrow({ where: { email: `hana.${tag}@imp.test` } })).jobTitle).toBeNull();
  });

  it('Manager role (10 Dec 2026): the role column takes Manager (the company-wide role)', async () => {
    const res = await svc.run(admin, usersInput([['Rania Saeed', `rania.${tag}@imp.test`, 'Operations Manager', `IMP Contoso ${tag}`, 'Manager']], false));
    expect(res.batch).toMatchObject({ added: 1 });
    const rania = await prisma.user.findFirstOrThrow({ where: { email: `rania.${tag}@imp.test` }, include: { roles: { include: { role: true } } } });
    expect(rania.roles.map((r) => r.role.name)).toEqual(['MANAGER']);
  });

  it('refuses “Send welcome emails now” when email isn’t set up (nothing is made)', async () => {
    emailReady = false;
    expect((await svc.preview(admin, usersInput([]))).welcome).toEqual({ available: false });
    await expect(svc.run(admin, usersInput([['Amal Haddad', `amal.${tag}@imp.test`, '', `IMP Contoso ${tag}`, '']]))).rejects.toThrow(/email/i);
    expect(await prisma.user.count({ where: { email: `amal.${tag}@imp.test` } })).toBe(0);
  });

  it('Undo removes the people nobody has used yet and says why the others stay', async () => {
    const res = await svc.run(admin, usersInput([
      ['Amal Haddad', `amal.${tag}@imp.test`, '', `IMP Contoso ${tag}`, ''],
      ['Omar Saleh', `omar.${tag}@imp.test`, '', `IMP Contoso ${tag}`, ''],
      ['Sara Ali', `sara.${tag}@imp.test`, '', `IMP Contoso ${tag}`, ''],
    ], false));
    const omar = await prisma.user.findFirstOrThrow({ where: { email: `omar.${tag}@imp.test` } });
    const sara = await prisma.user.findFirstOrThrow({ where: { email: `sara.${tag}@imp.test` } });
    await prisma.user.update({ where: { id: omar.id }, data: { lastLoginAt: new Date() } });
    await prisma.projectMember.create({ data: { projectId: proj.p.id, userId: sara.id } });
    const out = await svc.undo(admin, res.batch.id);
    expect(out.removed).toBe(1);
    expect(out.kept).toEqual(
      expect.arrayContaining([
        { label: `Omar Saleh (omar.${tag}@imp.test)`, reason: 'Has signed in.' },
        { label: `Sara Ali (sara.${tag}@imp.test)`, reason: 'Is on a project team.' },
      ]),
    );
    expect(await prisma.user.count({ where: { email: `amal.${tag}@imp.test`, deletedAt: null } })).toBe(0);
    expect(await prisma.user.count({ where: { id: omar.id, deletedAt: null } })).toBe(1);
    // The same email can be imported again after an undo.
    expect((await svc.run(admin, usersInput([['Amal Haddad', `amal.${tag}@imp.test`, '', `IMP Contoso ${tag}`, '']], false))).batch.added).toBe(1);
  });
});

describe('users import — Department column and “Fill in missing details” (Department Management)', () => {
  const input = (lines: string[][], fillMissing = false): ImportInput => ({
    kind: 'users',
    fileName: 'imp-dept.csv',
    headers: ['Full name', 'Email', 'Company', 'Department', 'Job title'],
    matches: ['name', 'email', 'company', 'department', 'jobTitle'],
    rows: rowsOf(lines),
    sendWelcome: false,
    ...(fillMissing ? { fillMissing } : {}),
  });

  it('new people get a department by name or code; unknown or another company’s is the row’s problem', async () => {
    const eng = await prisma.department.create({ data: { name: `IMP Dept Eng ${tag}`, code: `IE${tag}`.slice(0, 12) } });
    const theirs = await prisma.department.create({ data: { name: `IMP Dept Depot ${tag}`, scopeKey: fabrikam.id, companyId: fabrikam.id } });
    const out = await svc.run(admin, input([
      ['Amal Haddad', `amal.${tag}@imp.test`, `IMP Contoso ${tag}`, `ie${tag}`.slice(0, 12), ''],
      ['Omar Saleh', `omar.${tag}@imp.test`, `IMP Contoso ${tag}`, theirs.name, ''],
      ['Sara Ali', `sara.${tag}@imp.test`, `IMP Contoso ${tag}`, 'Nowhere', ''],
    ]));
    expect(out.counts).toMatchObject({ added: 1, problems: 2 });
    expect(out.rows[1]!.problems).toEqual([`The department “${theirs.name}” belongs to another company.`]);
    expect(out.rows[2]!.problems).toEqual(['No department named “Nowhere”.']);
    expect((await prisma.user.findFirstOrThrow({ where: { email: `amal.${tag}@imp.test` } })).departmentId).toBe(eng.id);
  });

  it('fill-in mode fills only an EMPTY Department of people already here; never overwrites; Undo never touches them', async () => {
    const eng = await prisma.department.create({ data: { name: `IMP Dept Eng ${tag}` } });
    const ops = await prisma.department.create({ data: { name: `IMP Dept Ops ${tag}` } });
    await prisma.user.update({ where: { id: outsider.id }, data: { departmentId: ops.id, jobTitle: 'Keeper' } });
    const before = await prisma.user.findUniqueOrThrow({ where: { id: memberUser.id } });
    const preview = await svc.preview(admin, input([
      ['Mariam T', memberUser.email, '', eng.name, 'Should not change'],
      ['Someone', outsider.email, '', eng.name, ''],
      ['Bilal Noor', `bilal.${tag}@imp.test`, `IMP Contoso ${tag}`, eng.name, ''],
    ], true));
    expect(preview.counts).toEqual({ ready: 2, skipped: 1, problems: 0, fill: 1 });
    expect(preview.rows[0]).toMatchObject({ status: 'ready', reason: 'Fills in: Department' });
    expect(preview.rows[1]).toMatchObject({ status: 'skipped', reason: 'Nothing to fill in — skipped' });
    const res = await svc.run(admin, input([
      ['Mariam T', memberUser.email, '', eng.name, 'Should not change'],
      ['Someone', outsider.email, '', eng.name, ''],
      ['Bilal Noor', `bilal.${tag}@imp.test`, `IMP Contoso ${tag}`, eng.name, ''],
    ], true));
    expect(res.counts).toEqual({ added: 1, skipped: 1, problems: 0, filled: 1 });
    expect(res.rows[0]).toMatchObject({ status: 'filled' });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: memberUser.id } });
    expect(after.departmentId).toBe(eng.id);
    expect({ ...after, departmentId: null, updatedAt: null }).toEqual({ ...before, departmentId: null, updatedAt: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: outsider.id } })).departmentId).toBe(ops.id);
    expect(audits.find((a) => a.action === 'user.update')).toMatchObject({ newValue: { department: eng.name, imported: true } });
    const undo = await svc.undo(admin, res.batch.id);
    expect(undo.removed).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: memberUser.id } })).deletedAt).toBeNull();
    await prisma.user.updateMany({ where: { id: { in: [memberUser.id, outsider.id] } }, data: { departmentId: null } });
  });

  it('Birthdays (20 Dec 2026): new people get a Birthday; fill-in fills only an EMPTY one; a bad cell is the row’s problem', async () => {
    const bday = (lines: string[][], fillMissing = false): ImportInput => ({
      kind: 'users',
      fileName: 'imp-bday.xlsx',
      headers: ['First name', 'Last name', 'Email', 'Company', 'Birthday'],
      matches: ['firstName', 'lastName', 'email', 'company', 'birthday'],
      rows: rowsOf(lines),
      sendWelcome: false,
      ...(fillMissing ? { fillMissing } : {}),
    });
    const out = await svc.run(admin, bday([
      ['Layla', 'Acme', `layla.${tag}@imp.test`, `IMP Contoso ${tag}`, '15/03/1990'],
      ['Zaid', 'Acme', `zaid.${tag}@imp.test`, `IMP Contoso ${tag}`, '31 April'],
    ]));
    expect(out.counts).toMatchObject({ added: 1, problems: 1 });
    expect(out.rows[1]!.problems).toEqual(['April has only 30 days.']);
    expect(await prisma.user.findFirstOrThrow({ where: { email: `layla.${tag}@imp.test` } })).toMatchObject({ birthMonth: 3, birthDay: 15, birthYear: 1990, birthdayShared: true });
    await prisma.user.update({ where: { id: outsider.id }, data: { birthMonth: 7, birthDay: 4 } });
    const res = await svc.run(admin, bday([
      ['', '', memberUser.email, '', '1 June'],
      ['', '', outsider.email, '', '1 June'],
    ], true));
    expect(res.counts).toMatchObject({ skipped: 1, filled: 1 });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: memberUser.id } })).toMatchObject({ birthMonth: 6, birthDay: 1, birthYear: null });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: outsider.id } })).toMatchObject({ birthMonth: 7, birthDay: 4 });
    await prisma.user.updateMany({ where: { id: { in: [memberUser.id, outsider.id] } }, data: { birthMonth: null, birthDay: null, birthYear: null } });
  });

  it('projects import links its departments (semicolons; checked against its company)', async () => {
    const eng = await prisma.department.create({ data: { name: `IMP Dept Eng ${tag}` } });
    const ops = await prisma.department.create({ data: { name: `IMP Dept Ops ${tag}`, scopeKey: contoso.id, companyId: contoso.id } });
    const res = await svc.run(admin, {
      kind: 'projects',
      fileName: 'imp-dept-projects.csv',
      headers: ['Name', 'Code', 'Company', 'Departments'],
      matches: ['name', 'code', 'company', 'departments'],
      rows: rowsOf([['Northwind Depot', `IMPD${tag}`.slice(0, 10), `IMP Contoso ${tag}`, `${eng.name}; ${ops.name}`]]),
    });
    expect(res.counts.added).toBe(1);
    const p = await prisma.project.findFirstOrThrow({ where: { code: `IMPD${tag}`.slice(0, 10) }, include: { departments: true } });
    expect(p.departments.map((d) => d.departmentId).sort()).toEqual([eng.id, ops.id].sort());
  });
});

describe('guest contacts import (administrators)', () => {
  const guestsInput = (lines: string[][], companyId = contoso.id): ImportInput => ({
    kind: 'guests',
    companyId,
    fileName: 'imp-guests.xlsx',
    headers: ['Name', 'Company', 'Designation', 'Email', 'Phone'],
    matches: ['name', 'company', 'designation', 'email', 'phone'],
    rows: rowsOf(lines),
  });

  it('skips a guest with the same email or phone in that company (not another company’s); bad rows in words', async () => {
    await prisma.guestContact.create({ data: { companyId: contoso.id, name: 'Omar Saleh', nameKey: 'omarsaleh', email: 'omar@fabrikam.com', phone: '+968 9123 4567' } });
    await prisma.guestContact.create({ data: { companyId: fabrikam.id, name: 'Lina', nameKey: 'lina', email: 'lina@northwind.com' } });
    const out = await svc.preview(admin, guestsInput([
      ['O. Saleh', 'Fabrikam', '', 'OMAR@fabrikam.com', ''],
      ['Someone', '', '', '', '96891234567'],
      ['Lina', 'Northwind', 'Buyer', 'lina@northwind.com', ''],
      ['', '', '', 'x@y.com', ''],
      ['Lina Two', '', '', 'Lina@Northwind.com', ''],
    ]));
    expect(out.counts).toEqual({ ready: 1, skipped: 3, problems: 1 });
    expect(out.rows[3]!.problems).toEqual(['Enter the guest’s name.']);
    expect(out.rows[4]).toMatchObject({ status: 'skipped', reason: 'Same as row 4 in this file — skipped' });
    await expect(svc.preview(manager, guestsInput([]))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('imports into the company’s list; Undo removes those on no task and keeps the others', async () => {
    const res = await svc.run(admin, guestsInput([
      ['Lina Haddad', 'Northwind', 'Buyer', 'lina@northwind.com', ''],
      ['Omar Saleh', 'Fabrikam', '', '', '+968 9123 4567'],
    ]));
    expect(res.batch).toMatchObject({ added: 2, target: { type: 'company', id: contoso.id } });
    const lina = await prisma.guestContact.findFirstOrThrow({ where: { companyId: contoso.id, email: 'lina@northwind.com' } });
    expect(lina).toMatchObject({ name: 'Lina Haddad', company: 'Northwind', designation: 'Buyer', createdById: admin.id });
    const t = await w.task(proj.p.id, proj.p.code, proj.todo.id, manager.id, { title: 'With a guest' });
    await prisma.taskExternalContact.create({ data: { taskId: t.id, guestId: lina.id, name: lina.name } });
    const out = await svc.undo(admin, res.batch.id);
    expect(out).toMatchObject({ removed: 1, kept: [{ label: 'Lina Haddad', reason: 'Is on a task.' }] });
    await prisma.taskExternalContact.deleteMany({ where: { taskId: t.id } });
  });
});

describe('guest contacts import — Undo and merged contacts', () => {
  it('Undo keeps an imported guest that other contacts were merged into (nothing is lost), with the reason', async () => {
    const res = await svc.run(admin, {
      kind: 'guests',
      companyId: contoso.id,
      fileName: 'imp-guests.xlsx',
      headers: ['Name', 'Email'],
      matches: ['name', 'email'],
      rows: rowsOf([['Lina Haddad', 'lina@northwind.com'], ['Omar Saleh', 'omar@fabrikam.com']]),
    });
    const lina = await prisma.guestContact.findFirstOrThrow({ where: { companyId: contoso.id, email: 'lina@northwind.com' } });
    const older = await prisma.guestContact.create({ data: { companyId: contoso.id, name: 'L. Haddad', nameKey: 'lhaddad', phone: '+968 9000 0000', mergedIntoId: lina.id } });
    const out = await svc.undo(admin, res.batch.id);
    expect(out).toMatchObject({ removed: 1, kept: [{ label: 'Lina Haddad', reason: 'Has merged contacts.' }] });
    expect(await prisma.guestContact.count({ where: { id: { in: [lina.id, older.id] } } })).toBe(2);
    expect(await prisma.guestContact.count({ where: { companyId: contoso.id, email: 'omar@fabrikam.com' } })).toBe(0);
  });
});

describe('projects import (administrators)', () => {
  const projectsInput = (lines: string[][]): ImportInput => ({
    kind: 'projects',
    fileName: 'imp-projects.csv',
    headers: ['Name', 'Code', 'Company', 'Manager', 'Start date', 'Target date'],
    matches: ['name', 'code', 'company', 'manager', 'startDate', 'targetDate'],
    rows: rowsOf(lines),
  });

  it('previews: same code already here, a deleted project’s code, bad codes, dates and people', async () => {
    const gone = await w.project(manager.id);
    await prisma.project.update({ where: { id: gone.p.id }, data: { deletedAt: new Date() } });
    const out = await svc.preview(admin, projectsInput([
      ['Northwind Fit-out', `IMPN${tag}`.slice(0, 10), `IMP Contoso ${tag}`, memberUser.email, '2027-01-10', '2027-06-30'],
      ['Same code', proj.p.code.toLowerCase(), '', '', '', ''],
      ['Old code', gone.p.code, `IMP Contoso ${tag}`, '', '', ''],
      ['Bad', '1X', 'Nowhere', 'Nobody', '2027-06-30', '2027-01-10'],
      ['Elsewhere', `IMPE${tag}`.slice(0, 10), `IMP Fabrikam ${tag}`, memberUser.email, '', ''],
    ]));
    expect(out.counts).toEqual({ ready: 1, skipped: 1, problems: 3 });
    expect(out.rows[4]!.problems).toEqual([`${memberUser.email} isn’t in IMP Fabrikam ${tag}. Add them to the company first, or name someone else.`]);
    expect(out.rows[2]!.problems).toEqual([`The code ${gone.p.code} belonged to a deleted project. Codes are never used twice — choose another.`]);
    expect(out.rows[3]!.problems).toEqual([
      'Use 2–10 letters or digits, starting with a letter (for example MICO or HR2).',
      'Unknown company: Nowhere',
      'Unknown person: Nobody',
      'The start date is after the target date.',
    ]);
  });

  it('imports projects with their company, manager (owner and on the team) and dates; Undo removes unused ones for good', async () => {
    const res = await svc.run(admin, projectsInput([
      ['Northwind Fit-out', `IMPN${tag}`.slice(0, 10), `IMP Contoso ${tag}`, memberUser.email, '2027-01-10', '2027-06-30'],
      ['Fabrikam Depot', `IMPF${tag}`.slice(0, 10), `IMP Fabrikam ${tag}`, '', '', ''],
    ]));
    expect(res.batch.added).toBe(2);
    const nw = await prisma.project.findUniqueOrThrow({ where: { code: `IMPN${tag}`.slice(0, 10) }, include: { companies: true, members: true, columns: true } });
    expect(nw).toMatchObject({ name: 'Northwind Fit-out', managerId: memberUser.id, ownerId: memberUser.id, mainCompanyId: contoso.id });
    expect(nw.startDate!.toISOString().slice(0, 10)).toBe('2027-01-10');
    expect(nw.targetDate!.toISOString().slice(0, 10)).toBe('2027-06-30');
    expect(nw.members.map((m) => m.userId)).toContain(memberUser.id);
    expect(nw.columns.length).toBeGreaterThan(0);
    await w.task(nw.id, nw.code, nw.columns[0]!.id, admin.id, { title: 'Used it' });
    const out = await svc.undo(admin, res.batch.id);
    expect(out).toMatchObject({ removed: 1, kept: [{ label: `Northwind Fit-out (${nw.code})`, reason: 'Has tasks.' }] });
    expect(await prisma.project.count({ where: { code: `IMPF${tag}`.slice(0, 10) } })).toBe(0);
    // Its code is free again.
    expect((await svc.preview(admin, projectsInput([['Fabrikam Depot', `IMPF${tag}`.slice(0, 10), `IMP Fabrikam ${tag}`, '', '', '']]))).counts.ready).toBe(1);
  });

  it('Undo keeps a project anything else uses (inspections, chat, client access, KPIs, categories, meeting items, extra team), with the reason', async () => {
    const code = (i: number) => `IMPU${tag}${i}`;
    const lines = Array.from({ length: 13 }, (_, i) => [`Use ${i}`, code(i), `IMP Contoso ${tag}`, i === 0 ? memberUser.email : '', '', '']);
    const res = await svc.run(admin, projectsInput(lines));
    expect(res.batch.added).toBe(13);
    const ids = new Map<number, string>();
    for (let i = 0; i < 13; i++) ids.set(i, (await prisma.project.findUniqueOrThrow({ where: { code: code(i) } })).id);
    const id = (i: number) => ids.get(i)!;
    // 0: only the manager the import itself put on the team — still unused.
    // 1: an inspection
    await prisma.inspection.create({ data: { projectId: id(1), formVersion: 1, title: 'Site check', structure: {}, inspectorId: admin.id, startedById: admin.id } });
    // 2: a chat message on the project channel
    const conv = await prisma.conversation.create({ data: { kind: 'PROJECT', projectId: id(2) } });
    await prisma.chatMessage.create({ data: { conversationId: conv.id, userId: admin.id, body: 'Hello' } });
    // 3: a client share link; 4: a client account's access
    await prisma.clientShare.create({ data: { projectId: id(3), name: 'Fabrikam', email: 'client@imp.test', linkHash: `${tag}`.padEnd(64, '0'), createdById: admin.id } as never });
    await prisma.clientProjectGrant.create({ data: { projectId: id(4), userId: outsider.id } as never });
    // 5: a KPI; 6: a task category
    await prisma.projectKpi.create({ data: { projectId: id(5), name: 'Safety incidents', createdById: admin.id } as never });
    await prisma.projectCategory.create({ data: { projectId: id(6), name: 'Civil', nameKey: 'civil', color: 'teal', createdById: admin.id } as never });
    // 7: an action item; 8: a decision; 9: a meeting series — none of them in a meeting
    await prisma.actionItem.create({ data: { projectId: id(7), description: 'Order pumps', createdById: admin.id } });
    await prisma.decision.create({ data: { projectId: id(8), title: 'Use steel', createdById: admin.id } });
    await prisma.meetingSeries.create({ data: { projectId: id(9), name: 'Weekly', createdById: admin.id } });
    // 10: someone added to the team after the import
    await prisma.projectMember.create({ data: { projectId: id(10), userId: memberUser.id } });
    // 11: a project activity line; 12: never touched
    await prisma.activity.create({ data: { projectId: id(11), userId: admin.id, action: 'project.updated' } });
    const out = await svc.undo(admin, res.batch.id);
    const reasons = Object.fromEntries(out.kept.map((k) => [k.label, k.reason]));
    expect(out.removed).toBe(2);
    expect(Object.keys(reasons).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `Use ${i + 1} (${code(i + 1)})`).concat(`Use 11 (${code(11)})`).sort());
    expect(reasons[`Use 1 (${code(1)})`]).toBe('Has inspections.');
    expect(reasons[`Use 2 (${code(2)})`]).toBe('Has chat messages.');
    expect(reasons[`Use 3 (${code(3)})`]).toBe('Is shared with a client.');
    expect(reasons[`Use 4 (${code(4)})`]).toBe('Is shared with a client.');
    expect(reasons[`Use 5 (${code(5)})`]).toBe('Has KPIs.');
    expect(reasons[`Use 6 (${code(6)})`]).toBe('Has task categories.');
    expect(reasons[`Use 7 (${code(7)})`]).toBe('Has meeting action items or decisions.');
    expect(reasons[`Use 8 (${code(8)})`]).toBe('Has meeting action items or decisions.');
    expect(reasons[`Use 9 (${code(9)})`]).toBe('Has meetings.');
    expect(reasons[`Use 10 (${code(10)})`]).toBe('Has people added to its team.');
    expect(reasons[`Use 11 (${code(11)})`]).toBe('Has activity.');
    expect(await prisma.project.count({ where: { id: { in: [id(0), id(12)] } } })).toBe(0);
    expect(await prisma.project.count({ where: { id: { in: Array.from({ length: 11 }, (_, i) => id(i + 1)) } } })).toBe(11);
  });

  // 1.34.1 (review 7 Dec 2026, row 49): a room booking or a saved search names the project without holding it
  // (SET NULL), and an old task number points into it — Undo used to delete it from under them.
  it('Undo keeps a project a room booking, a saved search or an old task number uses', async () => {
    const code = (i: number) => `IMPR${tag}${i}`;
    const res = await svc.run(admin, projectsInput([0, 1, 2].map((i) => [`Kept ${i}`, code(i), `IMP Contoso ${tag}`, '', '', ''])));
    expect(res.batch.added).toBe(3);
    const id = async (i: number) => (await prisma.project.findUniqueOrThrow({ where: { code: code(i) } })).id;
    const building = await prisma.building.create({ data: { companyId: contoso.id, name: `IMP HQ ${tag}` } });
    const room = await prisma.room.create({ data: { companyId: contoso.id, buildingId: building.id, name: 'Board room', equipment: [] } as never });
    const at = new Date('2027-01-05T06:00:00.000Z');
    await prisma.roomBooking.create({ data: { roomId: room.id, organizerId: admin.id, createdById: admin.id, startAt: at, endAt: new Date(at.getTime() + 3600_000), projectId: await id(0) } });
    await prisma.savedSearch.create({ data: { ownerId: admin.id, name: 'Pumps', q: 'pump', projectId: await id(1) } });
    await prisma.taskKeyAlias.create({ data: { key: `${code(2)}-1`, projectId: await id(2), taskId: (await w.task(proj.p.id, proj.p.code, proj.todo.id, admin.id)).id } });
    try {
      const out = await svc.undo(admin, res.batch.id);
      const reasons = Object.fromEntries(out.kept.map((k) => [k.label, k.reason]));
      expect(reasons).toEqual({ [`Kept 0 (${code(0)})`]: 'Has room bookings.', [`Kept 1 (${code(1)})`]: 'Has saved searches.', [`Kept 2 (${code(2)})`]: 'Has tasks.' });
      expect(await prisma.project.count({ where: { code: { in: [code(0), code(1), code(2)] } } })).toBe(3);
    } finally {
      await prisma.roomBooking.deleteMany({ where: { roomId: room.id } });
      await prisma.room.delete({ where: { id: room.id } });
      await prisma.building.delete({ where: { id: building.id } });
      await prisma.savedSearch.deleteMany({ where: { ownerId: admin.id } });
    }
  });

  it('refuses more than 1,000 rows', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => [`P${i}`, `IMPX${i}`, '', '', '', '']);
    await expect(svc.preview(admin, projectsInput(many))).rejects.toBeInstanceOf(ValidationError);
  });
});
