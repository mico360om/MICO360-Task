import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createPrismaEarlierTasks, createPrismaReadyPorts } from '../../src/modules/tasks/prisma-earlier-tasks';
import { createReadyToStart, READY_NOTICE } from '../../src/modules/tasks/ready-to-start';
import { createPrismaTaskArchiveStore } from '../../src/modules/tasks/prisma-task-archive-store';
import { batch4aWorld } from './batch4a-helpers';
import { testPrisma } from './test-prisma';

// Task dependencies (owner, 18 Dec 2026, warn only), in the database (MySQL 8 and MariaDB 11.8): which earlier tasks
// still hold a task back (not Done, not archived, not in the Recycle Bin), the list rows' "Waiting on N" in one query,
// the bulk confirmation's lists, and the "Ready to start" notice — once only, and only for a task not started yet.
// Requires a running database (TEST_DATABASE_URL) with migrations applied.
const prisma = testPrisma();
const world = batch4aWorld(prisma, 'TDP');
const repo = createPrismaTaskRepository(prisma);
const earlier = createPrismaEarlierTasks(prisma);
const ready = createPrismaReadyPorts(prisma);

beforeAll(async () => {
  await prisma.$connect();
});
beforeEach(() => world.clean());
afterAll(async () => {
  await world.clean();
  await prisma.$disconnect();
});

const link = (taskId: string, dependsOnTaskId: string) => prisma.taskDependency.create({ data: { taskId, dependsOnTaskId } });

async function setting() {
  const owner = await world.user(true);
  const { p, todo, doing, done } = await world.project(owner.id);
  const waiting = await world.task(p.id, p.code, todo.id, owner.id);
  const open = await world.task(p.id, p.code, todo.id, owner.id, { dueDate: new Date('2026-12-24T00:00:00Z') });
  const finished = await world.task(p.id, p.code, done.id, owner.id, { completedAt: new Date() });
  const archived = await world.task(p.id, p.code, doing.id, owner.id, { archivedAt: new Date() });
  const binned = await world.task(p.id, p.code, doing.id, owner.id, { deletedAt: new Date() });
  for (const b of [open, finished, archived, binned]) await link(waiting.id, b.id);
  await prisma.taskAssignee.create({ data: { taskId: open.id, userId: owner.id } });
  return { owner, p, todo, doing, done, waiting, open, finished, archived, binned };
}

describe('the earlier tasks that still hold a task back', () => {
  it('only the open one: a Done, an archived and a binned earlier task don’t count', async () => {
    const s = await setting();
    const list = await earlier.unfinished(s.waiting.id);
    expect(list.map((e) => e.key)).toEqual([s.open.key]);
    expect(list[0]).toMatchObject({ id: s.open.id, title: s.open.title, projectId: s.p.id, status: 'To do', category: 'TODO', assignees: [`Test ${s.owner.lastName}`] });
    expect(list[0]!.dueDate?.toISOString()).toBe('2026-12-24T00:00:00.000Z');
    expect(await earlier.waitingCounts([s.waiting.id, s.open.id])).toEqual(new Map([[s.waiting.id, 1]]));
    expect([...(await earlier.unfinishedOfMany([s.waiting.id, s.open.id])).entries()]).toEqual([[s.waiting.id, [{ id: s.open.id, key: s.open.key, projectId: s.p.id }]]]);
  });

  it('the list rows carry "Waiting on N" — 0 for a task without earlier tasks, and 0 once it is Done', async () => {
    const s = await setting();
    const rows = await repo.list({ projectId: s.p.id });
    const of = (id: string) => rows.find((r) => r.id === id)?.waitingOn;
    expect(of(s.waiting.id)).toBe(1);
    expect(of(s.open.id)).toBe(0);
    await prisma.task.update({ where: { id: s.waiting.id }, data: { columnId: s.done.id, completedAt: new Date() } });
    const after = await repo.list({ projectId: s.p.id });
    expect(after.find((r) => r.id === s.waiting.id)?.waitingOn).toBe(0);
  });

  it('an earlier task in a project in the Recycle Bin doesn’t hold anything back', async () => {
    const s = await setting();
    const other = await world.project(s.owner.id);
    const away = await world.task(other.p.id, other.p.code, other.todo.id, s.owner.id);
    await link(s.waiting.id, away.id);
    expect((await earlier.unfinished(s.waiting.id)).map((e) => e.key).sort()).toEqual([away.key, s.open.key].sort());
    await prisma.project.update({ where: { id: other.p.id }, data: { deletedAt: new Date() } });
    expect((await earlier.unfinished(s.waiting.id)).map((e) => e.key)).toEqual([s.open.key]);
  });
});

