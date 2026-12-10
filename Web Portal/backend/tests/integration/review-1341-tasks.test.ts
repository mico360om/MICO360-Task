import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createPrismaRecurrencePort } from '../../src/modules/tasks/prisma-recurrence-port';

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
});
