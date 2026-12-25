import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { createCommentService } from '../../src/modules/tasks/comment-service';
import { createPrismaCommentRepository } from '../../src/modules/tasks/prisma-comment-repository';
import { createPrismaTaskLookup } from '../../src/modules/tasks/prisma-assignee-repository';
import { createPrismaCommentTaskLinks } from '../../src/modules/tasks/prisma-comment-tasks';
import { createPrismaTaskDuplicateSource } from '../../src/modules/tasks/prisma-task-duplicate-source';
import { createTaskDuplicateService } from '../../src/modules/tasks/task-duplicate';
import { createTaskMergeService } from '../../src/modules/task-merge/merge-service';
import type { ActivityService } from '../../src/modules/activity/activity-service';
import type { ProjectAccess } from '../../src/modules/projects/project-access';
import type { TaskService } from '../../src/modules/tasks/task-service';
import { portabilityProblems } from '../../src/lib/sql-portability';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Comment to task ("Make a task" under a comment) over the real database, through the real routes.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const links = createPrismaCommentTaskLinks(prisma);
const merges = createTaskMergeService({ prisma, timeZone: 'Asia/Muscat' });

let w: CompanyWorld;
let api: CompanyApp;
let todoPA = '';
let todoPB = '';
let commentTA1 = '';
let reply = '';

type Json = Record<string, unknown>;
type Ref = { id: string; key: string };
const data = (res: { json(): unknown }) => (res.json() as { data: Json }).data;
const make = async (sourceCommentId: string, title: string, viewer = w.as.ana, projectId = w.projects.PA, columnId = todoPA) =>
  api.post(viewer, '/tasks', { title, projectId, columnId, sourceCommentId });
/** The tasks each comment of a task shows this reader. */
const shown = async (viewer: CompanyWorld['as'][keyof CompanyWorld['as']], taskId: string) =>
  Object.fromEntries((data(await api.getRaw(viewer, `/tasks/${taskId}/comments`)) as unknown as { id: string; tasks?: Ref[] }[]).map((c) => [c.id, c.tasks?.map((t) => t.key) ?? []]));
const from = async (viewer: CompanyWorld['as'][keyof CompanyWorld['as']], taskId: string) => data(await api.getRaw(viewer, `/tasks/${taskId}`)).fromComment;

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  todoPA = (await prisma.kanbanColumn.findFirstOrThrow({ where: { projectId: w.projects.PA } })).id;
  todoPB = (await prisma.kanbanColumn.findFirstOrThrow({ where: { projectId: w.projects.PB } })).id;
  commentTA1 = (await prisma.comment.findFirstOrThrow({ where: { taskId: w.tasks.TA1 } })).id;
  reply = (await prisma.comment.create({ data: { taskId: w.tasks.TA1, userId: w.people.cat, parentId: commentTA1, body: 'Order the filters too' } })).id;
  api = await buildCompanyApp(prisma, (base) => {
    const projectAccess = base.projectAccess as ProjectAccess;
    const source = createPrismaTaskDuplicateSource(prisma);
    return {
      commentTasks: links,
      commentService: createCommentService({ repo: createPrismaCommentRepository(prisma), taskLookup: createPrismaTaskLookup(prisma) }),
      recordTaskActivity: async ({ taskId, userId, action, meta }) => {
        const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
        await (base.activityService as ActivityService).record({ taskId, projectId: t?.projectId ?? null, userId: userId ?? null, action, meta } as never);
      },
      taskDuplicateService: createTaskDuplicateService({
        ...source,
        canViewTask: (actor, id) => projectAccess.canViewTask(actor.id, actor.roles, id),
        readFile: async () => null,
        uploadFile: async () => { throw new Error('no files'); },
        recordActivity: async () => {},
        pipeline: { taskService: base.taskService as TaskService, scopeOf: (a) => projectAccess.accessibleProjectIds(a.id, a.roles) },
        timeZone: 'Asia/Muscat',
      }),
    };
  });
});

