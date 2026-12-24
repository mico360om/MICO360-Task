import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaTaskExportSource } from '../../src/modules/tasks/task-export';
import { createPrismaProjectExportSource } from '../../src/modules/project-export/project-export-source';
import { runBackfill } from './company-helpers';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL (TEST_DATABASE_URL) with migrations applied.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const now = new Date('2026-12-01T08:00:00Z');
const source = createPrismaProjectExportSource(prisma, 'Asia/Muscat', () => now);
const tasks = createPrismaTaskExportSource(prisma, 'Asia/Muscat');
const EMAILS = ['px-ada@mico360.test', 'px-bo@mico360.test'];
const CODES = ['PXPDF', 'PXPDFB'];
let projectId = '';
let otherTask = '';

async function cleanup() {
  const ids = (await prisma.project.findMany({ where: { code: { in: CODES } }, select: { id: true } })).map((p) => p.id);
  await prisma.actionItem.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.meeting.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.task.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const user = (email: string, firstName: string) => prisma.user.create({ data: { email, username: email.slice(0, email.indexOf('@')), passwordHash: 'x', firstName, lastName: 'Test' } });
  const ada = await user(EMAILS[0]!, 'Ada');
  const bo = await user(EMAILS[1]!, 'Bo');
  const make = (code: string) => prisma.project.create({ data: { code, name: `PX ${code}`, color: '#1E5A8B', createdById: ada.id, ownerId: bo.id, members: { create: [{ userId: bo.id }] } } });
  const project = await make(CODES[0]!);
  const other = await make(CODES[1]!);
  projectId = project.id;
  const done = await prisma.kanbanColumn.create({ data: { projectId, name: 'Finished', category: 'DONE', position: 1 } });
  const doing = await prisma.kanbanColumn.create({ data: { projectId, name: 'Doing', category: 'IN_PROGRESS', position: 0 } });
  const elsewhere = await prisma.kanbanColumn.create({ data: { projectId: other.id, name: 'Doing', category: 'IN_PROGRESS', position: 0 } });
  await runBackfill(prisma);
  const due = new Date('2026-11-20T08:00:00Z');
  const task = (key: string, columnId: string, data: object = {}, pid = projectId) => prisma.task.create({ data: { key, title: key, projectId: pid, columnId, createdById: ada.id, dueDate: due, ...data } });
  await task('PXPDF-1', done.id, { completedAt: now });
  for (let i = 2; i <= 30; i++) await task(`PXPDF-${i}`, doing.id, { position: i, ...(i === 2 ? { approvalRequestedAt: now } : {}) });
  await task('PXPDF-31', doing.id, { archivedAt: now });
  await task('PXPDF-32', doing.id, { deletedAt: now });
  otherTask = (await task('PXPDFB-1', elsewhere.id, {}, other.id)).id;
  const third = (await prisma.task.findUniqueOrThrow({ where: { key: 'PXPDF-3' } })).id;
  await prisma.taskAssignee.create({ data: { taskId: third, userId: bo.id } });
  await prisma.comment.create({ data: { taskId: third, userId: ada.id, body: 'Please check' } });
  await prisma.activity.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ taskId: third, projectId, userId: ada.id, action: `STEP_${i + 1}`, createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)) })) });
  const meeting = (title: string, deletedAt: Date | null = null) => prisma.meeting.create({ data: { title, organizerId: ada.id, createdById: ada.id, startAt: due, projectId, deletedAt } });
  const live = await meeting('PX live');
  const gone = await meeting('PX deleted', now);
  for (const m of [live, gone]) {
    await prisma.meetingNote.create({ data: { meetingId: m.id, authorId: ada.id, type: 'DECISION', body: 'Use the north wall' } });
    await prisma.actionItem.create({ data: { meetingId: m.id, projectId, description: 'Send the drawing', createdById: ada.id } });
  }
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('Project export source (integration)', () => {
  it('names the project’s people and its board’s statuses in order; nothing for a deleted one', async () => {
    expect(await source.facts(projectId)).toEqual({
      owner: 'Bo Test',
      manager: null,
      createdBy: 'Ada Test',
      taskFields: [],
      statuses: [{ id: expect.any(String), name: 'Doing', category: 'IN_PROGRESS' }, { id: expect.any(String), name: 'Finished', category: 'DONE' }],
    });
    expect(await source.facts('nope')).toBeNull();
  });

  it('lists its tasks in board order, archived ones last, deleted ones never, and only so many', async () => {
    const { rows, total } = await source.taskRows(projectId, 3000);
    expect(total).toBe(31);
    expect(rows.map((r) => r.key)).toEqual([...Array.from({ length: 29 }, (_, i) => `PXPDF-${i + 2}`), 'PXPDF-1', 'PXPDF-31']);
    expect(rows.at(-1)!.archivedAt).toEqual(now);
    // Overdue as the app says it: not while waiting for approval, nor once finished.
    expect(rows.filter((r) => !r.overdue).map((r) => r.key)).toEqual(['PXPDF-2', 'PXPDF-1']);
    expect(rows[1]!.assignees).toEqual(['Bo Test']);
    expect(await source.taskRows(projectId, 4)).toMatchObject({ total: 31, rows: [{ key: 'PXPDF-2' }, { key: 'PXPDF-3' }, { key: 'PXPDF-4' }, { key: 'PXPDF-5' }] });
  });

  it('reads many tasks at once exactly as one at a time, in the order asked, and only this project’s', async () => {
    const { rows } = await source.taskRows(projectId, 3000);
    const ids = rows.map((r) => r.id);
    const many = await tasks.loadMany(projectId, [...ids, otherTask], 20);
    expect(many.map((t) => t.id)).toEqual(ids);
    const third = many[1]!;
    expect(third.activityTotal).toBe(25);
    expect(third.activity.map((a) => a.action)).toEqual(Array.from({ length: 20 }, (_, i) => `STEP_${i + 6}`));
    expect(third.comments.map((c) => c.body)).toEqual(['Please check']);
    const { id: _id, archivedAt: _archived, activity: _some, ...same } = third;
    const { activity: _all, ...alone } = (await tasks.load(ids[1]!))!;
    expect(same).toMatchObject({ key: alone.key, assignees: alone.assignees, comments: alone.comments, activityTotal: alone.activityTotal, createdBy: alone.createdBy });
  });

  it('counts what the limits are said against, deleted meetings aside', async () => {
    expect(await source.meetingTotals(projectId)).toEqual({ meetings: 1, decisions: 1, actionItems: 1 });
    expect(await source.activityTotal(projectId)).toBe(25);
  });
});
