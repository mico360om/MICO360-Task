import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createStars, STAR_LIMIT, type StarViewer } from '../../src/modules/stars/stars';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createPrismaDataExporter } from '../../src/modules/users/data-export';
import { NotFoundError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Starred items (21 Dec 2026): each person's own stars — once per thing, private, hidden (not deleted) while the
// person can't see it, archived, in the Recycle Bin or merged away, company pick, search, paging, the filter.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'STR');

const companyOf = new Map<string, string>();
async function accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null> {
  if (roles.includes('ADMIN') && !pick) return null;
  const rows = await prisma.project.findMany({
    where: { code: { startsWith: 'STR' }, deletedAt: null, ...(roles.includes('ADMIN') ? {} : { OR: [{ ownerId: userId }, { members: { some: { userId } } }] }) },
    select: { id: true },
  });
  return rows.map((r) => r.id).filter((id) => !pick || companyOf.get(id) === pick);
}
const canViewProject = async (userId: string, roles: string[], projectId: string) => {
  const ids = await accessibleProjectIds(userId, roles, null);
  return !ids || ids.includes(projectId);
};
const canViewTask = async (userId: string, roles: string[], taskId: string) => {
  const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
  return !!t && canViewProject(userId, roles, t.projectId);
};
const told: { userId: string; kind: string }[] = [];
/** "Show my projects only": a list (a named pick) that isn't the person's own then reaches none of the projects. */
let myProjectsOnly = false;
const scoped = (userId: string, roles: string[], pick?: string | null) => (myProjectsOnly && pick !== undefined ? Promise.resolve([]) : accessibleProjectIds(userId, roles, pick));
const svc = createStars({ prisma, accessibleProjectIds: scoped, ownProjectIds: accessibleProjectIds, canViewProject, canViewTask, onChanged: (userId, c) => told.push({ userId, kind: c.kind }) });

let A: StarViewer;
let B: StarViewer;
let owner: { id: string };
let p1: Awaited<ReturnType<typeof w.project>>;
let p2: Awaited<ReturnType<typeof w.project>>;
let p3: Awaited<ReturnType<typeof w.project>>;
let t1: { id: string; key: string };
let t2: { id: string; key: string };
let t3: { id: string; key: string };

const noStars = async () => {
  await prisma.taskStar.deleteMany({ where: { user: { email: { endsWith: '@str.test' } } } });
  await prisma.projectStar.deleteMany({ where: { user: { email: { endsWith: '@str.test' } } } });
};
beforeAll(async () => {
  await w.clean();
});
afterAll(async () => {
  await noStars();
  await w.clean();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await noStars();
  await w.clean();
  told.length = 0;
  const ua = await w.user();
  const ub = await w.user();
  owner = await w.user();
  A = { id: ua.id, roles: ['EMPLOYEE'] };
  B = { id: ub.id, roles: ['EMPLOYEE'] };
  p1 = await w.project(owner.id, [ua.id, ub.id]);
  p2 = await w.project(owner.id, []);
  p3 = await w.project(owner.id, [ua.id]);
  companyOf.clear();
  companyOf.set(p1.p.id, 'contoso').set(p2.p.id, 'contoso').set(p3.p.id, 'fabrikam');
  t1 = await w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id, { title: 'Send the as-built diagram' });
  t2 = await w.task(p2.p.id, p2.p.code, p2.todo.id, owner.id, { title: 'Hidden from A' });
  t3 = await w.task(p3.p.id, p3.p.code, p3.todo.id, owner.id, { title: 'مراجعة المخطط' });
});
const pause = () => new Promise((r) => setTimeout(r, 5));
const merge = (from: string, into: string) => prisma.task.update({ where: { id: from }, data: { mergedIntoId: into, mergedAt: new Date(), deletedAt: new Date() } });
const undo = (id: string) => prisma.task.update({ where: { id }, data: { mergedIntoId: null, mergedAt: null, deletedAt: null } });

