import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaRecurrencePort } from '../../src/modules/tasks/prisma-recurrence-port';
import { createPrismaTaskMoveRepository } from '../../src/modules/tasks/prisma-task-move-repository';
import { createTaskMoveService } from '../../src/modules/tasks/task-move-service';
import { createTaskMergeService } from '../../src/modules/task-merge/merge-service';
import { createGuestService } from '../../src/modules/guests/guest-service';
import { createPrismaTemplateRepository } from '../../src/modules/templates/prisma-template-repository';
import { createPrismaProjectRepository } from '../../src/modules/projects/prisma-project-repository';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaTaskDuplicateSource } from '../../src/modules/tasks/prisma-task-duplicate-source';

// 1.24 Guests and categories through the task's other journeys: repeat copies, moves, merges and project templates.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const TZ = 'Asia/Muscat';
const NOW = new Date('2026-11-10T06:00:00Z');
const guests = createGuestService({ prisma });
const moves = createTaskMoveService({ repo: createPrismaTaskMoveRepository(prisma), timeZone: TZ, now: () => NOW });
const merges = createTaskMergeService({ prisma, timeZone: TZ, now: () => NOW, readFile: async () => null });

const CODES = ['GCF1', 'GCF2', 'GCF3', 'GCF4', 'GCF5'];
const COMPANIES = ['gcf_company_a', 'gcf_company_b'];
let admin = { id: '', roles: ['ADMIN'] as string[] };
let mate = '';
const P: Record<string, { id: string; todo: string }> = {};
let n = 0;

async function cleanup() {
  const ids = (await prisma.project.findMany({ where: { code: { in: CODES } }, select: { id: true } })).map((p) => p.id);
  await prisma.activity.deleteMany({ where: { projectId: { in: ids } } });
  const taskIds = (await prisma.task.findMany({ where: { projectId: { in: ids } }, select: { id: true } })).map((t) => t.id);
  await prisma.taskMerge.deleteMany({ where: { mainTaskId: { in: taskIds } } }).catch(() => undefined);
  await prisma.taskKeyAlias.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.task.updateMany({ where: { projectId: { in: ids } }, data: { mergedIntoId: null, recurrenceSourceId: null } });
  await prisma.task.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.projectTemplate.deleteMany({ where: { name: { in: ['GCF template', 'Fields template'] } } });
  await prisma.guestContact.deleteMany({ where: { companyId: { in: COMPANIES } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: COMPANIES } } });
  await prisma.company.deleteMany({ where: { id: { in: COMPANIES } } });
  await prisma.user.deleteMany({ where: { email: { in: ['gcf-admin@mico360.test', 'gcf-mate@mico360.test'] } } });
}

async function task(project: string, extra: { assignees?: string[]; title?: string } = {}) {
  n += 1;
  const t = await prisma.task.create({ data: { key: `${project}-${n}`, title: extra.title ?? `Task ${n}`, projectId: P[project]!.id, columnId: P[project]!.todo, createdById: admin.id } });
  for (const userId of extra.assignees ?? [mate]) await prisma.taskAssignee.create({ data: { taskId: t.id, userId } });
  return t.id;
}
const category = (project: string, name: string, color = 'teal') =>
  prisma.projectCategory.create({ data: { projectId: P[project]!.id, name, nameKey: name.toLowerCase().replace(/\s+/g, ''), color } }).then((c) => c.id);
const categoryNames = async (taskId: string) =>
  (await prisma.taskCategory.findMany({ where: { taskId }, include: { category: true } })).map((c) => `${c.category.projectId === P.GCF1!.id ? '1' : c.category.projectId === P.GCF2!.id ? '2' : '3'}:${c.category.name}`).sort();
const guestOn = async (taskId: string) =>
  (await prisma.taskExternalContact.findMany({ where: { taskId }, include: { guest: true }, orderBy: { position: 'asc' } })).map((r) => ({ name: r.name, company: r.guest?.companyId, guestId: r.guestId, note: r.remarks }));

beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanup();
  for (const [i, id] of COMPANIES.entries()) await prisma.company.create({ data: { id, name: `GCF Co ${i}`, code: `GF${i}` } });
  admin = { id: (await prisma.user.create({ data: { email: 'gcf-admin@mico360.test', username: 'gcfadmin', passwordHash: 'x', firstName: 'Ada', lastName: 'Admin', roles: { create: { role: { connectOrCreate: { where: { name: 'ADMIN' }, create: { name: 'ADMIN' } } } } } } })).id, roles: ['ADMIN'] };
  mate = (await prisma.user.create({ data: { email: 'gcf-mate@mico360.test', username: 'gcfmate', passwordHash: 'x', firstName: 'Omar', lastName: 'Mate' } })).id;
  await prisma.companyMember.createMany({ data: COMPANIES.flatMap((companyId) => [admin.id, mate].map((userId) => ({ companyId, userId }))) });
  for (const [code, company] of [['GCF1', COMPANIES[0]], ['GCF2', COMPANIES[0]], ['GCF3', COMPANIES[1]]] as const) {
    const p = await prisma.project.create({ data: { code, name: `Project ${code}`, createdById: admin.id, ownerId: admin.id, mainCompanyId: company!, companies: { create: [{ companyId: company! }] }, members: { create: [{ userId: mate }] } } });
    const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
    await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'Done', category: 'DONE', position: 1 } });
    P[code] = { id: p.id, todo: todo.id };
  }
});

describe('repeat copies keep guests and categories', () => {
  it('the next copy links the same guests (with their notes) and has the same categories', async () => {
    const t = await task('GCF1');
    const civil = await category('GCF1', 'Civil');
    await prisma.taskCategory.create({ data: { taskId: t, categoryId: civil } });
    const g = await guests.createForProject(P.GCF1!.id, { name: 'Ahmed', company: 'Acme' }, admin.id);
    await guests.addToTask(t, g.id, 'Signs off', admin.id);
    await prisma.task.update({ where: { id: t }, data: { recurrenceRule: { freq: 'WEEKLY', interval: 1 } } });
    const port = createPrismaRecurrencePort(prisma, { timeZone: TZ, now: () => NOW });
    const next = await port.spawnNext(t, new Date('2026-11-17T00:00:00Z'), { freq: 'WEEKLY', interval: 1 });
    expect(next).toBeTruthy();
    const copyId = (next as { id: string }).id;
    expect(await guestOn(copyId)).toEqual([{ name: 'Ahmed', company: COMPANIES[0], guestId: g.id, note: 'Signs off' }]);
    expect(await categoryNames(copyId)).toEqual(['1:Civil']);
  });
});

describe('moving a task to another project', () => {
  it('keeps the categories the new project has by name, drops the rest — the preview says which', async () => {
    const t = await task('GCF1');
    for (const id of [await category('GCF1', 'Civil'), await category('GCF1', 'Electrical')]) await prisma.taskCategory.create({ data: { taskId: t, categoryId: id } });
    const civil2 = await category('GCF2', ' civil', 'gold');
    const preview = await moves.preview(admin, [t], P.GCF2!.id);
    expect(preview.tasks[0]).toMatchObject({ canMove: true, categoriesDropped: ['Electrical'], guestsCopied: 0 });
    await moves.moveTask(admin, t, { projectId: P.GCF2!.id });
    expect((await prisma.taskCategory.findMany({ where: { taskId: t } })).map((c) => c.categoryId)).toEqual([civil2]);
    const lines = await prisma.activity.findMany({ where: { taskId: t, action: 'CATEGORY_REMOVED' } });
    expect(lines.map((l) => (l.meta as { name: string }).name)).toEqual(['Electrical']);
  });

  it('to another company’s project: its guests are copied onto that company’s list and relinked', async () => {
    const t = await task('GCF1');
    const g = await guests.createForProject(P.GCF1!.id, { name: 'Ahmed', company: 'Acme', email: 'a@acme.com' }, admin.id);
    await guests.addToTask(t, g.id, 'note', admin.id);
    const theirs = await guests.createForProject(P.GCF3!.id, { name: 'ahmed', email: 'A@acme.com' }, admin.id);
    const preview = await moves.preview(admin, [t], P.GCF3!.id);
    expect(preview.tasks[0]).toMatchObject({ guestsCopied: 1, categoriesDropped: [] });
    await moves.moveTask(admin, t, { projectId: P.GCF3!.id, assignees: 'ADD_TO_TEAM' });
    // The same person on company B's list is used (the duplicate rule); company A's guest is unchanged.
    expect(await guestOn(t)).toEqual([{ name: 'ahmed', company: COMPANIES[1], guestId: theirs.id, note: 'note' }]);
    expect((await prisma.guestContact.findUniqueOrThrow({ where: { id: g.id } })).companyId).toBe(COMPANIES[0]);
  });

  it('unassigning everyone from a task with guests is refused (it needs a team member)', async () => {
    const outsider = (await prisma.user.create({ data: { email: 'gcf-out@mico360.test', username: 'gcfout', passwordHash: 'x', firstName: 'Out', lastName: 'Sider' } })).id;
    try {
      await prisma.projectMember.create({ data: { projectId: P.GCF1!.id, userId: outsider } });
      await prisma.companyMember.create({ data: { companyId: COMPANIES[0]!, userId: outsider } });
      const t = await task('GCF1', { assignees: [outsider] });
      const g = await guests.createForProject(P.GCF1!.id, { name: 'Ahmed' }, admin.id);
      await guests.addToTask(t, g.id, null, admin.id);
      await expect(moves.moveTask(admin, t, { projectId: P.GCF2!.id, assignees: 'UNASSIGN' })).rejects.toMatchObject({ code: 'NEEDS_TEAM_MEMBER' });
    } finally {
      await prisma.user.delete({ where: { id: outsider } }).catch(() => undefined);
    }
  });
});

