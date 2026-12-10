import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createPrismaRecurrencePort } from '../../src/modules/tasks/prisma-recurrence-port';
import { filterAndSortTasks } from '../../src/modules/tasks/task-filter';
import { createCategoryService } from '../../src/modules/categories/category-service';
import { createBookmarks } from '../../src/modules/bookmarks/bookmarks';
import { createActivityService } from '../../src/modules/activity/activity-service';
import { createPrismaActivityRepository } from '../../src/modules/activity/prisma-activity-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.34.1 (review 7 Dec 2026): the tasks lane's database fixes — one block per review row.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RVT');
const repo = createPrismaTaskRepository(prisma);

let owner: { id: string };
let A: Awaited<ReturnType<typeof w.project>>;
let B: Awaited<ReturnType<typeof w.project>>;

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
  B = await w.project(owner.id);
});

describe('row 48: a board card counts live comments only', () => {
  it('a deleted comment is not counted', async () => {
    const t = await w.task(A.p.id, A.p.code, A.todo.id, owner.id);
    await prisma.comment.create({ data: { taskId: t.id, userId: owner.id, body: 'Kept' } });
    await prisma.comment.create({ data: { taskId: t.id, userId: owner.id, body: 'Deleted', deletedAt: new Date() } });
    const [row] = await repo.list({ projectId: A.p.id });
    expect(row!.counts?.comments).toBe(1);
  });
});

describe('row 5: "entire series" stays in the task’s own project', () => {
  it('an edit or a delete of the series leaves a copy moved to another project alone', async () => {
    const rule = { freq: 'WEEKLY', interval: 1 };
    const head = await w.task(A.p.id, A.p.code, A.done.id, owner.id, { title: 'Weekly walk-round', completedAt: new Date() });
    const here = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'Weekly walk-round', recurrenceParentId: head.id });
    const moved = await w.task(B.p.id, B.p.code, B.todo.id, owner.id, { title: 'Weekly walk-round', recurrenceParentId: head.id, recurrenceRule: rule });
    await repo.updateSeries(head.id, { title: 'Renamed' }, { projectId: A.p.id });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: here.id } })).title).toBe('Renamed');
    expect((await prisma.task.findUniqueOrThrow({ where: { id: moved.id } })).title).toBe('Weekly walk-round');
    const gone = await repo.softDeleteSeries(head.id, { by: owner.id, at: new Date(), expiresAt: new Date(), batchId: 'rvt-series' }, { projectId: A.p.id });
    expect((gone ?? []).sort()).toEqual([head.id, here.id].sort());
    expect((await prisma.task.findUniqueOrThrow({ where: { id: moved.id } })).deletedAt).toBeNull();
  });
});

describe('row 53: a task merged into another still uses its categories', () => {
  it('a category only a merged task has can’t be deleted (Undo merge brings the task back with it)', async () => {
    const cats = createCategoryService({ prisma });
    const civil = await prisma.projectCategory.create({ data: { projectId: A.p.id, name: 'Civil', nameKey: 'civil', color: 'teal', createdById: owner.id } as never });
    const main = await w.task(A.p.id, A.p.code, A.todo.id, owner.id);
    const merged = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { mergedIntoId: main.id, mergedAt: new Date(), deletedAt: new Date() });
    await prisma.taskCategory.create({ data: { taskId: merged.id, categoryId: civil.id } });
    try {
      await expect(cats.remove(civil.id)).rejects.toMatchObject({ code: 'CATEGORY_IN_USE' });
      expect(await prisma.taskCategory.count({ where: { taskId: merged.id } })).toBe(1);
      expect((await cats.list(A.p.id, { usage: true })).categories[0]!.taskCount).toBe(1);
    } finally {
      await prisma.taskCategory.deleteMany({ where: { categoryId: civil.id } });
      await prisma.projectCategory.deleteMany({ where: { id: civil.id } });
    }
  });
});