describe('starring', () => {
  it('stars once, also when two requests race, and unstars again and again', async () => {
    await svc.star(A, 'task', t1.id);
    await svc.star(A, 'task', t1.id);
    await Promise.all([svc.star(A, 'project', p1.p.id), svc.star(A, 'project', p1.p.id)]);
    expect(await svc.ids(A)).toEqual({ projects: [p1.p.id], tasks: [t1.id] });
    await svc.unstar(A, 'task', t1.id);
    await svc.unstar(A, 'task', t1.id);
    await svc.unstar(A, 'project', p1.p.id);
    expect(await svc.ids(A)).toEqual({ projects: [], tasks: [] });
  });

  it('is each person’s own, and tells only that person’s pages', async () => {
    await svc.star(A, 'task', t1.id);
    await svc.star(B, 'project', p1.p.id);
    expect(await svc.ids(A)).toEqual({ projects: [], tasks: [t1.id] });
    expect(await svc.ids(B)).toEqual({ projects: [p1.p.id], tasks: [] });
    expect(told).toEqual([{ userId: A.id, kind: 'task' }, { userId: B.id, kind: 'project' }]);
    // B unstarring what only A starred changes nothing for A.
    await svc.unstar(B, 'task', t1.id);
    expect((await svc.ids(A)).tasks).toEqual([t1.id]);
  });

  it('answers the same for a thing that isn’t there and one the person can’t open, and saves nothing', async () => {
    const say = async (kind: 'task' | 'project', id: string) => svc.star(A, kind, id).then(() => 'saved', (e: Error) => [e instanceof NotFoundError, e.message]);
    expect(await say('task', t2.id)).toEqual(await say('task', 'nope'));
    expect(await say('project', p2.p.id)).toEqual(await say('project', 'nope'));
    expect(await say('task', t2.id)).toEqual([true, 'That task is not available.']);
    expect(await prisma.taskStar.count({ where: { userId: A.id } })).toBe(0);
    await expect(svc.unstar(A, 'task', t2.id)).resolves.toBeUndefined();
    await expect(svc.unstar(A, 'task', 'nope')).resolves.toBeUndefined();
  });

  it('changes nothing on the task: its updated time, its order, its activity', async () => {
    const before = await prisma.task.findUniqueOrThrow({ where: { id: t1.id } });
    const project = await prisma.project.findUniqueOrThrow({ where: { id: p1.p.id } });
    await svc.star(A, 'task', t1.id);
    await svc.star(A, 'project', p1.p.id);
    await svc.unstar(A, 'task', t1.id);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: t1.id } })).toEqual(before);
    expect(await prisma.project.findUniqueOrThrow({ where: { id: p1.p.id } })).toEqual(project);
    expect(await prisma.activity.count({ where: { OR: [{ taskId: t1.id }, { projectId: p1.p.id }] } })).toBe(0);
  });

  it(`keeps at most ${STAR_LIMIT} starred tasks, said plainly`, async () => {
    await prisma.task.createMany({ data: Array.from({ length: STAR_LIMIT }, (_, i) => ({ key: `${p1.p.code}-9${i}`, title: `Bulk ${i}`, projectId: p1.p.id, columnId: p1.todo.id, createdById: owner.id })) });
    const many = await prisma.task.findMany({ where: { projectId: p1.p.id, title: { startsWith: 'Bulk' } }, select: { id: true } });
    await prisma.taskStar.createMany({ data: many.map((t) => ({ userId: A.id, taskId: t.id })) });
    await expect(svc.star(A, 'task', t1.id)).rejects.toMatchObject({ code: 'STAR_LIMIT', message: expect.stringContaining('1,000 starred tasks') });
    // Starring one already starred is still fine, and the ids come in one read.
    await expect(svc.star(A, 'task', many[0]!.id)).resolves.toBeUndefined();
    expect((await svc.ids(A)).tasks).toHaveLength(STAR_LIMIT);
  });
});

