import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createTaskService } from '../../src/modules/tasks/task-service';
import { createPrismaProjectLookup, createPrismaTaskRepository } from '../../src/modules/tasks/prisma-task-repository';
import { createCommentService } from '../../src/modules/tasks/comment-service';
import { createPrismaCommentRepository } from '../../src/modules/tasks/prisma-comment-repository';
import { createChecklistService } from '../../src/modules/tasks/checklist-service';
import { createPrismaChecklistStore } from '../../src/modules/tasks/prisma-checklist-store';
import { ClientIdTakenError, RepeatedCreateError } from '../../src/modules/offline/client-id';
import { EditConflictError } from '../../src/modules/offline/clash';
import { createPrismaTaskFieldChanges } from '../../src/modules/offline/prisma-field-changes';

// Offline app (Task 4): a create sent twice with the same client id returns the first row, and an edit sent with
// `base` saves the fields nobody else changed and names the ones they did — on the real database (MySQL + MariaDB).
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const CODE = 'OFFLCLS';

let ada: string;
let omar: string;
let projectId: string;
let todo: string;
const repo = createPrismaTaskRepository(prisma);
const tasks = createTaskService({ tasks: repo, projects: createPrismaProjectLookup(prisma), timeZone: 'Asia/Muscat' });
const comments = createCommentService({ repo: createPrismaCommentRepository(prisma), taskLookup: { exists: async () => true } });
const checklist = createChecklistService({ store: createPrismaChecklistStore(prisma) });