describe('merging tasks', () => {
  it('keeps the union of categories (another project’s by name) and each guest once; Undo gives each back', async () => {
    const main = await task('GCF1', { title: 'Main' });
    const other = await task('GCF2', { title: 'Other' });
    const civil1 = await category('GCF1', 'Civil');
    const hse1 = await category('GCF1', 'HSE');
    await prisma.taskCategory.create({ data: { taskId: main, categoryId: civil1 } });
    for (const id of [await category('GCF2', 'HSE'), await category('GCF2', 'Roads')]) await prisma.taskCategory.create({ data: { taskId: other, categoryId: id } });
    const ahmed = await guests.createForProject(P.GCF1!.id, { name: 'Ahmed' }, admin.id);
    const sara = await guests.createForProject(P.GCF1!.id, { name: 'Sara' }, admin.id);
    await guests.addToTask(main, ahmed.id, null, admin.id);
    await guests.addToTask(other, ahmed.id, 'from other', admin.id);
    await guests.addToTask(other, sara.id, null, admin.id);
    const r = await merges.merge(admin, { taskIds: [main, other], mainTaskId: main });
    expect(await categoryNames(main)).toEqual(['1:Civil', '1:HSE']);
    expect((await guestOn(main)).map((g) => g.guestId)).toEqual([ahmed.id, sara.id]);
    void hse1;
    await merges.undo(admin, r.mergeId);
    expect(await categoryNames(main)).toEqual(['1:Civil']);
    expect(await categoryNames(other)).toEqual(['2:HSE', '2:Roads']);
    expect((await guestOn(other)).map((g) => g.guestId).sort()).toEqual([ahmed.id, sara.id].sort());
    expect((await guestOn(main)).map((g) => g.guestId)).toEqual([ahmed.id]);
  });
});

