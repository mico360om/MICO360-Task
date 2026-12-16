import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaRecurrencePort } from '../../src/modules/tasks/prisma-recurrence-port';
import { createRecurrenceService } from '../../src/modules/tasks/recurrence-service';
import { createPrismaTaskRepository, createPrismaProjectLookup } from '../../src/modules/tasks/prisma-task-repository';
import { createTaskService } from '../../src/modules/tasks/task-service';
import { createStatusChangeEffects } from '../../src/modules/tasks/task-status-effects';
import { collectNextOccurrences, createNextRepeatNotices, toNextOccurrence } from '../../src/modules/tasks/next-occurrence';
import type { RecurrenceRule } from '../../src/modules/tasks/recurrence';
import { batch4aWorld } from './batch4a-helpers';

/**
 * 16 Dec 2026 (owner: "when a recurring task is moved to Done, automatically create the next occurrence"): on the
 * database the live site runs (MariaDB) and MySQL — the task service, the real status effects and the real recurrence
 * port. A task moved to Done twice at once gets one next copy; an on-schedule series finished makes its copy at
 * once and the schedule sweep right after makes no second one; the answers and the timelines name the copy.
 * Requires a running database (TEST_DATABASE_URL) with migrations applied.
 */
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const world = batch4aWorld(prisma, 'RDN');
const TZ = 'Asia/Muscat';
const NOW = new Date('2026-12-16T06:00:00Z'); // 10:00 on 16 Dec in Muscat

const port = createPrismaRecurrencePort(prisma, { timeZone: TZ, now: () => NOW });
const recurrence = createRecurrenceService({ tasks: port, timeZone: TZ, now: () => NOW });
const notices: { userId: string; title: string; entityId: string }[] = [];
const statusChanged = createStatusChangeEffects({
  column: (id) => prisma.kanbanColumn.findUnique({ where: { id }, select: { name: true, category: true } }),
  nextCopy: (t) => recurrence.onTaskCompleted({ id: t.id, dueDate: t.dueDate, startDate: t.startDate, recurrenceRule: t.recurrenceRule, recurrenceParentId: t.recurrenceParentId, inspectionFormId: t.inspectionFormId ?? null }),
  announceCopy: async () => {},
  copyMade: createNextRepeatNotices({
    copyOf: async (id) => {
      const t = await prisma.task.findFirst({ where: { id, deletedAt: null }, select: { id: true, key: true, title: true, dueDate: true, startDate: true, projectId: true } });
      return t ? toNextOccurrence(t) : null;
    },
    recipients: async (id) => (await prisma.taskAssignee.findMany({ where: { taskId: id }, select: { userId: true } })).map((a) => a.userId),
    canOpen: async (_id, ids) => ids,
    notify: async (n) => { notices.push(n); },
    record: (e) => prisma.activity.create({ data: { ...e, meta: e.meta as Prisma.InputJsonValue } }),
    timeZone: TZ,
  }),
  followActionItems: async () => {},
  recipients: async () => [],
  notify: async () => undefined,
  record: (e) => prisma.activity.create({ data: { taskId: e.taskId, projectId: e.projectId, userId: e.userId, action: e.action, meta: e.meta as Prisma.InputJsonValue } }),
});
const tasks = createTaskService({
  tasks: createPrismaTaskRepository(prisma),
  projects: createPrismaProjectLookup(prisma),
  timeZone: TZ,
  now: () => NOW,
  onMoved: (task, prev, actor, extra) => statusChanged(task, prev, actor, extra ?? {}),
});

beforeAll(async () => {
  await prisma.$connect();
});
beforeEach(async () => {
  notices.length = 0;
  await world.clean();
});
afterAll(async () => {
  await world.clean();
  await prisma.$disconnect();
});

