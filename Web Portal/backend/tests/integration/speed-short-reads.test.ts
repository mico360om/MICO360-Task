import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { filterAndSortTasks, sortLike } from '../../src/modules/tasks/task-filter';
import { calendarRows, summaryRows } from '../../src/modules/tasks/task-summary-view';
import { isOverdue, shiftDayKey, todayKey } from '../../src/lib/due-date';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.51.1 (speed): the Overdue list's page and the Calendar's "starting" window are now judged on a short read
// (listLite) and the summary/calendar lists read without descriptions. Each must give exactly what the full read gave.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'SSR');
const repo = createPrismaTaskRepository(prisma);
const TZ = 'Asia/Muscat';
const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

let owner: { id: string };
let other: { id: string };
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
  other = await w.user();
  A = await w.project(owner.id, [other.id]);
  const today = todayKey(TZ);
  const t = async (extra: Record<string, unknown>, who: string[] = [], col = A.todo.id) => {
    const task = await w.task(A.p.id, A.p.code, col, owner.id, extra);
    for (const userId of who) await prisma.taskAssignee.create({ data: { taskId: task.id, userId } });
    return task;
  };
  // Ties on purpose (same due day, same priority) so the order rules are exercised.
  await t({ title: 'late high', priority: 'HIGH', dueDate: day(shiftDayKey(today, -5)), description: 'long words' }, [owner.id]);
  await t({ title: 'late low', priority: 'LOW', dueDate: day(shiftDayKey(today, -5)), position: 3 }, [other.id, owner.id]);
  await t({ title: 'late normal', dueDate: day(shiftDayKey(today, -1)), position: 1 });
  await t({ title: 'late urgent', priority: 'URGENT', dueDate: day(shiftDayKey(today, -9)), startDate: day(shiftDayKey(today, -12)) }, [other.id]);
  await t({ title: 'due today', dueDate: day(today) }, [owner.id]);
  await t({ title: 'later', dueDate: day(shiftDayKey(today, 4)), description: 'notes' });
  await t({ title: 'no date' });
  await t({ title: 'late but done', dueDate: day(shiftDayKey(today, -3)) }, [owner.id], A.done.id);
});

describe('short task reads give what the full read gave', () => {
  it('listLite: the same tasks, in the same order, with the same dates and assignees', async () => {
    const filter = { projectIds: [A.p.id] };
    const full = await repo.list(filter);
    const lite = await repo.listLite!(filter);
    expect(lite.map((t) => t.id)).toEqual(full.map((t) => t.id));
    for (const [i, l] of lite.entries()) {
      const f = full[i]!;
      expect({ ...l, assigneeIds: [...l.assigneeIds].sort() }).toEqual({
        id: f.id, projectId: f.projectId, priority: f.priority, position: f.position, createdAt: f.createdAt, updatedAt: f.updatedAt,
        startDate: f.startDate, dueDate: f.dueDate, assigneeIds: (f.assignees ?? []).map((a) => a.id).sort(),
      });
    }
  });

  it('the summary and calendar answers from the short read equal those from the full read', async () => {
    const filter = { projectIds: [A.p.id] };
    const full = await repo.list(filter);
    const short = await repo.list(filter, { shape: 'summary' });
    expect(full.some((t) => t.description)).toBe(true);
    expect(short.every((t) => t.description === null)).toBe(true);
    expect(summaryRows(short)).toEqual(summaryRows(full));
    expect(calendarRows(short)).toEqual(calendarRows(full));
  });

  it('an Overdue page from the short read equals the same page of the full list, for every sort', async () => {
    const filter = { projectIds: [A.p.id] };
    const now = new Date();
    const full = await repo.list(filter);
    const lite = await repo.listLite!(filter);
    for (const sort of [undefined, 'dueDate', 'priority', 'createdAt', 'updatedAt', 'position'] as const) {
      for (const order of ['asc', 'desc'] as const) {
        const expected = filterAndSortTasks(full, { overdue: true, timeZone: TZ, now, ...(sort ? { sort, order } : {}) }).map((t) => t.id);
        const late = lite.filter((t) => isOverdue(t.dueDate, TZ, now));
        const ids = (sort ? sortLike(late, sort, order) : late).map((t) => t.id);
        // The short read cannot see the column: the page keeps only what the full rule keeps (done tasks drop out after).
        const kept = new Set(expected);
        expect(ids.filter((id) => kept.has(id)), `${sort ?? 'none'} ${order}`).toEqual(expected);
        expect(expected.length).toBe(4);
      }
    }
  });
});