describe('what the person can’t see now', () => {
  it('lost access: hidden and not counted; back with the access', async () => {
    await svc.star(A, 'task', t3.id);
    await svc.star(A, 'project', p3.p.id);
    await prisma.projectMember.deleteMany({ where: { projectId: p3.p.id, userId: A.id } });
    expect(await svc.ids(A)).toEqual({ projects: [], tasks: [] });
    expect((await svc.list(A, { type: 'task' })).counts).toEqual({ projects: 0, tasks: 0 });
    await prisma.projectMember.create({ data: { projectId: p3.p.id, userId: A.id } });
    expect(await svc.ids(A)).toEqual({ projects: [p3.p.id], tasks: [t3.id] });
  });

  it('archived or in the Recycle Bin: hidden, returns with it; erased: gone', async () => {
    await svc.star(A, 'task', t1.id);
    await svc.star(A, 'project', p1.p.id);
    await prisma.task.update({ where: { id: t1.id }, data: { archivedAt: new Date() } });
    expect((await svc.ids(A)).tasks).toEqual([]);
    await expect(svc.star(A, 'task', t1.id)).rejects.toThrow('That task is not available.');
    await prisma.task.update({ where: { id: t1.id }, data: { archivedAt: null, deletedAt: new Date() } });
    expect((await svc.ids(A)).tasks).toEqual([]);
    await prisma.task.update({ where: { id: t1.id }, data: { deletedAt: null } });
    expect((await svc.ids(A)).tasks).toEqual([t1.id]);
    // The project archived: it and its tasks.
    await prisma.project.update({ where: { id: p1.p.id }, data: { status: 'ARCHIVED' } });
    expect(await svc.ids(A)).toEqual({ projects: [], tasks: [] });
    // An administrator's stars follow a project in the Recycle Bin too.
    const admin = { id: (await w.user(true)).id, roles: ['ADMIN'] };
    await prisma.project.update({ where: { id: p1.p.id }, data: { status: 'ACTIVE' } });
    await svc.star(admin, 'task', t1.id);
    await prisma.project.update({ where: { id: p1.p.id }, data: { deletedAt: new Date() } });
    expect(await svc.ids(admin)).toEqual({ projects: [], tasks: [] });
    await prisma.project.update({ where: { id: p1.p.id }, data: { deletedAt: null } });
    await prisma.task.delete({ where: { id: t1.id } });
    expect(await prisma.taskStar.count({ where: { taskId: t1.id } })).toBe(0);
  });

  it('an archived company’s project keeps its stars in sight, marked as can’t be changed', async () => {
    const admin = { id: (await w.user(true)).id, roles: ['ADMIN'] };
    const company = await prisma.company.create({ data: { name: `Fabrikam STR ${Date.now()}`, code: `S${Date.now().toString(36).slice(-7).toUpperCase()}` } });
    try {
      await prisma.projectCompany.create({ data: { projectId: p1.p.id, companyId: company.id } });
      await svc.star(admin, 'project', p1.p.id);
      await svc.star(admin, 'task', t1.id);
      await prisma.company.update({ where: { id: company.id }, data: { status: 'ARCHIVED' } });
      expect(await svc.ids(admin)).toEqual({ projects: [p1.p.id], tasks: [t1.id] });
      expect((await svc.list(admin, { type: 'task' })).items[0]).toMatchObject({ id: t1.id, locked: true });
    } finally {
      await prisma.projectCompany.deleteMany({ where: { companyId: company.id } });
      await prisma.company.delete({ where: { id: company.id } });
    }
  });
});

describe('merged tasks', () => {
  it('one starred: the star follows to the main task, and back when the merge is undone', async () => {
    const main = await w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id, { title: 'Main pump check' });
    await svc.star(A, 'task', t1.id);
    await merge(t1.id, main.id);
    expect((await svc.ids(A)).tasks).toEqual([main.id]);
    expect((await svc.list(A, { type: 'task' })).items.map((r) => r.id)).toEqual([main.id]);
    await svc.star(A, 'task', main.id); // already starred: no second row
    expect(await prisma.taskStar.count({ where: { userId: A.id } })).toBe(1);
    await undo(t1.id);
    expect((await svc.ids(A)).tasks).toEqual([t1.id]);
  });

  it('both starred: listed once, and both again after Undo; unstarring the main task clears both', async () => {
    const main = await w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id, { title: 'Main pump check' });
    await svc.star(A, 'task', main.id);
    await pause();
    await svc.star(A, 'task', t1.id);
    await merge(t1.id, main.id);
    expect(await svc.ids(A)).toEqual({ projects: [], tasks: [main.id] });
    expect((await svc.list(A, { type: 'task' })).counts.tasks).toBe(1);
    await undo(t1.id);
    expect((await svc.ids(A)).tasks.sort()).toEqual([main.id, t1.id].sort());
    await merge(t1.id, main.id);
    await svc.unstar(A, 'task', main.id);
    expect((await svc.ids(A)).tasks).toEqual([]);
    await undo(t1.id);
    expect((await svc.ids(A)).tasks).toEqual([]);
  });

  it('a main task merged again: the star follows along', async () => {
    const mid = await w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id);
    const last = await w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id);
    await svc.star(A, 'task', t1.id);
    await merge(t1.id, mid.id);
    await merge(mid.id, last.id);
    expect((await svc.ids(A)).tasks).toEqual([last.id]);
  });
});