describe('project templates', () => {
  it('“Save as template” keeps the project’s categories (not retired ones); a project made from it starts with them', async () => {
    await category('GCF1', 'Civil', 'teal');
    const retired = await category('GCF1', 'Old', 'plum');
    await prisma.projectCategory.update({ where: { id: retired }, data: { retiredAt: new Date() } });
    await category('GCF1', 'HSE', 'pink');
    const templates = createPrismaTemplateRepository(prisma);
    const snap = await templates.projectSnapshot(P.GCF1!.id);
    expect(snap?.categories).toEqual([{ name: 'Civil', color: 'teal' }, { name: 'HSE', color: 'pink' }]);
    const saved = await templates.createProjectTemplate({ name: 'GCF template', description: null, columns: snap!.columns, roles: [], tasks: [], categories: snap!.categories }, admin.id);
    expect(saved.categories).toEqual([{ name: 'Civil', color: 'teal' }, { name: 'HSE', color: 'pink' }]);
    const projects = createPrismaProjectRepository(prisma);
    const made = await projects.create({
      code: 'GCF4',
      name: 'From template',
      createdById: admin.id,
      ownerId: admin.id,
      companyIds: [COMPANIES[0]!],
      startWith: { columns: saved.columns, startColumn: 0, tasks: [], boardDate: NOW, templateName: 'GCF template', categories: saved.categories },
    } as Parameters<typeof projects.create>[0]);
    const list = await prisma.projectCategory.findMany({ where: { projectId: made.id }, orderBy: { position: 'asc' } });
    expect(list.map((c) => [c.name, c.color, c.position])).toEqual([['Civil', 'teal', 0], ['HSE', 'pink', 1]]);
  });


  it('custom task fields: “Save as template” keeps the live fields; a project made from it starts with them (15 Dec 2026)', async () => {
    await prisma.projectTaskField.create({ data: { projectId: P.GCF3!.id, name: 'Site', nameKey: 'site', type: 'DROPDOWN', options: [{ id: 'o1', label: 'Rig 3' }, { id: 'o2', label: 'Yard' }], required: true, showOnCard: true, position: 0 } });
    await prisma.projectTaskField.create({ data: { projectId: P.GCF3!.id, name: 'Cost', nameKey: 'cost', type: 'MONEY', currency: 'USD', clientVisible: true, helpText: 'Before tax', position: 1 } });
    await prisma.projectTaskField.create({ data: { projectId: P.GCF3!.id, name: 'Old', nameKey: 'old', type: 'TEXT', position: 2, archivedAt: new Date() } });
    const templates = createPrismaTemplateRepository(prisma);
    const snap = await templates.projectSnapshot(P.GCF3!.id);
    expect(snap?.taskFields?.map((f) => f.name)).toEqual(['Site', 'Cost']);
    const saved = await templates.createProjectTemplate({ name: 'Fields template', description: null, columns: snap!.columns, roles: [], tasks: [], taskFields: snap!.taskFields }, admin.id);
    expect(saved.taskFields).toEqual(snap!.taskFields);
    const projects = createPrismaProjectRepository(prisma);
    const made = await projects.create({
      code: 'GCF5', name: 'Fields from template', createdById: admin.id, ownerId: admin.id, companyIds: [COMPANIES[0]!],
      startWith: { columns: saved.columns, startColumn: 0, tasks: [], boardDate: NOW, templateName: 'Fields template', taskFields: saved.taskFields },
    } as Parameters<typeof projects.create>[0]);
    const list = await prisma.projectTaskField.findMany({ where: { projectId: made.id }, orderBy: { position: 'asc' } });
    expect(list.map((f) => [f.name, f.type, f.currency, f.required, f.showOnCard, f.clientVisible, f.helpText])).toEqual([
      ['Site', 'DROPDOWN', null, true, true, false, null],
      ['Cost', 'MONEY', 'USD', false, false, true, 'Before tax'],
    ]);
    expect((list[0]!.options as { label: string }[]).map((o) => o.label)).toEqual(['Rig 3', 'Yard']);
  });
});

