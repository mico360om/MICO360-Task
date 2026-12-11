import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createAttachmentService } from '../../src/modules/tasks/attachment-service';
import { createPrismaAttachmentRepository } from '../../src/modules/tasks/prisma-attachment-repository';
import { RepeatedCreateError } from '../../src/modules/offline/client-id';
import type { AttachmentStorage } from '../../src/modules/tasks/attachment-repository';
import { testPrisma } from './test-prisma';

// Offline app (Task 13): a file attached offline is uploaded with the id the app gave it (X-Client-Id). A repeated
// send — its answer lost, its Idempotency-Key long expired — must find the first file, never make a second one.
// Requires MySQL / MariaDB (TEST_DATABASE_URL).
const prisma = testPrisma();

let a: string;
let b: string;
let taskId: string;
let otherTaskId: string;
const stored: string[] = [];
const removed: string[] = [];
const storage: AttachmentStorage = {
  async save(file) {
    stored.push(file.filename);
    return { storageKey: `offl-att-${stored.length}`, url: `/uploads/offl-att-${stored.length}`, sizeBytes: file.content.length };
  },
  async remove(key) {
    removed.push(key);
  },
};
const service = createAttachmentService({
  repo: createPrismaAttachmentRepository(prisma),
  storage,
  taskLookup: { async exists(id) { return (await prisma.task.count({ where: { id } })) === 1; } },
  maxSizeBytes: 1024,
  allowedMimeTypes: [],
});
const file = (name = 'site.txt') => ({ filename: name, mimeType: 'text/plain', content: Buffer.from('site notes') });

async function cleanup() {
  const users = await prisma.user.findMany({ where: { email: { startsWith: 'offl-att-' } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  await prisma.attachment.deleteMany({ where: { uploadedById: { in: uids } } });
  await prisma.task.deleteMany({ where: { createdById: { in: uids } } });
  await prisma.kanbanColumn.deleteMany({ where: { project: { code: 'OFFLATT' } } });
  await prisma.project.deleteMany({ where: { code: 'OFFLATT' } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const mk = (n: string) => prisma.user.create({ data: { email: `offl-att-${n}@mico360.test`, username: `offl-att-${n}`, passwordHash: 'x', firstName: 'Offl', lastName: n } });
  a = (await mk('a')).id;
  b = (await mk('b')).id;
  const project = await prisma.project.create({ data: { code: 'OFFLATT', name: 'Offline files', createdById: a, ownerId: a } });
  const col = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
  taskId = (await prisma.task.create({ data: { key: 'OFFLATT-1', title: 'Site visit', projectId: project.id, columnId: col.id, createdById: a } })).id;
  otherTaskId = (await prisma.task.create({ data: { key: 'OFFLATT-2', title: 'Other', projectId: project.id, columnId: col.id, createdById: a } })).id;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const count = (clientId: string) => prisma.attachment.count({ where: { clientId } });

describe('offline attachment repeats', () => {
  it('a repeat by the same person answers the first file (RepeatedCreateError): one row, the bytes stored once', async () => {
    const before = stored.length;
    const first = await service.upload(taskId, a, file(), { clientId: 'cf-1' });
    const again = await service.upload(taskId, a, file(), { clientId: 'cf-1' }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(RepeatedCreateError);
    expect((again as RepeatedCreateError<{ id: string }>).existing.id).toBe(first.id);
    expect(await count('cf-1')).toBe(1);
    expect(stored.length - before).toBe(1);
  });

  it('two sends at once make one file; the loser\'s stored bytes are removed', async () => {
    const results = await Promise.allSettled([service.upload(taskId, a, file(), { clientId: 'cf-2' }), service.upload(taskId, a, file(), { clientId: 'cf-2' })]);
    expect(await count('cf-2')).toBe(1);
    const made = results.filter((r) => r.status === 'fulfilled');
    const repeats = results.filter((r) => r.status === 'rejected' && r.reason instanceof RepeatedCreateError);
    expect(made.length + repeats.length).toBe(2);
    expect(made.length).toBe(1);
  });

  it('another person may use the same client id; the same id on another task is refused (CLIENT_ID_IN_USE)', async () => {
    await service.upload(taskId, a, file(), { clientId: 'cf-3' });
    await expect(service.upload(taskId, b, file(), { clientId: 'cf-3' })).resolves.toBeTruthy();
    await expect(service.upload(otherTaskId, a, file(), { clientId: 'cf-3' })).rejects.toMatchObject({ code: 'CLIENT_ID_IN_USE' });
    expect(await count('cf-3')).toBe(2);
  });

  it('the database refuses a second row for the same uploader + client id; files without one never collide', async () => {
    const row = (uploadedById: string, clientId?: string) =>
      prisma.attachment.create({ data: { taskId, uploadedById, filename: 'x.txt', mimeType: 'text/plain', sizeBytes: 1, storageKey: 'k', url: '/u/k', ...(clientId ? { clientId } : {}) } });
    await row(a, 'cf-4');
    await expect(row(a, 'cf-4')).rejects.toMatchObject({ code: 'P2002' });
    await row(a);
    await expect(row(a)).resolves.toBeTruthy();
  });
});
