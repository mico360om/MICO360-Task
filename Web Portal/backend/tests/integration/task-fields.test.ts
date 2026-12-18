import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createTaskFieldService, moveFieldValues, fieldMovePlan } from '../../src/modules/task-fields/task-field-service';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import type { TaskActivityEvent } from '../../src/modules/activity/task-activity';

// Custom task fields (15 Dec 2026): a project's list, a task's values, history lines, moves and copying fields.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const lines: TaskActivityEvent[] = [];
const touched: string[] = [];
const service = createTaskFieldService({ prisma, recordActivity: async (e) => void lines.push(e), onTaskChanged: (id) => void touched.push(id) });
const CODES = ['TFA', 'TFB'];
let admin = '';
const P: Record<string, { id: string; todo: string }> = {};
let n = 0;

async function cleanup() {
  const ids = (await prisma.project.findMany({ where: { code: { in: CODES } }, select: { id: true } })).map((p) => p.id);
  await prisma.task.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: 'tf-admin@mico360.test' } });
}
async function task(project: string) {
  n += 1;
  return (await prisma.task.create({ data: { key: `${project}-${n}`, title: `Task ${n}`, projectId: P[project]!.id, columnId: P[project]!.todo, createdById: admin } })).id;
}

beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  lines.length = 0;
  touched.length = 0;
  await cleanup();
  admin = (await prisma.user.create({ data: { email: 'tf-admin@mico360.test', username: 'tfadmin', passwordHash: 'x', firstName: 'Ada', lastName: 'Admin' } })).id;
  for (const code of CODES) {
    const p = await prisma.project.create({ data: { code, name: `Project ${code}`, createdById: admin } });
    const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
    P[code] = { id: p.id, todo: todo.id };
  }
});

describe('a project’s task fields', () => {
  it('adds fields in order, refuses a second of the same name, and keeps the type’s settings', async () => {
    const site = await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT', showOnCard: true }, admin);
    const cost = await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY' }, admin);
    expect(cost).toMatchObject({ currency: 'OMR', position: 1, archived: false });
    await expect(service.create(P.TFA!.id, { name: ' site ', type: 'NUMBER' }, admin)).rejects.toMatchObject({ code: 'FIELD_DUPLICATE' });
    expect((await service.list(P.TFA!.id, { usage: true })).map((f) => [f.name, f.valueCount])).toEqual([
      ['Site', 0],
      ['Cost', 0],
    ]);
    const order = await service.reorder(P.TFA!.id, [cost.id, site.id]);
    expect(order.map((f) => f.name)).toEqual(['Cost', 'Site']);
  });

  it('shows at most two fields on cards', async () => {
    await service.create(P.TFA!.id, { name: 'A', type: 'TEXT', showOnCard: true }, admin);
    await service.create(P.TFA!.id, { name: 'B', type: 'TEXT', showOnCard: true }, admin);
    await expect(service.create(P.TFA!.id, { name: 'C', type: 'TEXT', showOnCard: true }, admin)).rejects.toMatchObject({ code: 'TOO_MANY_CARD_FIELDS' });
  });

  it('archives a field (values kept), deletes it only when archived, with its values', async () => {
    const site = await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT' }, admin);
    const t = await task('TFA');
    await service.setForTask(t, { [site.id]: 'Rig 3' }, admin);
    await expect(service.remove(P.TFA!.id, site.id)).rejects.toMatchObject({ code: 'FIELD_NOT_ARCHIVED' });
    await service.update(P.TFA!.id, site.id, { archived: true });
    expect(await service.valuesOf(t)).toEqual({ [site.id]: 'Rig 3' });
    await expect(service.setForTask(t, { [site.id]: 'Yard' }, admin)).rejects.toMatchObject({ status: 400 });
    expect(await service.remove(P.TFA!.id, site.id)).toEqual({ removedValues: 1 });
    expect(await service.valuesOf(t)).toEqual({});
  });

  it('renames a dropdown option’s values and refuses removing one in use', async () => {
    const zone = await service.create(P.TFA!.id, { name: 'Zone', type: 'DROPDOWN', options: [{ label: 'North' }, { label: 'South' }] }, admin);
    const t = await task('TFA');
    await service.setForTask(t, { [zone.id]: 'north' }, admin);
    expect(await service.valuesOf(t)).toEqual({ [zone.id]: 'North' });
    const [north, south] = zone.options!;
    await service.update(P.TFA!.id, zone.id, { options: [{ id: north!.id, label: 'North yard' }, south!] });
    expect(await service.valuesOf(t)).toEqual({ [zone.id]: 'North yard' });
    await expect(service.update(P.TFA!.id, zone.id, { options: [south!] })).rejects.toMatchObject({ code: 'FIELD_OPTION_IN_USE' });
    await expect(service.update(P.TFA!.id, zone.id, { type: 'TEXT' })).rejects.toMatchObject({ status: 400 });
  });

  it('copies another project’s live fields that aren’t here yet', async () => {
    await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT' }, admin);
    await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY', currency: 'USD' }, admin);
    const old = await service.create(P.TFA!.id, { name: 'Old', type: 'TEXT' }, admin);
    await service.update(P.TFA!.id, old.id, { archived: true });
    await service.create(P.TFB!.id, { name: 'site', type: 'TEXT' }, admin);
    const r = await service.copyFrom(P.TFB!.id, P.TFA!.id, admin);
    expect(r.added).toEqual(['Cost']);
    expect(r.skipped).toEqual(['Site']);
    expect(r.fields.map((f) => `${f.name}:${f.currency ?? ''}`)).toEqual(['site:', 'Cost:USD']);
  });
});