async function cleanup() {
  const users = await prisma.user.findMany({ where: { email: { startsWith: 'offl-cls-' } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  await prisma.activity.deleteMany({ where: { userId: { in: uids } } });
  await prisma.comment.deleteMany({ where: { userId: { in: uids } } });
  await prisma.task.deleteMany({ where: { project: { code: CODE } } });
  await prisma.kanbanColumn.deleteMany({ where: { project: { code: CODE } } });
  await prisma.project.deleteMany({ where: { code: CODE } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const mk = (n: string, first: string) => prisma.user.create({ data: { email: `offl-cls-${n}@mico360.test`, username: `offl-cls-${n}`, passwordHash: 'x', firstName: first, lastName: 'Test' } });
  ada = (await mk('a', 'Ada')).id;
  omar = (await mk('o', 'Omar')).id;
  projectId = (await prisma.project.create({ data: { code: CODE, name: 'Offline clashes', createdById: ada, ownerId: ada } })).id;
  todo = (await prisma.kanbanColumn.create({ data: { projectId, name: 'To do', category: 'TODO', position: 0 } })).id;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('offline repeat creates (client ids) on the database', () => {
  it('a task sent twice with the same client id is made once; the unique index answers a racing save', async () => {
    const first = await tasks.createTask({ title: 'Made offline', projectId, columnId: todo, createdById: ada, clientId: 'tmp-t1' });
    const again = await tasks.createTask({ title: 'Made offline', projectId, columnId: todo, createdById: ada, clientId: 'tmp-t1' }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(RepeatedCreateError);
    expect((again as RepeatedCreateError<{ id: string }>).existing.id).toBe(first.id);
    // The save itself (as when two sends race past the first look): the client-id index, never a key clash.
    await expect(repo.create({ key: `${CODE}-99`, title: 'x', projectId, columnId: todo, createdById: ada, clientId: 'tmp-t1' })).rejects.toBeInstanceOf(ClientIdTakenError);
    expect(await prisma.task.count({ where: { projectId, clientId: 'tmp-t1' } })).toBe(1);
    // Someone else's task may carry the same client id.
    const theirs = await tasks.createTask({ title: 'Theirs', projectId, columnId: todo, createdById: omar, clientId: 'tmp-t1' });
    expect(theirs.id).not.toBe(first.id);
  });

  it('a task made offline keeps the time it was made', async () => {
    const madeAt = new Date(Date.now() - 3_600_000);
    const t = await tasks.createTask({ title: 'Made an hour ago', projectId, columnId: todo, createdById: ada, offline: { madeAt, sentAt: new Date() } });
    expect(t.createdAt.toISOString()).toBe(madeAt.toISOString());
  });

  it('a comment and a checklist item sent twice are made once', async () => {
    const task = await tasks.createTask({ title: 'Comments', projectId, columnId: todo, createdById: ada });
    const c = await comments.addComment(task.id, ada, 'Made offline', null, { clientId: 'tmp-c1' });
    const c2 = await comments.addComment(task.id, ada, 'Made offline', null, { clientId: 'tmp-c1' }).catch((e: unknown) => e);
    expect((c2 as RepeatedCreateError<{ id: string }>).existing.id).toBe(c.id);
    await expect(createPrismaCommentRepository(prisma).create(task.id, ada, 'race', null, { clientId: 'tmp-c1' })).rejects.toBeInstanceOf(ClientIdTakenError);
    expect(await prisma.comment.count({ where: { taskId: task.id } })).toBe(1);

    const item = (await checklist.addItems(task.id, ada, { texts: ['Made offline'], clientId: 'tmp-k1' })).items[0]!;
    const item2 = await checklist.addItems(task.id, ada, { texts: ['Made offline'], clientId: 'tmp-k1' }).catch((e: unknown) => e);
    expect((item2 as RepeatedCreateError<{ id: string }>).existing.id).toBe(item.id);
    expect(await prisma.checklistItem.count({ where: { taskId: task.id } })).toBe(1);
  });
});

describe('offline clash checks on the database', () => {
  it('same field changed → clash naming who changed it; the other fields saved in one write', async () => {
    const t = await tasks.createTask({ title: 'Prepare report', projectId, columnId: todo, createdById: ada });
    const theirs = await tasks.updateTask(t.id, { title: 'Their title' }, undefined, 'one', omar);
    // The history line the server writes for that edit (server.ts onTaskUpdated).
    await prisma.activity.create({ data: { taskId: t.id, projectId, userId: omar, action: 'UPDATED', meta: { changes: [{ field: 'title', from: 'Prepare report', to: 'Their title' }] } } });
    const checked = await tasks.updateTaskWithBase(t.id, { title: 'My title', priority: 'URGENT' }, { title: 'Prepare report', priority: 'NORMAL' }, undefined, 'one', ada);
    expect(checked.applied).toEqual(['priority']);
    expect(checked.clashes).toMatchObject([{ field: 'title', mine: 'My title', theirs: 'Their title' }]);
    expect(checked.task.version).toBe(theirs.version + 1);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({ title: 'Their title', priority: 'URGENT' });
    const who = await createPrismaTaskFieldChanges(prisma)(t.id, ['title', 'startDate']);
    expect(who.title?.changedBy).toEqual({ id: omar, name: 'Omar Test' });
    expect(typeof who.title?.changedAt).toBe('string');
    expect(who.startDate).toBeUndefined();
  });

  it('different fields both apply; due dates compare as days', async () => {
    const t = await tasks.createTask({ title: 'Inspect', projectId, columnId: todo, createdById: ada, dueDate: new Date('2026-12-20T00:00:00Z') });
    await tasks.updateTask(t.id, { priority: 'HIGH' }, undefined, 'one', omar);
    const checked = await tasks.updateTaskWithBase(t.id, { dueDate: new Date('2026-12-22T00:00:00Z') }, { dueDate: '2026-12-20' }, undefined, 'one', ada);
    expect(checked.clashes).toEqual([]);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.priority).toBe('HIGH');
    expect(row.dueDate?.toISOString()).toBe('2026-12-22T00:00:00.000Z');
  });

  it('comment edited since clashes; a checklist tick clashes only on its own item', async () => {
    const t = await tasks.createTask({ title: 'Edits', projectId, columnId: todo, createdById: ada });
    const c = await comments.addComment(t.id, ada, 'Pump checked');
    await comments.editComment(c.id, ada, 'Pump checked, seal replaced');
    await expect(comments.editComment(c.id, ada, 'Pump checked twice', { base: { body: 'Pump checked' } })).rejects.toBeInstanceOf(EditConflictError);
    expect((await prisma.comment.findUniqueOrThrow({ where: { id: c.id } })).body).toBe('Pump checked, seal replaced');

    const [a, b] = (await checklist.addItems(t.id, ada, { texts: ['Check pump', 'Check valve'] })).items;
    await checklist.updateItem(a!.id, omar, { done: true });
    const other = await checklist.updateItem(b!.id, ada, { done: true }, { base: { done: false } });
    expect(other.clashes).toEqual([]);
    const same = await checklist.updateItem(a!.id, ada, { done: false, text: 'Check pump pressure' }, { base: { done: false, text: 'Check pump' } });
    expect(same.applied).toEqual(['text']);
    expect(same.clashes).toMatchObject([{ field: 'done', mine: false, theirs: true, changedBy: { id: omar } }]);
    expect(await prisma.checklistItem.findUniqueOrThrow({ where: { id: a!.id } })).toMatchObject({ done: true, text: 'Check pump pressure' });
  });
});