describe('"Ready to start", in the database', () => {
  it('the last earlier task finished: its assignee told once — a second finish (or the other blocker) says nothing again', async () => {
    const s = await setting();
    const person = await world.user();
    await prisma.taskAssignee.create({ data: { taskId: s.waiting.id, userId: person.id } });
    const second = await world.task(s.p.id, s.p.code, s.todo.id, s.owner.id);
    await link(s.waiting.id, second.id);
    const sent: { userId: string; type: string; entityId: string }[] = [];
    const tell = createReadyToStart({
      ...ready,
      recipients: async (taskId, actorId) => (await ready.assigneeIds(taskId)).filter((u) => u !== actorId),
      notify: async (n) => sent.push(n),
    });

    // One of two finished: still waiting on the other.
    await prisma.task.update({ where: { id: s.open.id }, data: { columnId: s.done.id, completedAt: new Date() } });
    await tell(s.open.id, s.owner.id);
    expect(sent).toEqual([]);

    // The last one archived: told.
    await prisma.task.update({ where: { id: second.id }, data: { archivedAt: new Date() } });
    await tell(second.id, s.owner.id);
    expect(sent).toEqual([expect.objectContaining({ userId: person.id, type: READY_NOTICE, entityId: s.waiting.id })]);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: s.waiting.id } })).readyNoticeAt).not.toBeNull();

    // Never again (two finishes at once claim it once).
    expect(await Promise.all([ready.claim(s.waiting.id), ready.claim(s.waiting.id)])).toEqual([false, false]);
    await tell(second.id, s.owner.id);
    expect(sent).toHaveLength(1);
  });

  it('a task already started, archived or in the Recycle Bin is not told', async () => {
    const s = await setting();
    expect(await ready.state(s.waiting.id)).toMatchObject({ notStarted: true, unfinished: 1, key: s.waiting.key });
    await prisma.task.update({ where: { id: s.waiting.id }, data: { columnId: s.doing.id } });
    expect(await ready.state(s.waiting.id)).toMatchObject({ notStarted: false });
    expect(await ready.waitingOn(s.open.id)).toEqual([s.waiting.id]);
    await prisma.task.update({ where: { id: s.waiting.id }, data: { archivedAt: new Date() } });
    expect(await ready.waitingOn(s.open.id)).toEqual([]);
    expect(await ready.state(s.waiting.id)).toBeNull();
  });

  it('claim: exactly one of two at the same moment, and it leaves the task’s updatedAt alone', async () => {
    const s = await setting();
    const before = (await prisma.task.findUniqueOrThrow({ where: { id: s.waiting.id } })).updatedAt;
    const r = await Promise.all([ready.claim(s.waiting.id), ready.claim(s.waiting.id)]);
    expect(r.sort()).toEqual([false, true]);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: s.waiting.id } })).updatedAt.getTime()).toBe(before.getTime());
  });

  // Review (18 Dec 2026): Blocked counts as not started; the told mark is cleared when the task is held back again.
  it('a waiting task parked in Blocked is not started, so it is told', async () => {
    const s = await setting();
    const blocked = await prisma.kanbanColumn.create({ data: { projectId: s.p.id, name: 'Blocked', category: 'BLOCKED', position: 3 } });
    await prisma.task.update({ where: { id: s.waiting.id }, data: { columnId: blocked.id } });
    expect(await ready.state(s.waiting.id)).toMatchObject({ notStarted: true });
  });

  it('isUnfinished and rearm: told, held back again, told again — and rearm leaves updatedAt alone', async () => {
    const s = await setting();
    expect(await ready.isUnfinished(s.open.id)).toBe(true);
    for (const b of [s.finished, s.archived, s.binned]) expect(await ready.isUnfinished(b.id)).toBe(false);
    expect(await ready.claim(s.waiting.id)).toBe(true);
    expect(await ready.claim(s.waiting.id)).toBe(false);
    const before = (await prisma.task.findUniqueOrThrow({ where: { id: s.waiting.id } })).updatedAt;
    await ready.rearm([s.waiting.id]);
    await ready.rearm([]);
    const after = await prisma.task.findUniqueOrThrow({ where: { id: s.waiting.id } });
    expect(after.readyNoticeAt).toBeNull();
    expect(after.updatedAt.getTime()).toBe(before.getTime());
    expect(await ready.claim(s.waiting.id)).toBe(true);
  });
});

describe('archiving an earlier task (release test, 18 Dec 2026)', () => {
  it('the archive reads whether it was finished: Done (or completed) — archiving such a task tells no one', async () => {
    const s = await setting();
    const doneNoStamp = await world.task(s.p.id, s.p.code, s.done.id, s.owner.id);
    const rows = await createPrismaTaskArchiveStore(prisma).find([s.open.id, s.finished.id, doneNoStamp.id]);
    const of = (id: string) => rows.find((r) => r.id === id)?.finished;
    expect(of(s.open.id)).toBe(false);
    expect(of(s.finished.id)).toBe(true);
    expect(of(doneNoStamp.id)).toBe(true);
  });
});
