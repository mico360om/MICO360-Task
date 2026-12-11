import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { createCategoryService } from '../../src/modules/categories/category-service';

// Offline app: a task's categories changed offline merge category by category (POST /tasks/:id/categories/merge),
// like assignees — someone else's change to the same category meanwhile is a clash; everything else goes through.
// Requires MySQL / MariaDB (TEST_DATABASE_URL).
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
let world: CompanyWorld;
let api: CompanyApp;
let civil: string;
let hse: string;
let elec: string;
let taskId: string;

const data = <T>(res: { json(): unknown }) => (res.json() as { data: T }).data;
const names = (rows: Array<{ name: string }>) => rows.map((c) => c.name).sort();
const onTask = async () => names(await prisma.taskCategory.findMany({ where: { taskId }, select: { category: { select: { name: true } } } }).then((r) => r.map((x) => x.category)));
const merge = (viewer: { id: string; roles: string[] }, body: unknown, id = taskId) => api.post(viewer, `/tasks/${id}/categories/merge`, body);

beforeAll(async () => {
  await prisma.$connect();
  world = await buildCompanyWorld(prisma);
  await prisma.projectMember.updateMany({ where: { projectId: world.projects.PA, userId: world.people.ana }, data: { role: 'MANAGER' } });
  api = await buildCompanyApp(prisma, () => ({ categoryService: createCategoryService({ prisma }) }));
  const make = async (name: string) => data<{ id: string }>(await api.post(world.as.ana, `/projects/${world.projects.PA}/categories`, { name })).id;
  civil = await make('Civil');
  hse = await make('HSE');
  elec = await make('Electrical');
  const column = (await prisma.kanbanColumn.findFirstOrThrow({ where: { projectId: world.projects.PA } })).id;
  taskId = data<{ id: string }>(await api.post(world.as.cat, '/tasks', { title: 'Merge categories', projectId: world.projects.PA, columnId: column, assigneeIds: [world.people.cat], categoryIds: [civil] })).id;
});
afterAll(async () => {
  await api.close();
  await dropCompanyWorld(prisma, world);
  await prisma.$disconnect();
});

describe('POST /tasks/:id/categories/merge (offline)', () => {
  it('merges: I add HSE while someone else added Electrical — both stay', async () => {
    // Someone else, meanwhile.
    expect((await api.put(world.as.ana, `/tasks/${taskId}/categories`, { categoryIds: [civil, elec] })).statusCode).toBe(200);
    const res = await merge(world.as.cat, { add: [hse], remove: [], base: [civil] });
    expect(res.statusCode).toBe(200);
    expect(names(data(res))).toEqual(['Civil', 'Electrical', 'HSE']);
    expect(await onTask()).toEqual(['Civil', 'Electrical', 'HSE']);
  });

  it('the same change sent again changes nothing and is no clash (repeat-safe)', async () => {
    const again = await merge(world.as.cat, { add: [hse], remove: [], base: [civil] });
    expect(again.statusCode).toBe(200);
    expect(await onTask()).toEqual(['Civil', 'Electrical', 'HSE']);
  });

  it('a clash: I remove Electrical, which I never saw (someone else added it) — 409, it stays; the rest goes through', async () => {
    const res = await merge(world.as.cat, { add: [], remove: [elec, civil], base: [civil, hse] });
    expect(res.statusCode).toBe(409);
    const error = (res.json() as { error: { code: string; clashes: Array<{ id: string; mine: string; theirs: string }>; applied: string[] } }).error;
    expect(error.code).toBe('EDIT_CONFLICT');
    expect(error.clashes.map((c) => [c.id, c.mine, c.theirs])).toEqual([[elec, 'remove', 'add']]);
    expect(error.applied).toEqual([civil]);
    expect(await onTask()).toEqual(['Electrical', 'HSE']);
  });

  it('base null (an older queued change): no clash check — exactly add and remove', async () => {
    const res = await merge(world.as.cat, { add: [civil], remove: [elec], base: null });
    expect(res.statusCode).toBe(200);
    expect(await onTask()).toEqual(['Civil', 'HSE']);
  });

  it('refused as PUT /tasks/:id/categories is: someone who can’t see or edit the task, and a category of another project', async () => {
    const putOutsider = await api.put(world.as.ben, `/tasks/${taskId}/categories`, { categoryIds: [civil] });
    const mergeOutsider = await merge(world.as.ben, { add: [elec], remove: [], base: [] });
    expect(mergeOutsider.statusCode).toBe(putOutsider.statusCode);
    expect([403, 404]).toContain(mergeOutsider.statusCode);
    const other = await prisma.projectCategory.create({ data: { projectId: world.projects.PAB, name: 'Elsewhere', nameKey: 'elsewhere-ofcm', color: 'teal', position: 9 } });
    const foreign = await merge(world.as.cat, { add: [other.id], remove: [], base: [] });
    expect(foreign.statusCode).toBe(400);
    expect(await onTask()).toEqual(['Civil', 'HSE']);
  });
});