describe('several projects’ fields at once', () => {
  // Review fix (Dec 2026): as one project's list (a deleted project is not found), a deleted project's fields are left out.
  it('reads each project’s fields in order and leaves out a deleted project’s', async () => {
    await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT' }, admin);
    await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY' }, admin);
    await service.create(P.TFB!.id, { name: 'Zone', type: 'TEXT' }, admin);
    const both = await service.listMany([P.TFA!.id, P.TFB!.id]);
    expect(both.get(P.TFA!.id)!.map((f) => f.name)).toEqual(['Site', 'Cost']);
    expect(both.get(P.TFB!.id)!.map((f) => f.name)).toEqual(['Zone']);
    await prisma.project.update({ where: { id: P.TFB!.id }, data: { deletedAt: new Date() } });
    await expect(service.list(P.TFB!.id)).rejects.toMatchObject({ status: 404 });
    const after = await service.listMany([P.TFA!.id, P.TFB!.id]);
    expect(after.get(P.TFA!.id)!.map((f) => f.name)).toEqual(['Site', 'Cost']);
    expect(after.get(P.TFB!.id) ?? []).toEqual([]);
  });
});

describe('a task’s values', () => {
  it('stores each value in its one form, changes only what is sent and words the history', async () => {
    const cost = await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY' }, admin);
    const site = await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT' }, admin);
    const t = await task('TFA');
    await service.setForTask(t, { [cost.id]: '120', [site.id]: 'Rig 3' }, admin);
    await service.setForTask(t, { [cost.id]: '150' }, admin);
    expect(await service.valuesOf(t)).toEqual({ [cost.id]: '150.000', [site.id]: 'Rig 3' });
    await service.setForTask(t, { [site.id]: '' }, admin);
    expect(lines.map((l) => l.meta?.text)).toEqual(['set Cost to 120.000 OMR', 'set Site to Rig 3', 'changed Cost from 120.000 OMR to 150.000 OMR', 'cleared Site']);
    expect(lines.every((l) => l.action === 'FIELD_CHANGED' && l.taskId === t && l.userId === admin)).toBe(true);
    expect(touched).toContain(t);
    // Sent again unchanged: no new line.
    await service.setForTask(t, { [cost.id]: '150.000' }, admin);
    expect(lines).toHaveLength(4);
  });

  it('refuses a value that doesn’t fit and a field of another project', async () => {
    const cost = await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY' }, admin);
    const other = await service.create(P.TFB!.id, { name: 'Site', type: 'TEXT' }, admin);
    const t = await task('TFA');
    await expect(service.setForTask(t, { [cost.id]: 'lots' }, admin)).rejects.toMatchObject({ status: 400, details: { fields: { [cost.id]: expect.stringContaining('amount') } } });
    await expect(service.setForTask(t, { [other.id]: 'x' }, admin)).rejects.toMatchObject({ status: 400 });
    expect(await service.valuesOf(t)).toEqual({});
  });

  it('task rows carry their values', async () => {
    const site = await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT' }, admin);
    const t = await task('TFA');
    await service.setForTask(t, { [site.id]: 'Rig 3' }, admin);
    const repo = createPrismaTaskRepository(prisma);
    expect((await repo.findById(t))?.fields).toEqual({ [site.id]: 'Rig 3' });
  });
});