describe('the Starred page', () => {
  it('newest star first, both counts, the picked company only', async () => {
    await svc.star(A, 'task', t1.id);
    await pause();
    await svc.star(A, 'task', t3.id);
    await svc.star(A, 'project', p1.p.id);
    const all = await svc.list(A, { type: 'task' });
    expect(all.items.map((r) => r.id)).toEqual([t3.id, t1.id]);
    expect(all.counts).toEqual({ projects: 1, tasks: 2 });
    expect(all.otherCompanies).toBe(0);
    const picked = await svc.list(A, { type: 'task', pick: 'contoso' });
    expect(picked.items.map((r) => r.id)).toEqual([t1.id]);
    expect(picked.counts).toEqual({ projects: 1, tasks: 1 });
    expect(picked.otherCompanies).toBe(1);
    // The ids aren't narrowed by the pick: a task opened by its link shows its star.
    expect((await svc.ids(A)).tasks).toHaveLength(2);
  });

  it('an administrator with "Show my projects only" still finds every star on the page', async () => {
    const admin = { id: (await w.user(true)).id, roles: ['ADMIN'] };
    const { p } = await w.project(admin.id);
    await svc.star(admin, 'project', p.id);
    myProjectsOnly = true;
    try {
      const page = await svc.list(admin, { type: 'project' });
      expect(page.items.map((x) => x.id)).toEqual([p.id]);
      expect(page).toMatchObject({ total: 1, otherCompanies: 0 });
    } finally {
      myProjectsOnly = false;
    }
  });

  it('searches number, title, project (Arabic too); the counts stay those of the whole list', async () => {
    await svc.star(A, 'task', t1.id);
    await svc.star(A, 'task', t3.id);
    await svc.star(A, 'project', p3.p.id);
    expect((await svc.list(A, { type: 'task', q: 'AS-BUILT' })).items.map((r) => r.id)).toEqual([t1.id]);
    expect((await svc.list(A, { type: 'task', q: 'المخطط' })).items.map((r) => r.id)).toEqual([t3.id]);
    expect((await svc.list(A, { type: 'task', q: t1.key })).total).toBe(1);
    const none = await svc.list(A, { type: 'project', q: 'zzz' });
    expect(none).toMatchObject({ items: [], total: 0, counts: { projects: 1, tasks: 2 } });
  });

  it('pages 50 at a time without losing or repeating one', async () => {
    await prisma.task.createMany({ data: Array.from({ length: 120 }, (_, i) => ({ key: `${p1.p.code}-8${i}`, title: `Row ${i}`, projectId: p1.p.id, columnId: p1.todo.id, createdById: owner.id })) });
    const rows = await prisma.task.findMany({ where: { projectId: p1.p.id, title: { startsWith: 'Row' } }, select: { id: true } });
    await prisma.taskStar.createMany({ data: rows.map((t) => ({ userId: A.id, taskId: t.id })) });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < 5; n++) {
      const page = await svc.list(A, { type: 'task', cursor });
      seen.push(...page.items.map((r) => r.id));
      expect(page.total).toBe(120);
      if (!page.nextCursor) break;
      // An unstar between two pages must not skip a row.
      if (n === 0) await svc.unstar(A, 'task', page.items[0]!.id).then(() => prisma.taskStar.create({ data: { userId: A.id, taskId: page.items[0]!.id } }));
      cursor = page.nextCursor;
    }
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
  });
});

describe('the filter in the task list', () => {
  it('ids narrow the list, its page and its total in the database', async () => {
    const repo = createPrismaTaskRepository(prisma);
    const more = await Promise.all(Array.from({ length: 5 }, () => w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id)));
    const ids = [t1.id, more[2]!.id, more[4]!.id];
    expect((await repo.list({ projectId: p1.p.id, ids })).map((t) => t.id).sort()).toEqual([...ids].sort());
    const page = await repo.listPage!({ projectId: p1.p.id, ids }, { sort: 'createdAt', order: 'desc', skip: 0, take: 2 });
    expect(page.total).toBe(3);
    expect(page.rows).toHaveLength(2);
    expect(await repo.list({ projectId: p1.p.id, ids: [] })).toEqual([]);
  });
});

it('“Download my data” holds the person’s own stars only', async () => {
  await svc.star(A, 'task', t1.id);
  await svc.star(A, 'project', p3.p.id);
  await svc.star(B, 'project', p1.p.id);
  const data = (await createPrismaDataExporter(prisma)(A.id))!;
  expect(data.starredTasks).toMatchObject([{ task: { key: t1.key } }]);
  expect(data.starredProjects).toMatchObject([{ project: { code: p3.p.code } }]);
});