describe('rows 51 and 54: bookmarks', () => {
  let member: { id: string };
  const viewer = () => ({ id: member.id, roles: ['EMPLOYEE'] });
  const access = async (userId: string): Promise<string[]> =>
    (await prisma.project.findMany({ where: { code: { startsWith: 'RVT' }, OR: [{ ownerId: userId }, { members: { some: { userId } } }] }, select: { id: true } })).map((p) => p.id);
  const marks = createBookmarks({
    prisma,
    accessibleProjectIds: (userId) => access(userId),
    canViewTask: async (userId, _roles, taskId) => {
      const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
      return !!t && (await access(userId)).includes(t.projectId);
    },
  });
  beforeEach(async () => {
    member = await w.user();
    await prisma.projectMember.create({ data: { projectId: A.p.id, userId: member.id } });
  });

  it('row 51: a bookmarked task merged into another shows as the main task (and comes back when the merge is undone)', async () => {
    const main = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'Main pump check' });
    const other = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'Old pump check' });
    const made = await marks.create(viewer(), { taskId: other.id, note: 'Ask about the seal' });
    await prisma.task.update({ where: { id: other.id }, data: { mergedIntoId: main.id, mergedAt: new Date(), deletedAt: new Date() } });
    const page = await marks.list(viewer(), {});
    expect(page.items.map((r) => [r.id, r.task.id, r.note])).toEqual([[made.row.id, main.id, 'Ask about the seal']]);
    expect((await marks.idsForTask(viewer(), main.id)).task).toBe(made.row.id);
    // Undo merge: the bookmark is the old task's again.
    await prisma.task.update({ where: { id: other.id }, data: { mergedIntoId: null, mergedAt: null, deletedAt: null } });
    expect((await marks.list(viewer(), {})).items.map((r) => r.task.id)).toEqual([other.id]);
  });

  it('row 51: with the main task bookmarked too, it is listed once', async () => {
    const main = await w.task(A.p.id, A.p.code, A.todo.id, owner.id);
    const other = await w.task(A.p.id, A.p.code, A.todo.id, owner.id);
    const own = await marks.create(viewer(), { taskId: main.id });
    await marks.create(viewer(), { taskId: other.id });
    await prisma.task.update({ where: { id: other.id }, data: { mergedIntoId: main.id, mergedAt: new Date(), deletedAt: new Date() } });
    expect((await marks.list(viewer(), {})).items.map((r) => r.id)).toEqual([own.row.id]);
    expect((await marks.idsForTask(viewer(), main.id)).task).toBe(own.row.id);
  });

  it('row 54: editing the note of a bookmark on a task the person can no longer see shows nothing of it', async () => {
    const t = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { title: 'Budget for Fabrikam' });
    const made = await marks.create(viewer(), { taskId: t.id, note: 'before' });
    await prisma.projectMember.deleteMany({ where: { projectId: A.p.id, userId: member.id } });
    await expect(marks.setNote(viewer(), made.row.id, 'after')).rejects.toMatchObject({ status: 404 });
    expect((await prisma.bookmark.findUniqueOrThrow({ where: { id: made.row.id } })).note).toBe('before');
  });
});

describe('row 50: a task’s whole history can be read, a page at a time', () => {
  it('"Show older" carries on after the newest 100 lines, never skipping or repeating one (ties on time too)', async () => {
    const t = await w.task(A.p.id, A.p.code, A.todo.id, owner.id);
    const base = Date.parse('2026-11-01T08:00:00.000Z');
    // 105 lines: CREATED first, then pairs written in the same millisecond.
    await prisma.activity.createMany({
      data: Array.from({ length: 105 }, (_, i) => ({ taskId: t.id, projectId: A.p.id, userId: owner.id, action: i === 0 ? 'CREATED' : 'UPDATED', createdAt: new Date(base + Math.ceil(i / 2) * 1000) })),
    });
    const svc = createActivityService({ activities: createPrismaActivityRepository(prisma) });
    const first = await svc.pageForTask(t.id);
    expect(first.rows).toHaveLength(100);
    expect(first.next).toBe(first.rows[99]!.id);
    const older = await svc.pageForTask(t.id, first.next);
    expect(older.rows).toHaveLength(5);
    expect(older.next).toBeNull();
    const all = [...first.rows, ...older.rows];
    expect(new Set(all.map((r) => r.id)).size).toBe(105);
    expect(all[104]!.action).toBe('CREATED');
    for (let i = 1; i < all.length; i++) expect(all[i]!.createdAt.getTime()).toBeLessThanOrEqual(all[i - 1]!.createdAt.getTime());
    // A line of another task is no place to start from.
    const other = await w.task(A.p.id, A.p.code, A.todo.id, owner.id);
    expect((await svc.pageForTask(other.id, first.next)).rows).toEqual([]);
  });
});

