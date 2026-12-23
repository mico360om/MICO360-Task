import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaUsageData } from '../../src/modules/system-usage/prisma-usage-data';
import type { FileSum } from '../../src/modules/system-usage/usage-rules';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// System Usage & Storage (23 Dec 2026): the real reads — the file sizes by module and uploader (a chat file's uploader
// is the message's writer), a date range, the database's size and the daily rows. Other tests' rows may be in the
// database, so each check looks at this test's own people only.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'SUS');
const data = createPrismaUsageData(prisma);
const DAYS = ['2099-01-01', '2099-01-02'];

let hana: { id: string };
let omar: { id: string };
let convoId: string;
const mine = (sums: FileSum[], userId: string) => Object.fromEntries(sums.filter((s) => s.userId === userId).map((s) => [s.module, [s.bytes, s.files]]));

beforeAll(async () => {
  await w.clean();
  await prisma.storageUsageDay.deleteMany({ where: { day: { in: DAYS } } });
  hana = await w.user();
  omar = await w.user();
  const A = await w.project(hana.id, [omar.id]);
  const task = await w.task(A.p.id, A.p.code, A.todo.id, hana.id, { title: 'with files' });
  const file = (uploadedById: string, sizeBytes: number, createdAt: Date) =>
    prisma.attachment.create({ data: { taskId: task.id, uploadedById, filename: 'a.pdf', mimeType: 'application/pdf', sizeBytes, storageKey: `sus-${sizeBytes}-${createdAt.getTime()}`, url: '/x', createdAt } });
  await file(hana.id, 1000, new Date('2026-11-10T08:00:00Z'));
  await file(hana.id, 500, new Date('2026-12-10T08:00:00Z'));
  await file(omar.id, 70, new Date('2026-12-10T08:00:00Z'));
  const convo = await prisma.conversation.create({ data: { kind: 'DIRECT', participants: { create: [{ userId: hana.id }, { userId: omar.id }] } } });
  convoId = convo.id;
  const msg = await prisma.chatMessage.create({ data: { conversationId: convo.id, userId: omar.id, body: 'see file' } });
  await prisma.chatAttachment.create({ data: { messageId: msg.id, fileName: 'p.png', mimeType: 'image/png', sizeBytes: 300, storageKey: 'sus-chat-1', createdAt: new Date('2026-12-11T08:00:00Z') } });
  await prisma.chatAttachment.create({ data: { messageId: msg.id, fileName: 'q.png', mimeType: 'image/png', sizeBytes: 200, storageKey: 'sus-chat-2', createdAt: new Date('2026-12-11T08:00:00Z') } });
});
afterAll(async () => {
  await prisma.conversation.deleteMany({ where: { id: convoId } });
  await prisma.storageUsageDay.deleteMany({ where: { day: { in: DAYS } } });
  await w.clean();
  await prisma.$disconnect();
});

describe('System Usage: reading the database', () => {
  it('adds the file sizes by module and uploader; a chat file counts for the message’s writer', async () => {
    const sums = await data.fileSums({});
    expect(mine(sums, hana.id)).toEqual({ tasks: [1500, 2] });
    expect(mine(sums, omar.id)).toEqual({ tasks: [70, 1], chat: [500, 2] });
    for (const s of sums) expect(Number.isFinite(s.bytes) && Number.isInteger(s.files)).toBe(true);
  });

  it('a date range keeps only the files added in it (the last moment left out)', async () => {
    const dec = await data.fileSums({ from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-11T00:00:00Z') });
    expect(mine(dec, hana.id)).toEqual({ tasks: [500, 1] });
    expect(mine(dec, omar.id)).toEqual({ tasks: [70, 1] });
    const before = await data.fileSums({ to: new Date('2026-12-01T00:00:00Z') });
    expect(mine(before, hana.id)).toEqual({ tasks: [1000, 1] });
    expect(mine(before, omar.id)).toEqual({});
  });

  it('knows the people and the size of the database', async () => {
    const people = await data.people();
    expect(people.find((p) => p.id === hana.id)).toMatchObject({ companyId: null, companyName: null });
    expect(people.find((p) => p.id === hana.id)!.name.length).toBeGreaterThan(0);
    expect(await data.databaseBytes()).toBeGreaterThan(100_000);
  });

  it('keeps one row a day: the same day again replaces it; sizes over 2 GB are kept whole', async () => {
    const big = 5 * 1024 ** 3 + 7;
    await data.saveDay({ day: DAYS[0]!, filesBytes: 1, databaseBytes: 2, backupsBytes: 3, applicationBytes: 4, totalBytes: 10 });
    await data.saveDay({ day: DAYS[0]!, filesBytes: big, databaseBytes: 2, backupsBytes: 3, applicationBytes: 4, totalBytes: big + 9 });
    await data.saveDay({ day: DAYS[1]!, filesBytes: 1, databaseBytes: 1, backupsBytes: 1, applicationBytes: 1, totalBytes: 4 });
    const rows = (await data.days('2099-01-01')).filter((d) => DAYS.includes(d.day));
    expect(rows).toEqual([
      { day: DAYS[0], filesBytes: big, databaseBytes: 2, backupsBytes: 3, applicationBytes: 4, totalBytes: big + 9 },
      { day: DAYS[1], filesBytes: 1, databaseBytes: 1, backupsBytes: 1, applicationBytes: 1, totalBytes: 4 },
    ]);
    expect((await data.days('2099-01-02')).filter((d) => DAYS.includes(d.day))).toHaveLength(1);
  });
});