describe('moving a task to another project', () => {
  it('keeps values of same name and type, drops the rest and says which', async () => {
    const siteA = await service.create(P.TFA!.id, { name: 'Site', type: 'TEXT' }, admin);
    const costA = await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY' }, admin);
    const siteB = await service.create(P.TFB!.id, { name: 'SITE', type: 'TEXT' }, admin);
    await service.create(P.TFB!.id, { name: 'Cost', type: 'NUMBER' }, admin);
    const t = await task('TFA');
    await service.setForTask(t, { [siteA.id]: 'Rig 3', [costA.id]: '10' }, admin);
    expect((await fieldMovePlan(prisma, t, P.TFA!.id, P.TFB!.id)).drop).toEqual(['Cost']);
    expect(await moveFieldValues(prisma, t, P.TFA!.id, P.TFB!.id, admin)).toEqual(['Cost']);
    expect(await service.valuesOf(t)).toEqual({ [siteB.id]: 'Rig 3' });
  });
});

describe('search finds a task by its field values', () => {
  it('the top-bar search finds text, dropdown and number values, and says where', async () => {
    const { createTaskSearchIndex } = await import('../../src/modules/search/task-search-index');
    const { createSearchEngine } = await import('../../src/modules/search/search-engine');
    const index = createTaskSearchIndex({ prisma });
    const engine = createSearchEngine({ prisma, timeZone: 'Asia/Muscat' });
    const everyone = { projectIds: null, meetings: { full: null, invitee: [], editable: null } };
    const po = await service.create(P.TFA!.id, { name: 'PO number', type: 'TEXT' }, admin);
    const zone = await service.create(P.TFA!.id, { name: 'Zone', type: 'DROPDOWN', options: [{ label: 'Northwindyard' }] }, admin);
    const cost = await service.create(P.TFA!.id, { name: 'Cost', type: 'MONEY' }, admin);
    const t = await task('TFA');
    await service.setForTask(t, { [po.id]: 'PO-778341', [zone.id]: 'Northwindyard', [cost.id]: '98765' }, admin);
    await index.taskChanged(t);
    const find = async (q: string) => (await engine.search({ q, scope: everyone, viewerId: admin, limit: 20 } as never)).hits.filter((h) => h.kind === 'task');
    expect((await find('PO-778341')).map((h) => h.id)).toEqual([t]);
    expect((await find('northwindyard')).map((h) => h.id)).toEqual([t]);
    expect((await find('98,765')).map((h) => h.id)).toEqual([t]);
    expect((await find('98765')).map((h) => h.id)).toEqual([t]);
    // Archived: no longer found by it.
    await service.update(P.TFA!.id, po.id, { archived: true });
    await index.taskChanged(t);
    expect(await find('PO-778341')).toEqual([]);
  });
});
