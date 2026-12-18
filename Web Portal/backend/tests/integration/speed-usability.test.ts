import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createPrismaLinkedTaskRefs } from '../../src/modules/tasks/prisma-dependency-repository';
import { filterAndSortTasks } from '../../src/modules/tasks/task-filter';
import { isTaskDone } from '../../src/modules/tasks/task-status';
import { shiftDayKey, todayKey } from '../../src/lib/due-date';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Speed (Dec 2026): what the database now narrows for the Dashboard's due-soon list, the Calendar's overdue list and
// the task panel's linked tasks — the same rows the old in-memory rules picked.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'SPD');
const repo = createPrismaTaskRepository(prisma);
const refsOf = createPrismaLinkedTaskRefs(prisma);
const TZ = 'Asia/Muscat';

let owner: { id: string };
let A: Awaited<ReturnType<typeof w.project>>;

beforeAll(async () => {
  await w.clean();
});
afterAll(async () => {
  await w.clean();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await w.clean();
  owner = await w.user();
  A = await w.project(owner.id);
});

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const noon = (key: string) => new Date(`${key}T12:00:00.000Z`);

describe('Dashboard due-soon list: open, dated, not waiting — soonest first, one page', () => {
  it('picks exactly what the Dashboard picked from every task', async () => {
    const today = todayKey(TZ);
    const t = (extra: Record<string, unknown>, col = A.todo.id) => w.task(A.p.id, A.p.code, col, owner.id, extra);
    await t({ title: 'late', dueDate: day(shiftDayKey(today, -3)) });
    await t({ title: 'today', dueDate: day(today), boardDate: noon(today) });
    await t({ title: 'soon', dueDate: day(shiftDayKey(today, 2)) });
    await t({ title: 'no due' });
    await t({ title: 'done column', dueDate: day(today) }, A.done.id);
    await t({ title: 'completed', dueDate: day(today), completedAt: new Date() });
    await t({ title: 'waiting for tomorrow', dueDate: day(shiftDayKey(today, 3)), boardDate: noon(shiftDayKey(today, 1)) });
    await t({ title: 'archived', dueDate: day(today), archivedAt: new Date(), archivedById: owner.id });
    const filter = { projectIds: [A.p.id] };
    // The old way: every task, then the Dashboard's rule in the browser.
    const all = await repo.list(filter);
    const expected = all
      .filter((x) => x.dueDate && !isTaskDone(x) && !(x.boardDate && x.boardDate.toISOString().slice(0, 10) > today))
      .sort((a, b) => a.dueDate!.toISOString().localeCompare(b.dueDate!.toISOString()))
      .map((x) => x.title);
    expect(expected).toEqual(['late', 'today', 'soon']);
    const page = await repo.listPage!({ ...filter, open: true, dated: true, boardDayBefore: day(shiftDayKey(today, 1)) }, { sort: 'dueDate', order: 'asc', skip: 0, take: 12 });
    expect(page.rows.map((x) => x.title)).toEqual(expected);
    expect(page.total).toBe(3);
    expect((await repo.listPage!({ ...filter, open: true, dated: true, boardDayBefore: day(shiftDayKey(today, 1)) }, { sort: 'dueDate', order: 'asc', skip: 0, take: 2 })).rows.map((x) => x.title)).toEqual(['late', 'today']);
  });
});

describe('Overdue: narrowed in the database, the exact rule unchanged', () => {
  it('the narrowed read keeps every overdue task the full read found', async () => {
    const today = todayKey(TZ);
    const t = (extra: Record<string, unknown>, col = A.todo.id) => w.task(A.p.id, A.p.code, col, owner.id, extra);
    await t({ title: 'late day', dueDate: day(shiftDayKey(today, -1)) });
    // An instant late yesterday in company time.
    await t({ title: 'late instant', dueDate: new Date(`${shiftDayKey(today, -1)}T18:30:00.000Z`) });
    await t({ title: 'today', dueDate: day(today) });
    await t({ title: 'waiting approval', dueDate: day(shiftDayKey(today, -5)), approvalRequestedAt: new Date() });
    await t({ title: 'done', dueDate: day(shiftDayKey(today, -5)) }, A.done.id);
    await t({ title: 'completed', dueDate: day(shiftDayKey(today, -5)), completedAt: new Date() });
    await t({ title: 'future', dueDate: day(shiftDayKey(today, 9)) });
    const filter = { projectIds: [A.p.id] };
    const criteria = { overdue: true, timeZone: TZ };
    const before = filterAndSortTasks(await repo.list(filter), criteria).map((x) => x.title).sort();
    const narrowed = await repo.list({ ...filter, open: true, notAwaitingApproval: true, dueBefore: day(shiftDayKey(today, 2)) });
    expect(narrowed.map((x) => x.title).sort()).toEqual(['late day', 'late instant', 'today']);
    expect(filterAndSortTasks(narrowed, criteria).map((x) => x.title).sort()).toEqual(before);
    expect(before).toEqual(['late day', 'late instant']);
  });

  // Review fix (Dec 2026): the Calendar's capped overdue read leaves out archived projects, as the Calendar does.
  it('notInArchivedProject leaves out the tasks of archived projects only', async () => {
    const today = todayKey(TZ);
    const B = await w.project(owner.id);
    await prisma.project.update({ where: { id: B.p.id }, data: { status: 'ARCHIVED' } });
    await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'live late', dueDate: day(shiftDayKey(today, -2)) });
    await w.task(B.p.id, B.p.code, B.todo.id, owner.id, { title: 'archived project late', dueDate: day(shiftDayKey(today, -2)) });
    const filter = { projectIds: [A.p.id, B.p.id], open: true, notAwaitingApproval: true };
    expect((await repo.list(filter)).map((x) => x.title).sort()).toEqual(['archived project late', 'live late']);
    expect((await repo.list({ ...filter, notInArchivedProject: true })).map((x) => x.title)).toEqual(['live late']);
    const page = await repo.listPage!({ ...filter, notInArchivedProject: true }, { sort: 'priority', order: 'desc', skip: 0, take: 5 });
    expect(page.total).toBe(1);
  });
});

describe('Task panel: linked tasks named by id', () => {
  it('key, title, status name and stage; done and archived marked; a deleted one left out', async () => {
    const a = await w.task(A.p.id, A.p.code, A.doing.id, owner.id, { title: 'Pour the slab' });
    const b = await w.task(A.p.id, A.p.code, A.done.id, owner.id, { title: 'Order steel', completedAt: new Date() });
    const c = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'Old', archivedAt: new Date(), archivedById: owner.id });
    const d = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'Binned', deletedAt: new Date() });
    const refs = await refsOf([a.id, b.id, c.id, d.id]);
    const byId = new Map(refs.map((r) => [r.id, r]));
    expect(byId.get(a.id)).toEqual({ id: a.id, key: a.key, title: 'Pour the slab', statusName: 'In progress', statusCategory: 'IN_PROGRESS', done: false, archived: false });
    expect(byId.get(b.id)).toMatchObject({ statusCategory: 'DONE', done: true });
    expect(byId.get(c.id)).toMatchObject({ archived: true, done: false });
    expect(byId.has(d.id)).toBe(false);
    expect(await refsOf([])).toEqual([]);
  });
});
