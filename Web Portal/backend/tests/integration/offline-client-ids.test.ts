import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

// Offline app (11 Dec 2026): a client-made id (clientId) on the rows an installed app creates offline, so a
// retried send returns the row it already made instead of a second one. Unique per creator + clientId.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });

let a: string;
let b: string;
let taskId: string;
let meetingId: string;

async function cleanup() {
  const users = await prisma.user.findMany({ where: { email: { startsWith: 'offl-ids-' } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  await prisma.actionItem.deleteMany({ where: { createdById: { in: uids } } });
  await prisma.meetingNote.deleteMany({ where: { authorId: { in: uids } } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: uids } } });
  await prisma.comment.deleteMany({ where: { userId: { in: uids } } });
  await prisma.task.deleteMany({ where: { createdById: { in: uids } } });
  await prisma.kanbanColumn.deleteMany({ where: { project: { code: 'OFFLIDS' } } });
  await prisma.project.deleteMany({ where: { code: 'OFFLIDS' } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const mk = (n: string) => prisma.user.create({ data: { email: `offl-ids-${n}@mico360.test`, username: `offl-ids-${n}`, passwordHash: 'x', firstName: 'Offl', lastName: n } });
  a = (await mk('a')).id;
  b = (await mk('b')).id;
  const project = await prisma.project.create({ data: { code: 'OFFLIDS', name: 'Offline ids', createdById: a, ownerId: a } });
  const col = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
  taskId = (await prisma.task.create({ data: { key: 'OFFLIDS-1', title: 'Offline ids', projectId: project.id, columnId: col.id, createdById: a } })).id;
  meetingId = (await prisma.meeting.create({ data: { title: 'Offline ids', organizerId: a, createdById: a, startAt: new Date('2026-12-11T06:00:00Z') } })).id;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('offline client ids', () => {
  it('same clientId by the same author is refused (comment)', async () => {
    await prisma.comment.create({ data: { taskId, userId: a, body: 'one', clientId: 'c-1' } });
    await expect(prisma.comment.create({ data: { taskId, userId: a, body: 'two', clientId: 'c-1' } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('different authors may share a clientId (comment)', async () => {
    await prisma.comment.create({ data: { taskId, userId: a, body: 'one', clientId: 'c-2' } });
    await expect(prisma.comment.create({ data: { taskId, userId: b, body: 'two', clientId: 'c-2' } })).resolves.toBeTruthy();
  });

  it('rows without a clientId never collide', async () => {
    await prisma.comment.create({ data: { taskId, userId: a, body: 'x' } });
    await expect(prisma.comment.create({ data: { taskId, userId: a, body: 'y' } })).resolves.toBeTruthy();
  });

  it('task, meeting note and action item carry a clientId, unique per creator', async () => {
    const col = (await prisma.kanbanColumn.findFirst({ where: { project: { code: 'OFFLIDS' } } }))!;
    const task = (key: string, createdById: string) => prisma.task.create({ data: { key, title: key, projectId: col.projectId, columnId: col.id, createdById, clientId: 'c-t' } });
    await task('OFFLIDS-2', a);
    await expect(task('OFFLIDS-3', a)).rejects.toMatchObject({ code: 'P2002' });
    await expect(task('OFFLIDS-4', b)).resolves.toBeTruthy();

    const note = (authorId: string) => prisma.meetingNote.create({ data: { meetingId, authorId, body: 'n', clientId: 'c-n' } });
    await note(a);
    await expect(note(a)).rejects.toMatchObject({ code: 'P2002' });
    await expect(note(b)).resolves.toBeTruthy();

    const item = (createdById: string) => prisma.actionItem.create({ data: { description: 'd', createdById, clientId: 'c-a' } });
    await item(a);
    await expect(item(a)).rejects.toMatchObject({ code: 'P2002' });
    await expect(item(b)).resolves.toBeTruthy();
  });

  it('checklist items: unique per task + clientId', async () => {
    const make = (tid: string) => prisma.checklistItem.create({ data: { taskId: tid, text: 't', clientId: 'c-k' } });
    await make(taskId);
    await expect(make(taskId)).rejects.toMatchObject({ code: 'P2002' });
  });

  it('versions and history fields default sensibly', async () => {
    const note = await prisma.meetingNote.create({ data: { meetingId, authorId: a, body: 'v' } });
    expect(note.version).toBe(0);
    expect(note.updatedAt).toBeInstanceOf(Date);
    const item = await prisma.actionItem.create({ data: { description: 'v', createdById: a } });
    expect(item.version).toBe(0);
    const act = await prisma.activity.create({ data: { taskId, userId: a, action: 'test', sentAt: new Date() } });
    expect(act.sentAt).toBeInstanceOf(Date);
    const key = await prisma.idempotencyKey.create({ data: { key: 'offl-ids-k', userId: a, method: 'POST', path: '/x', statusCode: 200, responseBody: '{}' } });
    expect(key.expiresAt).toBeNull();
    await prisma.idempotencyKey.delete({ where: { id: key.id } });
    await prisma.activity.delete({ where: { id: act.id } });
  });
});