afterAll(async () => {
  await api?.close();
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('Make a task from a comment (real database)', () => {
  it('from a comment and from a reply: the links both ways, the comment unchanged, a line in both histories', async () => {
    const before = await prisma.comment.findUniqueOrThrow({ where: { id: commentTA1 } });
    const a = await make(commentTA1, 'Check the pump');
    const b = await make(reply, 'Order the filters');
    const c = await make(commentTA1, 'Check it again');
    expect([a.statusCode, b.statusCode, c.statusCode], a.body).toEqual([201, 201, 201]);
    expect(await shown(w.as.ana, w.tasks.TA1)).toEqual({ [commentTA1]: [data(a).key, data(c).key], [reply]: [data(b).key] });
    expect(await from(w.as.ana, data(b).id as string)).toEqual({ id: w.tasks.TA1, key: `TA1${w.tag.toUpperCase()}-1`, commentId: reply });
    expect(await prisma.comment.findUniqueOrThrow({ where: { id: commentTA1 } })).toEqual(before);
    const history = await prisma.activity.findMany({ where: { action: { in: ['FROM_COMMENT', 'COMMENT_TO_TASK'] }, projectId: w.projects.PA } });
    expect(history.filter((h) => h.action === 'FROM_COMMENT')).toHaveLength(3);
    expect(history.filter((h) => h.action === 'COMMENT_TO_TASK' && h.taskId === w.tasks.TA1)).toHaveLength(3);
    // Lists never carry the link.
    expect((await api.getRaw(w.as.ana, `/tasks?projectId=${w.projects.PA}`)).body).not.toContain('sourceCommentId');
  });

  it('refused: a comment of a task the person can’t open, a deleted one, one of another project — nothing is made', async () => {
    const count = () => prisma.task.count({ where: { projectId: { in: Object.values(w.projects) } } });
    const before = await count();
    const commentTB1 = (await prisma.comment.findFirstOrThrow({ where: { taskId: w.tasks.TB1 } })).id;
    const gone = (await prisma.comment.create({ data: { taskId: w.tasks.TA1, userId: w.people.ana, body: 'gone', deletedAt: new Date() } })).id;
    const hidden = await make(commentTB1, 'x');
    expect(hidden.statusCode).toBe(400);
    expect(hidden.json()).toEqual((await make(gone, 'x')).json());
    // cat may open both projects, but the comment is on PB's task.
    const elsewhere = await make(commentTB1, 'x', w.as.cat);
    expect(elsewhere.statusCode).toBe(400);
    expect(elsewhere.body).toContain('another project');
    expect(await count()).toBe(before);
  });

  it('a task moved to a project the reader can’t open isn’t named to them, either way', async () => {
    const m = data(await make(commentTA1, 'Moves away', w.as.cat));
    await prisma.task.update({ where: { id: m.id as string }, data: { projectId: w.projects.PB, columnId: todoPB } });
    expect((await shown(w.as.cat, w.tasks.TA1))[commentTA1]).toContain(m.key);
    expect((await shown(w.as.ana, w.tasks.TA1))[commentTA1]).not.toContain(m.key);
    expect(await from(w.as.ben, m.id as string)).toBeNull();
    expect(await from(w.as.cat, m.id as string)).toMatchObject({ id: w.tasks.TA1 });
  });

  it('a deleted task isn’t shown (admins too), and is again once restored; a deleted source task isn’t named', async () => {
    const m = data(await make(reply, 'To delete'));
    const id = m.id as string;
    await prisma.task.update({ where: { id }, data: { deletedAt: new Date() } });
    expect((await shown(w.as.ana, w.tasks.TA1))[reply]).not.toContain(m.key);
    expect((await shown(w.as.admin, w.tasks.TA1))[reply]).not.toContain(m.key);
    await prisma.task.update({ where: { id }, data: { deletedAt: null } });
    expect((await shown(w.as.ana, w.tasks.TA1))[reply]).toContain(m.key);
    await prisma.task.update({ where: { id: w.tasks.TA1 }, data: { deletedAt: new Date() } });
    expect(await from(w.as.admin, id)).toBeNull();
    await prisma.task.update({ where: { id: w.tasks.TA1 }, data: { deletedAt: null } });
  });

  it('a deleted comment: the task still names the task, without a comment to go to', async () => {
    const c = await prisma.comment.create({ data: { taskId: w.tasks.TA1, userId: w.people.ana, body: 'Ask Acme' } });
    const m = data(await make(c.id, 'Ask Acme'));
    await prisma.comment.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
    expect(await from(w.as.ana, m.id as string)).toEqual({ id: w.tasks.TA1, key: `TA1${w.tag.toUpperCase()}-1`, commentId: null });
  });

  it('merged tasks: both links lead to the main task; merged together there is no link to itself', async () => {
    const main = await prisma.task.create({ data: { key: `MAIN${w.tag.toUpperCase()}-1`, title: 'Main', projectId: w.projects.PA, columnId: todoPA, createdById: w.people.admin } });
    const made = data(await make(reply, 'Will be merged'));
    await merges.merge({ id: w.people.admin, roles: ['ADMIN'] }, { taskIds: [main.id, made.id as string], mainTaskId: main.id });
    const keys = (await shown(w.as.ana, w.tasks.TA1))[reply]!;
    expect(keys).toContain(main.key);
    expect(keys).not.toContain(made.key);
    // The source task and a task made from its comment, merged into one.
    const src = await prisma.task.create({ data: { key: `SRC${w.tag.toUpperCase()}-1`, title: 'Src', projectId: w.projects.PA, columnId: todoPA, createdById: w.people.admin, comments: { create: { userId: w.people.ana, body: 'Do it' } } }, include: { comments: true } });
    const own = data(await make(src.comments[0]!.id, 'Do it', w.as.admin));
    await merges.merge({ id: w.people.admin, roles: ['ADMIN'] }, { taskIds: [src.id, own.id as string], mainTaskId: src.id });
    expect((await shown(w.as.admin, src.id))[src.comments[0]!.id]).toEqual([]);
    expect(await from(w.as.admin, src.id)).toBeNull();
  });

  it('a duplicate doesn’t take the link, even when asked to', async () => {
    const m = data(await make(reply, 'Original'));
    const res = await api.post(w.as.ana, `/tasks/${m.id as string}/duplicate`, { title: 'Copy', projectId: w.projects.PA, sourceCommentId: reply });
    expect(res.statusCode, res.body).toBe(201);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: data(res).id as string } })).toMatchObject({ sourceCommentId: null, duplicatedFromId: m.id });
  });

  it('the source task really erased: the made task stays, its link cleared', async () => {
    const src = await prisma.task.create({ data: { key: `ER${w.tag.toUpperCase()}-1`, title: 'Src', projectId: w.projects.PA, columnId: todoPA, createdById: w.people.admin, comments: { create: { userId: w.people.ana, body: 'Do it' } } }, include: { comments: true } });
    const m = data(await make(src.comments[0]!.id, 'Do it', w.as.admin));
    // A comment that ended up on the very task made from it (a merge can do that) doesn't stop the erase either.
    await prisma.task.update({ where: { id: src.id }, data: { sourceCommentId: src.comments[0]!.id } });
    await prisma.task.deleteMany({ where: { id: src.id } });
    expect(await prisma.task.findUniqueOrThrow({ where: { id: m.id as string } })).toMatchObject({ sourceCommentId: null });
  });

  it('the migration: a nullable column with its index and link, nothing one of the two databases would refuse', async () => {
    const sql = readFileSync(resolve(__dirname, '../../prisma/migrations/20261231100000_comment_to_task/migration.sql'), 'utf8');
    expect(portabilityProblems(sql)).toEqual([]);
    const rows = await prisma.$queryRawUnsafe<{ rule: string }[]>("SELECT DELETE_RULE AS rule FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE() AND constraint_name = 'tasks_sourceCommentId_fkey'");
    expect(rows).toEqual([{ rule: 'SET NULL' }]);
  });
});