describe('custom task fields through moves and merges (15 Dec 2026)', () => {
  const field = (project: string, name: string, type: string, position = 0) =>
    prisma.projectTaskField.create({ data: { projectId: P[project]!.id, name, nameKey: name.toLowerCase().replace(/\s+/g, ''), type, position, ...(type === 'MONEY' ? { currency: 'OMR' } : {}) } }).then((f) => f.id);
  const valuesOf = async (taskId: string) => Object.fromEntries((await prisma.taskFieldValue.findMany({ where: { taskId } })).map((v) => [v.fieldId, v.value]));

  it('a move keeps values of the same name and type, the preview names the dropped ones, the history says so', async () => {
    const t = await task('GCF1');
    const site1 = await field('GCF1', 'Site', 'TEXT');
    const cost1 = await field('GCF1', 'Cost', 'MONEY', 1);
    await prisma.taskFieldValue.createMany({ data: [{ taskId: t, fieldId: site1, value: 'Rig 3' }, { taskId: t, fieldId: cost1, value: '10.000' }] });
    const site2 = await field('GCF2', 'site', 'TEXT');
    const preview = await moves.preview(admin, [t], P.GCF2!.id);
    expect(preview.tasks[0]).toMatchObject({ canMove: true, fieldsDropped: ['Cost'] });
    await moves.moveTask(admin, t, { projectId: P.GCF2!.id });
    expect(await valuesOf(t)).toEqual({ [site2]: 'Rig 3' });
    const lines = await prisma.activity.findMany({ where: { taskId: t, action: 'FIELD_CHANGED' } });
    expect(lines.map((l) => (l.meta as { text: string }).text)).toEqual(['removed Cost (the new project has no such field)']);
  });

  it('a merge keeps the main task’s values and fills its empty fields from the others; Undo puts them back', async () => {
    const main = await task('GCF1');
    const other = await task('GCF1');
    const site = await field('GCF1', 'Site', 'TEXT');
    const po = await field('GCF1', 'PO number', 'TEXT', 1);
    await prisma.taskFieldValue.createMany({ data: [{ taskId: main, fieldId: site, value: 'Rig 3' }, { taskId: other, fieldId: site, value: 'Yard' }, { taskId: other, fieldId: po, value: 'PO-9' }] });
    const r = await merges.merge(admin, { taskIds: [main, other], mainTaskId: main });
    expect(await valuesOf(main)).toEqual({ [site]: 'Rig 3', [po]: 'PO-9' });
    await merges.undo(admin, r.mergeId);
    expect(await valuesOf(main)).toEqual({ [site]: 'Rig 3' });
    expect(await valuesOf(other)).toEqual({ [site]: 'Yard', [po]: 'PO-9' });
  });

  it('Duplicate: the review form gets the original’s values; a copy made without it takes them by name and type (archived ones left out)', async () => {
    const src = createPrismaTaskDuplicateSource(prisma);
    const orig = await task('GCF1');
    const site = await field('GCF1', 'Site', 'TEXT');
    const old = await field('GCF1', 'Old', 'TEXT', 1);
    await prisma.projectTaskField.update({ where: { id: old }, data: { archivedAt: new Date() } });
    await prisma.taskFieldValue.createMany({ data: [{ taskId: orig, fieldId: site, value: 'Rig 3' }, { taskId: orig, fieldId: old, value: 'x' }] });
    expect((await src.original(orig))?.fieldValues).toEqual({ [site]: 'Rig 3' });
    const site2 = await field('GCF2', 'SITE', 'TEXT');
    const copy = await task('GCF2');
    await src.copyFieldValues!(orig, copy, admin.id);
    expect(await valuesOf(copy)).toEqual({ [site2]: 'Rig 3' });
  });

  it('a merge whose tasks have different values: the preview lists them, and the value chosen is the one kept', async () => {
    const main = await task('GCF1');
    const other = await task('GCF1');
    const cost = await field('GCF1', 'Cost', 'MONEY');
    const site = await field('GCF1', 'Site', 'TEXT', 1);
    await prisma.taskFieldValue.createMany({ data: [{ taskId: main, fieldId: cost, value: '10.000' }, { taskId: other, fieldId: cost, value: '25.500' }, { taskId: main, fieldId: site, value: 'Yard' }, { taskId: other, fieldId: site, value: 'Yard' }] });
    const preview = await merges.preview(admin, { taskIds: [main, other], mainTaskId: main });
    expect(preview.fieldDifferences).toEqual([
      { fieldId: cost, label: 'Cost', options: [expect.objectContaining({ value: main, label: '10.000 OMR' }), expect.objectContaining({ value: other, label: '25.500 OMR' })] },
    ]);
    await expect(merges.merge(admin, { taskIds: [main, other], mainTaskId: main, fieldChoices: { [cost]: 'nope' } })).rejects.toMatchObject({ status: 400 });
    await merges.merge(admin, { taskIds: [main, other], mainTaskId: main, fieldChoices: { [cost]: other } });
    expect(await valuesOf(main)).toEqual({ [cost]: '25.500', [site]: 'Yard' });
  });
});
