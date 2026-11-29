import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createBookmarks, type BookmarkViewer } from '../../src/modules/bookmarks/bookmarks';
import { ConflictError, NotFoundError, ValidationError } from '../../src/lib/http-errors';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// 1.25.0 Bookmarks: personal bookmarks on tasks and comments — once per thing, notes, the 1,000 limit, private,
// hidden (not deleted) while the person can't see it, company pick, search (case and Arabic), filters, sort, paging.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'BMK');

// Project access, as the server's: a member (or the owner) sees the project; a "company" is a set of projects.
const companyOf = new Map<string, string>();
async function accessibleProjectIds(userId: string, _roles: string[], pick?: string | null): Promise<string[] | null> {
  const rows = await prisma.project.findMany({
    where: { code: { startsWith: 'BMK' }, OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
    select: { id: true },
  });
  return rows.map((r) => r.id).filter((id) => !pick || companyOf.get(id) === pick);
}
async function canViewTask(userId: string, roles: string[], taskId: string): Promise<boolean> {
  const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
  return !!t && ((await accessibleProjectIds(userId, roles, null)) ?? []).includes(t.projectId);
}
const svc = createBookmarks({ prisma, accessibleProjectIds, canViewTask });

let A: BookmarkViewer;
let B: BookmarkViewer;
let p1: Awaited<ReturnType<typeof w.project>>;
let p2: Awaited<ReturnType<typeof w.project>>;
let p3: Awaited<ReturnType<typeof w.project>>;
let t1: { id: string; key: string };
let t2: { id: string; key: string };
let t3: { id: string; key: string };
let tDone: { id: string; key: string };

beforeAll(async () => {
  await w.clean();
});
afterAll(async () => {
  await prisma.bookmark.deleteMany({ where: { user: { email: { endsWith: '@bmk.test' } } } });
  await prisma.comment.deleteMany({ where: { task: { project: { code: { startsWith: 'BMK' } } } } });
  await w.clean();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await prisma.bookmark.deleteMany({ where: { user: { email: { endsWith: '@bmk.test' } } } });
  await prisma.comment.deleteMany({ where: { task: { project: { code: { startsWith: 'BMK' } } } } });
  await w.clean();
  const ua = await w.user();
  const ub = await w.user();
  const owner = await w.user();
  A = { id: ua.id, roles: ['EMPLOYEE'] };
  B = { id: ub.id, roles: ['EMPLOYEE'] };
  p1 = await w.project(owner.id, [ua.id]);
  p2 = await w.project(owner.id, []);
  p3 = await w.project(owner.id, [ua.id]);
  companyOf.clear();
  companyOf.set(p1.p.id, 'contoso').set(p2.p.id, 'contoso').set(p3.p.id, 'fabrikam');
  t1 = await w.task(p1.p.id, p1.p.code, p1.todo.id, owner.id, { title: 'Send the as-built diagram', dueDate: new Date('2026-12-05T00:00:00Z') });
  t2 = await w.task(p2.p.id, p2.p.code, p2.todo.id, owner.id, { title: 'Hidden from A' });
  t3 = await w.task(p3.p.id, p3.p.code, p3.todo.id, owner.id, { title: 'Fabrikam router swap', dueDate: new Date('2026-12-01T00:00:00Z') });
  tDone = await w.task(p1.p.id, p1.p.code, p1.done.id, owner.id, { title: 'Finished survey' });
});

const comment = (taskId: string, userId: string, body: string, extra: Record<string, unknown> = {}) =>
  prisma.comment.create({ data: { taskId, userId, body, ...extra } });

describe('bookmarks (1.25.0)', () => {
  it('creates a task bookmark once, even when two requests race', async () => {
    const first = await svc.create(A, { taskId: t1.id });
    const again = await svc.create(A, { taskId: t1.id });
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.row.id).toBe(first.row.id);
    const both = await Promise.all([svc.create(A, { taskId: tDone.id }), svc.create(A, { taskId: tDone.id })]);
    expect(both[0].row.id).toBe(both[1].row.id);
    expect(await prisma.bookmark.count({ where: { userId: A.id } })).toBe(2);
  });

  it('bookmarks a comment and carries its snippet and author', async () => {
    const c = await comment(t1.id, B.id, 'Client approved option B, go ahead with the core switch. '.repeat(6));
    const { row } = await svc.create(A, { commentId: c.id });
    expect(row.kind).toBe('comment');
    expect(row.task.key).toBe(t1.key);
    expect(row.comment!.id).toBe(c.id);
    expect(row.comment!.snippet.length).toBeLessThanOrEqual(160);
    expect(row.comment!.snippet.startsWith('Client approved option B')).toBe(true);
    expect(row.comment!.authorName).toMatch(/^Test /);
  });

  it('note is trimmed, blank becomes null, 301 characters is refused', async () => {
    const { row } = await svc.create(A, { taskId: t1.id, note: '  ask Bilal  ' });
    expect(row.note).toBe('ask Bilal');
    expect((await svc.setNote(A, row.id, '   ')).note).toBeNull();
    expect((await svc.setNote(A, row.id, 'a'.repeat(300))).note).toHaveLength(300);
    await expect(svc.setNote(A, row.id, 'a'.repeat(301))).rejects.toBeInstanceOf(ValidationError);
  });

  it('refuses the 1,001st bookmark', async () => {
    await prisma.bookmark.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ userId: A.id, taskId: t1.id, target: `seed:${i}` })) });
    const err = await svc.create(A, { taskId: tDone.id }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.code).toBe('BOOKMARK_LIMIT');
  });

  it("another person's bookmark is not found", async () => {
    const { row } = await svc.create(A, { taskId: t1.id });
    await expect(svc.setNote(B, row.id, 'x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.remove(B, row.id)).rejects.toBeInstanceOf(NotFoundError);
    await svc.remove(A, row.id);
    expect(await prisma.bookmark.count({ where: { userId: A.id } })).toBe(0);
  });

  it('is hidden while the task is in the Recycle Bin, and back when restored', async () => {
    const c = await comment(t1.id, B.id, 'hello');
    await svc.create(A, { taskId: t1.id, note: 'keep' });
    await svc.create(A, { commentId: c.id });
    await prisma.task.update({ where: { id: t1.id }, data: { deletedAt: new Date() } });
    expect((await svc.list(A, {})).items).toHaveLength(0);
    expect(await svc.idsForTask(A, t1.id)).toEqual({ task: null, comments: {} });
    await prisma.task.update({ where: { id: t1.id }, data: { deletedAt: null } });
    const items = (await svc.list(A, {})).items;
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.kind === 'task')!.note).toBe('keep');
  });

  it('is hidden while the person has lost access to the project', async () => {
    await svc.create(A, { taskId: t1.id });
    await prisma.projectMember.deleteMany({ where: { projectId: p1.p.id, userId: A.id } });
    expect((await svc.list(A, {})).items).toHaveLength(0);
    expect((await svc.idsForTask(A, t1.id)).task).toBeNull();
    await prisma.projectMember.create({ data: { projectId: p1.p.id, userId: A.id } });
    expect((await svc.list(A, {})).items).toHaveLength(1);
  });

  it("a deleted comment's bookmark is hidden", async () => {
    const c = await comment(t1.id, B.id, 'gone soon');
    await svc.create(A, { commentId: c.id });
    await prisma.comment.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
    expect((await svc.list(A, {})).items).toHaveLength(0);
    expect((await svc.idsForTask(A, t1.id)).comments).toEqual({});
  });

  it("can't bookmark what the person can't see", async () => {
    await expect(svc.create(A, { taskId: t2.id })).rejects.toBeInstanceOf(NotFoundError);
    const c = await comment(t2.id, B.id, 'secret');
    await expect(svc.create(A, { commentId: c.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.create(A, { taskId: 'nope' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('idsForTask lights the task and its bookmarked comments', async () => {
    const c1 = await comment(t1.id, B.id, 'one');
    await comment(t1.id, B.id, 'two');
    const tb = await svc.create(A, { taskId: t1.id });
    const cb = await svc.create(A, { commentId: c1.id });
    expect(await svc.idsForTask(A, t1.id)).toEqual({ task: tb.row.id, comments: { [c1.id]: cb.row.id } });
    expect(await svc.idsForTask(B, t1.id)).toEqual({ task: null, comments: {} });
  });

  it('follows the picked company and counts the others', async () => {
    await svc.create(A, { taskId: t1.id });
    await svc.create(A, { taskId: t3.id });
    const contoso = await svc.list(A, { pick: 'contoso' });
    expect(contoso.items.map((i) => i.task.id)).toEqual([t1.id]);
    expect(contoso.otherCompanies).toBe(1);
    const all = await svc.list(A, {});
    expect(all.items).toHaveLength(2);
    expect(all.otherCompanies).toBe(0);
  });

  it('search folds case and Arabic, and covers key, title, comment text and note', async () => {
    const c = await comment(t1.id, B.id, 'موعد الإجتماع غداً');
    await svc.create(A, { commentId: c.id });
    await svc.create(A, { taskId: t3.id, note: 'Ask Bilal on Sunday' });
    await svc.create(A, { taskId: tDone.id });
    expect((await svc.list(A, { q: 'الاجتماع' })).items.map((i) => i.comment?.id)).toEqual([c.id]);
    expect((await svc.list(A, { q: 'ASK BILAL' })).items.map((i) => i.task.id)).toEqual([t3.id]);
    expect((await svc.list(A, { q: tDone.key.toLowerCase() })).items.map((i) => i.task.id)).toEqual([tDone.id]);
    expect((await svc.list(A, { q: 'router swap' })).items.map((i) => i.task.id)).toEqual([t3.id]);
  });

  it('filters combine', async () => {
    const c = await comment(t1.id, B.id, 'note on t1');
    await svc.create(A, { taskId: t1.id });
    await svc.create(A, { commentId: c.id });
    await svc.create(A, { taskId: tDone.id });
    await svc.create(A, { taskId: t3.id });
    expect((await svc.list(A, { type: 'comment' })).items.map((i) => i.comment?.id)).toEqual([c.id]);
    expect((await svc.list(A, { status: 'done' })).items.map((i) => i.task.id)).toEqual([tDone.id]);
    expect((await svc.list(A, { status: 'open' })).items).toHaveLength(3);
    expect((await svc.list(A, { projectId: p3.p.id })).items.map((i) => i.task.id)).toEqual([t3.id]);
    expect((await svc.list(A, { projectId: p1.p.id, type: 'task', status: 'open' })).items.map((i) => i.task.id)).toEqual([t1.id]);
  });

  it('a task finished by completedAt counts as done', async () => {
    await prisma.task.update({ where: { id: t1.id }, data: { completedAt: new Date() } });
    await svc.create(A, { taskId: t1.id });
    expect((await svc.list(A, { status: 'done' })).items[0]!.task.done).toBe(true);
  });

  it('sort by due puts no due date last, comment rows use their task due date, ties newest first', async () => {
    const c = await comment(t1.id, B.id, 'on t1');
    const noDue = await svc.create(A, { taskId: tDone.id });
    const onT1 = await svc.create(A, { taskId: t1.id });
    await new Promise((r) => setTimeout(r, 15));
    const onC = await svc.create(A, { commentId: c.id });
    const onT3 = await svc.create(A, { taskId: t3.id });
    const ids = (await svc.list(A, { sort: 'due' })).items.map((i) => i.id);
    expect(ids).toEqual([onT3.row.id, onC.row.id, onT1.row.id, noDue.row.id]);
    const newest = (await svc.list(A, {})).items.map((i) => i.id);
    expect(newest[newest.length - 1]).toBe(noDue.row.id);
  });

  it('pages of 50 with a cursor', async () => {
    const cs = await Promise.all(Array.from({ length: 60 }, (_, i) => comment(t1.id, B.id, `c${i}`)));
    for (const c of cs) await svc.create(A, { commentId: c.id });
    const first = await svc.list(A, {});
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await svc.list(A, { cursor: first.nextCursor! });
    expect(second.items).toHaveLength(10);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(60);
  });

  it('a comment bookmark follows its comment when its task is merged into another', async () => {
    const c = await comment(t1.id, B.id, 'decision on the switch');
    const first = await svc.create(A, { commentId: c.id, note: 'keep' });
    // Merge t1 into tDone: the comment moves to the main task, the merged task is hidden.
    await prisma.comment.update({ where: { id: c.id }, data: { taskId: tDone.id } });
    await prisma.task.update({ where: { id: t1.id }, data: { deletedAt: new Date() } });
    const items = (await svc.list(A, {})).items;
    expect(items.map((i) => [i.id, i.task.id, i.note])).toEqual([[first.row.id, tDone.id, 'keep']]);
    expect((await svc.idsForTask(A, tDone.id)).comments).toEqual({ [c.id]: first.row.id });
    expect((await svc.idsForTask(A, t1.id)).comments).toEqual({});
    const again = await svc.create(A, { commentId: c.id });
    expect(again).toMatchObject({ created: false, row: { id: first.row.id, task: { id: tDone.id } } });
    expect((await prisma.bookmark.findUniqueOrThrow({ where: { id: first.row.id } })).taskId).toBe(tDone.id);
  });

  it('deleting the task for good removes its bookmarks', async () => {
    const c = await comment(t1.id, B.id, 'x');
    await svc.create(A, { taskId: t1.id });
    await svc.create(A, { commentId: c.id });
    await prisma.comment.deleteMany({ where: { taskId: t1.id } });
    await prisma.task.delete({ where: { id: t1.id } });
    expect(await prisma.bookmark.count({ where: { userId: A.id } })).toBe(0);
  });
});