async function setup(rule: RecurrenceRule) {
  const owner = await world.user(true);
  const mate = await world.user();
  const b = await world.project(owner.id, [mate.id]);
  const t = await world.task(b.p.id, b.p.code, b.todo.id, owner.id, {
    title: 'Weekly pump check (Fabrikam site)',
    dueDate: new Date('2026-12-16T00:00:00Z'),
    recurrenceRule: rule as unknown as Prisma.InputJsonValue,
    // An administrator on it (always in the audience); the colleague finishes it below.
    assignees: { create: [{ userId: owner.id }] },
  });
  return { owner, mate, ...b, t };
}
const copiesOf = (id: string) => prisma.task.findMany({ where: { recurrenceSourceId: id } });

describe('a repeating task moved to Done (integration)', () => {
  it('two quick moves to Done at once: one next copy, answered once, dated next week', async () => {
    const { owner, mate, done, t } = await setup({ freq: 'WEEKLY', interval: 1 });
    const [a, b] = await Promise.allSettled([
      collectNextOccurrences(() => tasks.moveTask(t.id, done.id, undefined, mate.id)),
      collectNextOccurrences(() => tasks.moveTask(t.id, done.id, undefined, mate.id)),
    ]);
    const answered = [a, b].flatMap((r) => (r.status === 'fulfilled' ? r.value.copyIds : []));
    const copies = await copiesOf(t.id);
    expect(copies).toHaveLength(1);
    expect(answered).toEqual([copies[0]!.id]);
    expect(copies[0]!.dueDate?.toISOString()).toBe('2026-12-23T00:00:00.000Z');
    // The timelines: "created the next repeat" on the finished task, "because … repeats" on the new one.
    const line = await prisma.activity.findFirstOrThrow({ where: { taskId: t.id, action: 'NEXT_REPEAT_CREATED' } });
    expect(line.meta).toMatchObject({ key: copies[0]!.key, copyId: copies[0]!.id });
    expect((await prisma.activity.findFirstOrThrow({ where: { taskId: copies[0]!.id, action: 'CREATED' } })).meta).toMatchObject({ recurring: true, sourceKey: t.key });
    // The new task's person and the finisher: one notice each.
    expect(notices.map((n) => n.userId).sort()).toEqual([mate.id, owner.id].sort());
    expect(notices.find((n) => n.userId === owner.id)!.title).toBe('A recurring task is ready');
    expect(notices.find((n) => n.userId === mate.id)!.title).toBe(`Next repeat created: ${copies[0]!.key} · Weekly pump check (Fabrikam site) (due 23 Dec 2026)`);
  });

  it('an on-schedule series: the copy at once, and a schedule sweep run right after makes no second one', async () => {
    const { owner, done, t } = await setup({ freq: 'WEEKLY', interval: 1, createNext: 'ON_SCHEDULE' });
    const { copyIds } = await collectNextOccurrences(() => tasks.moveTask(t.id, done.id, undefined, owner.id));
    expect(copyIds).toHaveLength(1);
    expect(await recurrence.runSchedule()).toEqual([]);
    expect(await recurrence.repairMissedCopies()).toEqual([]);
    expect(await copiesOf(t.id)).toHaveLength(1);
    expect(await prisma.task.count({ where: { recurrenceParentId: t.id } })).toBe(2); // the source and its one copy
  });

  it('moved on to another Done column, or reopened and done again: still the one copy', async () => {
    const { owner, todo, done, p, t } = await setup({ freq: 'WEEKLY', interval: 1 });
    const filed = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'Filed', category: 'DONE', position: 3 } });
    await tasks.moveTask(t.id, done.id, undefined, owner.id);
    expect((await collectNextOccurrences(() => tasks.moveTask(t.id, filed.id, undefined, owner.id))).copyIds).toEqual([]);
    await tasks.moveTask(t.id, todo.id, undefined, owner.id);
    expect((await collectNextOccurrences(() => tasks.moveTask(t.id, done.id, undefined, owner.id))).copyIds).toEqual([]);
    expect(await copiesOf(t.id)).toHaveLength(1);
  });
});