describe('row 18: a page of the plain list is sorted and cut in the database', () => {
  it('gives exactly the rows, order and total the in-memory sort gave — every sort, both ways, ties and missing due dates', async () => {
    const day = (d: number | null) => (d === null ? null : new Date(Date.UTC(2026, 11, d)));
    const specs: Array<[number | null, 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT', number]> = [
      [5, 'HIGH', 0], [null, 'LOW', 0], [5, 'URGENT', 1], [2, 'NORMAL', 1], [null, 'HIGH', 2], [9, 'LOW', 0],
      [2, 'NORMAL', 0], [7, 'URGENT', 3], [null, 'NORMAL', 1], [1, 'HIGH', 2], [9, 'NORMAL', 2], [3, 'LOW', 1],
    ];
    const t0 = Date.parse('2026-11-20T08:00:00.000Z');
    for (const [i, [due, priority, position]] of specs.entries()) {
      // Some made in the same second (a tie on createdAt as well as on position).
      await w.task(A.p.id, A.p.code, A.todo.id, owner.id, { dueDate: day(due), priority, position, createdAt: new Date(t0 + Math.floor(i / 2) * 1000), archivedAt: i % 4 === 0 ? new Date(t0 + (12 - i) * 60_000) : null });
    }
    const filter = { projectIds: [A.p.id, B.p.id] };
    const all = await repo.list(filter);
    for (const sort of [undefined, 'createdAt', 'updatedAt', 'position', 'dueDate', 'priority'] as const) {
      for (const order of ['asc', 'desc'] as const) {
        const expected = filterAndSortTasks(all, { sort, order }).map((t) => t.id);
        for (const [skip, take] of [[0, 4], [3, 5], [8, undefined]] as const) {
          const page = await repo.listPage!(filter, { sort, order, skip, take });
          expect(page.total).toBe(expected.length);
          expect(page.rows.map((t) => t.id), `${sort} ${order} ${skip}`).toEqual(expected.slice(skip, take === undefined ? undefined : skip + take));
        }
      }
    }
    // A project's "Archived tasks": newest archived first.
    const archived = await repo.list({ projectId: A.p.id, archived: 'only' });
    const newestFirst = [...archived].sort((a, b) => (b.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0)).map((t) => t.id);
    expect((await repo.listPage!({ projectId: A.p.id, archived: 'only' }, { sort: 'archivedAt', skip: 1, take: 2 })).rows.map((t) => t.id)).toEqual(newestFirst.slice(1, 3));
  });
});

describe('row 47: archiving the newest copy pauses its repeat', () => {
  it('no copies are made on schedule while it is archived; unarchived, it carries on', async () => {
    const head = await w.task(A.p.id, A.p.code, A.todo.id, owner.id, {
      title: 'Weekly deck check',
      dueDate: new Date('2026-03-02T00:00:00.000Z'),
      recurrenceRule: { freq: 'WEEKLY', interval: 1, createNext: 'ON_SCHEDULE' },
      archivedAt: new Date(),
      archivedById: owner.id,
    });
    const port = createPrismaRecurrencePort(prisma, { timeZone: 'Asia/Muscat' });
    expect((await port.listSeriesHeads()).map((h) => h.id)).not.toContain(head.id);
    await prisma.task.update({ where: { id: head.id }, data: { archivedAt: null, archivedById: null } });
    expect((await port.listSeriesHeads()).map((h) => h.id)).toContain(head.id);
  });

  // 1.34.1 (final review, 10 Dec 2026): the repair sweep follows the same pause — an archived Done copy that
  // carries the repeat (on completion) is not "repaired" with a new copy while it is archived.
  it('a finished copy that is archived is not repaired; unarchived, it is', async () => {
    const since = new Date(Date.now() - 24 * 3600_000);
    const head = await w.task(A.p.id, A.p.code, A.done.id, owner.id, {
      title: 'Weekly deck check',
      dueDate: new Date('2026-03-02T00:00:00.000Z'),
      completedAt: new Date(),
      recurrenceRule: { freq: 'WEEKLY', interval: 1, createNext: 'ON_COMPLETE' },
      archivedAt: new Date(),
      archivedById: owner.id,
    });
    const port = createPrismaRecurrencePort(prisma, { timeZone: 'Asia/Muscat' });
    expect((await port.listMissedCopies!(since)).map((h) => h.id)).not.toContain(head.id);
    await prisma.task.update({ where: { id: head.id }, data: { archivedAt: null, archivedById: null } });
    expect((await port.listMissedCopies!(since)).map((h) => h.id)).toContain(head.id);
  });
});
