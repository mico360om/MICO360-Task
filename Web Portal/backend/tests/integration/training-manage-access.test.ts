import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { HttpError } from '../../src/lib/http-errors';
import { validationErrorBody } from '../../src/lib/validation-errors';
import { createTokenService } from '../../src/modules/auth/token-service';
import { createAuthGuard } from '../../src/modules/auth/auth-guard';
import { trainingContext } from '../../src/modules/training/training-context';
import { createTrainingFileStore } from '../../src/modules/training/training-files';
import { createTrainingSync } from '../../src/modules/training/training-sync';
import { createTrainingManage } from '../../src/modules/training/training-manage';
import { registerTrainingManageRoutes } from '../../src/modules/training/training-manage-routes';
import type { AssignmentRow, ManageCourse, ManageLesson, RuleRow } from '../../src/modules/training/training-types';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Learning Hub review (Dec 2026, owner: "content management remains restricted"): every Manage route — create, edit,
// publish, unpublish, archive, duplicate, delete, modules, lessons, steps, quizzes, files, assignments, onboarding rules,
// feedback, certificates — is refused (403, nothing written) for a plain employee, a project manager without the
// Training manager permission, a client and a Training manager whose account is stopped or whose permission was
// taken away; signed out it is 401. Administrators and Training managers may (the Training manager only for the
// people of her companies).
const url = process.env.TEST_DATABASE_URL!;
const prisma = new PrismaClient({ datasources: { db: { url } } });
const PNG = readFileSync(resolve(__dirname, '../../assets/logo-pdf.png'));

let w: CompanyWorld;
let app: FastifyInstance;
let filesDir: string;
let clientId: string;
const courseIds: string[] = [];
const tokenService = createTokenService({
  accessSecret: 'training-access-access',
  refreshSecret: 'training-access-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const ctx = trainingContext({
  prisma,
  files: createTrainingFileStore(join(mkdtempSync(join(tmpdir(), 'tma-')), 'training-files')),
  timeZone: 'Asia/Muscat',
  appUrl: 'http://localhost:5173',
  notify: async () => {},
  rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, step1Days: 3, step2Days: 5 }),
});
const manage = createTrainingManage(ctx, createTrainingSync(ctx));

type Who = 'admin' | 'ana' | 'amy' | 'ben' | 'cat' | 'client';
const idOf = (who: Who) => (who === 'client' ? clientId : w.people[who]);
const rolesOf = (who: Who) => (who === 'client' ? ['CLIENT'] : who === 'admin' ? ['ADMIN'] : ['EMPLOYEE']);
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
async function call(who: Who | null, method: Method, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (who) headers.authorization = `Bearer ${(await tokenService.issueTokens({ id: idOf(who), roles: rolesOf(who) })).accessToken}`;
  const res = await app.inject({ method, url: `/api/v1${path}`, headers, ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as { data?: unknown; error?: { code: string } }) : {} };
}
async function upload(who: Who | null, path: string) {
  const boundary = `----tma${Math.random().toString(16).slice(2)}`;
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nIMAGE\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n`),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const headers: Record<string, string> = { 'content-type': `multipart/form-data; boundary=${boundary}` };
  if (who) headers.authorization = `Bearer ${(await tokenService.issueTokens({ id: idOf(who), roles: rolesOf(who) })).accessToken}`;
  return (await app.inject({ method: 'POST', url: `/api/v1${path}`, headers, payload })).statusCode;
}
const data = async <T,>(p: ReturnType<typeof call>, status = 200): Promise<T> => {
  const r = await p;
  if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body.data as T;
};

/** Everything the Manage area can do, on real rows (so a refusal is the access rule, never a missing row). */
let ids: { course: string; draft: string; lesson: string; quiz: string; module: string; assignment: string; rule: string; file: string };
const routes = (): [Method, string, unknown?][] => [
  ['GET', '/training/manage/courses'],
  ['POST', '/training/manage/courses', { title: 'Sneaky', moduleKey: 'tasks', audience: 'STAFF', difficulty: 'BEGINNER' }],
  ['GET', `/training/manage/courses/${ids.course}`],
  ['PATCH', `/training/manage/courses/${ids.course}`, { title: 'Changed by someone else' }],
  ['DELETE', `/training/manage/courses/${ids.draft}`],
  ['POST', `/training/manage/courses/${ids.course}/publish`, {}],
  ['POST', `/training/manage/courses/${ids.course}/unpublish`, {}],
  ['POST', `/training/manage/courses/${ids.course}/archive`, {}],
  ['POST', `/training/manage/courses/${ids.course}/duplicate`, {}],
  ['POST', `/training/manage/courses/${ids.course}/modules`, { title: 'Sneaky module' }],
  ['PATCH', `/training/manage/modules/${ids.module}`, { title: 'Sneaky' }],
  ['POST', `/training/manage/modules/${ids.module}/remove`, {}],
  ['PUT', `/training/manage/courses/${ids.course}/module-order`, { moduleIds: [ids.module] }],
  ['POST', `/training/manage/courses/${ids.course}/lessons`, { kind: 'GUIDE', title: 'Sneaky lesson' }],
  ['PATCH', `/training/manage/lessons/${ids.lesson}`, { title: 'Sneaky' }],
  ['DELETE', `/training/manage/lessons/${ids.lesson}`],
  ['GET', `/training/manage/lessons/${ids.lesson}/delete-impact`],
  ['PUT', `/training/manage/courses/${ids.course}/lesson-order`, { lessonIds: [ids.quiz, ids.lesson] }],
  ['PUT', `/training/manage/lessons/${ids.lesson}/steps`, { steps: [{ title: 'Sneaky', body: '<p>x</p>' }] }],
  ['PUT', `/training/manage/lessons/${ids.quiz}/quiz`, { passMark: 0, maxAttempts: null, shuffle: false, timeLimitMinutes: null, drawCount: null, questions: [] }],
  ['DELETE', `/training/manage/files/${ids.file}`],
  ['GET', '/training/manage/options'],
  ['GET', '/training/manage/assignments'],
  ['POST', '/training/manage/assignments/preview', { courseIds: [ids.course], targetKind: 'GROUP', targetId: 'everyone', mandatory: false }],
  ['POST', '/training/manage/assignments', { courseIds: [ids.course], targetKind: 'GROUP', targetId: 'everyone', mandatory: false }],
  ['DELETE', `/training/manage/assignments/${ids.assignment}`],
  ['GET', '/training/manage/rules'],
  ['POST', '/training/manage/rules', { name: 'Sneaky', targetKind: 'GROUP', targetId: 'everyone', courseIds: [ids.course], mandatory: false, dueDays: null }],
  ['PATCH', `/training/manage/rules/${ids.rule}`, { name: 'Sneaky' }],
  ['DELETE', `/training/manage/rules/${ids.rule}`],
  ['GET', '/training/manage/feedback'],
  ['GET', '/training/manage/certificates'],
  ['GET', '/training/settings'],
  ['PUT', '/training/settings', { tourOff: [] }],
];

/** What a refused request must never have changed. */
async function snapshot() {
  const [courses, lessons, steps, modules, assignments, rules, files] = await Promise.all([
    prisma.trainingCourse.findMany({ where: { OR: [{ id: { in: courseIds } }, { title: { contains: 'Sneaky' } }] }, select: { id: true, title: true, status: true, updatedAt: true, version: true }, orderBy: { id: 'asc' } }),
    prisma.trainingLesson.findMany({ where: { courseId: { in: courseIds } }, select: { id: true, title: true, position: true, updatedAt: true }, orderBy: { id: 'asc' } }),
    prisma.trainingStep.findMany({ where: { lesson: { courseId: { in: courseIds } } }, select: { id: true, title: true }, orderBy: { id: 'asc' } }),
    prisma.trainingModule.findMany({ where: { courseId: { in: courseIds } }, select: { id: true, title: true, position: true, enabled: true }, orderBy: { id: 'asc' } }),
    prisma.trainingAssignment.findMany({ where: { courseId: { in: courseIds } }, select: { id: true, withdrawnAt: true }, orderBy: { id: 'asc' } }),
    prisma.trainingRule.findMany({ where: { id: ids.rule }, select: { id: true, name: true, active: true } }),
    prisma.trainingFile.findMany({ where: { courseId: { in: courseIds } }, select: { id: true }, orderBy: { id: 'asc' } }),
  ]);
  return JSON.stringify({ courses, lessons, steps, modules, assignments, rules, files });
}

beforeAll(async () => {
  w = await buildCompanyWorld(prisma);
  // Amy (company A) is a Training manager; Ben owns project PB (he runs a project, without the permission).
  await prisma.user.update({ where: { id: w.people.amy }, data: { trainingManager: true } });
  const role = await prisma.role.upsert({ where: { name: 'CLIENT' }, create: { name: 'CLIENT' }, update: {} });
  clientId = (await prisma.user.create({ data: { email: `client.tma.${w.tag}@world.test`, username: `client_tma_${w.tag}`, passwordHash: 'x', firstName: 'Client', lastName: w.tag, roles: { create: { roleId: role.id } } } })).id;
  await prisma.clientProjectGrant.create({ data: { userId: clientId, projectId: w.projects.PA, progress: true } });

  const guard = createAuthGuard(tokenService);
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send(validationErrorBody(err));
    return reply.status((err as { statusCode?: number }).statusCode ?? 500).send({ error: { code: 'ERROR', message: (err as Error).message } });
  });
  await app.register(
    async (api) => {
      await api.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
      await registerTrainingManageRoutes(api, { manage, guard });
    },
    { prefix: '/api/v1' },
  );
  filesDir = ctx.files.dir;

  // A published course with a module, a guide (with a picture), a quiz, an assignment and a rule; and a draft.
  const course = await data<ManageCourse>(call('admin', 'POST', '/training/manage/courses', { title: `Access check ${w.tag}`, moduleKey: 'tasks', audience: 'STAFF', difficulty: 'BEGINNER' }), 201);
  courseIds.push(course.id);
  const draft = await data<ManageCourse>(call('admin', 'POST', '/training/manage/courses', { title: `Access draft ${w.tag}`, moduleKey: 'tasks', audience: 'STAFF', difficulty: 'BEGINNER' }), 201);
  courseIds.push(draft.id);
  const withModule = await data<ManageCourse>(call('admin', 'POST', `/training/manage/courses/${course.id}/modules`, { title: 'Part one' }), 201);
  const moduleId = withModule.modules![0]!.id;
  const lesson = await data<ManageLesson>(call('admin', 'POST', `/training/manage/courses/${course.id}/lessons`, { kind: 'GUIDE', title: 'Read me', moduleId }), 201);
  await data(call('admin', 'PUT', `/training/manage/lessons/${lesson.id}/steps`, { steps: [{ title: 'One', body: '<p>Do this</p>' }] }));
  const quiz = await data<ManageLesson>(call('admin', 'POST', `/training/manage/courses/${course.id}/lessons`, { kind: 'QUIZ', title: 'Check', moduleId }), 201);
  await data(
    call('admin', 'PUT', `/training/manage/lessons/${quiz.id}/quiz`, {
      passMark: 70,
      maxAttempts: null,
      shuffle: false,
      timeLimitMinutes: null,
      drawCount: null,
      questions: [{ kind: 'TRUE_FALSE', prompt: 'Is this a check?', options: [{ text: 'True', correct: true }, { text: 'False', correct: false }] }],
    }),
  );
  await data(call('admin', 'POST', `/training/manage/courses/${course.id}/publish`, {}));
  const uploaded = await app.inject({
    method: 'POST',
    url: `/api/v1/training/manage/courses/${course.id}/files`,
    headers: {
      authorization: `Bearer ${(await tokenService.issueTokens({ id: w.people.admin, roles: ['ADMIN'] })).accessToken}`,
      'content-type': 'multipart/form-data; boundary=----seed',
    },
    payload: Buffer.concat([
      Buffer.from('------seed\r\nContent-Disposition: form-data; name="kind"\r\n\r\nIMAGE\r\n'),
      Buffer.from('------seed\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\n'),
      PNG,
      Buffer.from('\r\n------seed--\r\n'),
    ]),
  });
  expect(uploaded.statusCode).toBe(201);
  const file = (JSON.parse(uploaded.body) as { data: { id: string } }).data.id;
  const [assignment] = (await data<{ assignments: AssignmentRow[] }>(call('admin', 'POST', '/training/manage/assignments', { courseIds: [course.id], targetKind: 'USER', targetId: w.people.ana, mandatory: false }), 201)).assignments;
  const rule = await data<RuleRow>(call('admin', 'POST', '/training/manage/rules', { name: `Access rule ${w.tag}`, targetKind: 'GROUP', targetId: 'everyone', courseIds: [course.id], mandatory: false, dueDays: null }), 201);
  ids = { course: course.id, draft: draft.id, lesson: lesson.id, quiz: quiz.id, module: moduleId, assignment: assignment!.id, rule: rule.id, file };
});

afterAll(async () => {
  const users = [...Object.values(w.people), clientId];
  await prisma.trainingAssignee.deleteMany({ where: { OR: [{ courseId: { in: courseIds } }, { userId: { in: users } }] } });
  await prisma.trainingAssignment.deleteMany({ where: { courseId: { in: courseIds } } });
  await prisma.trainingRule.deleteMany({ where: { createdById: { in: users } } });
  await prisma.trainingEnrolment.deleteMany({ where: { OR: [{ courseId: { in: courseIds } }, { userId: { in: users } }] } });
  await prisma.trainingFile.deleteMany({ where: { OR: [{ courseId: { in: courseIds } }, { uploadedById: { in: users } }] } });
  await prisma.trainingCourse.deleteMany({ where: { OR: [{ id: { in: courseIds } }, { createdById: { in: users } }] } });
  await prisma.systemSetting.deleteMany({ where: { key: 'training.tour' } });
  await prisma.clientProjectGrant.deleteMany({ where: { userId: clientId } });
  await prisma.user.deleteMany({ where: { id: clientId } });
  await app.close();
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
  rmSync(filesDir, { recursive: true, force: true });
});

describe('Learning Hub Manage: only administrators and Training managers', () => {
  it('a plain employee, a project manager without the permission and a client are refused on every Manage route; nothing changes', async () => {
    const before = await snapshot();
    for (const who of ['ana', 'ben', 'client'] as const) {
      for (const [m, p, b] of routes()) expect((await call(who, m, p, b)).status, `${who} ${m} ${p}`).toBe(403);
      expect(await upload(who, `/training/manage/courses/${ids.course}/files`), `${who} upload`).toBe(403);
      expect(await upload(who, '/training/manage/signatures'), `${who} signature`).toBe(403);
    }
    expect(await snapshot()).toBe(before);
  });

  it('signed out: every Manage route answers 401 and nothing changes', async () => {
    const before = await snapshot();
    for (const [m, p, b] of routes()) expect((await call(null, m, p, b)).status, `${m} ${p}`).toBe(401);
    expect(await upload(null, `/training/manage/courses/${ids.course}/files`)).toBe(401);
    expect(await snapshot()).toBe(before);
  });

  it('a Training manager whose permission is taken away, or whose account is stopped, is refused at once', async () => {
    expect((await call('amy', 'GET', '/training/manage/courses')).status).toBe(200);
    const before = await snapshot();
    await prisma.user.update({ where: { id: w.people.amy }, data: { trainingManager: false } });
    try {
      for (const [m, p, b] of routes()) expect((await call('amy', m, p, b)).status, `no permission ${m} ${p}`).toBe(403);
    } finally {
      await prisma.user.update({ where: { id: w.people.amy }, data: { trainingManager: true } });
    }
    await prisma.user.update({ where: { id: w.people.amy }, data: { status: 'SUSPENDED' } });
    try {
      for (const [m, p, b] of routes().slice(0, 6)) expect((await call('amy', m, p, b)).status, `stopped ${m} ${p}`).toBe(403);
    } finally {
      await prisma.user.update({ where: { id: w.people.amy }, data: { status: 'ACTIVE' } });
    }
    expect(await snapshot()).toBe(before);
  });

  it('a Training manager manages courses, but assigns only inside her companies; the settings stay with administrators', async () => {
    // Courses: allowed (one shared catalogue, owner answer 11 Nov).
    const edited = await data<ManageCourse>(call('amy', 'PATCH', `/training/manage/courses/${ids.course}`, { summary: 'Checked by the Training manager.' }));
    expect(edited.summary).toBe('Checked by the Training manager.');
    const copy = await data<ManageCourse>(call('amy', 'POST', `/training/manage/courses/${ids.course}/duplicate`, {}), 201);
    courseIds.push(copy.id);
    expect(copy.status).toBe('DRAFT');
    // People outside her companies (Ben and Bob are in company B only): refused, nothing written.
    const before = await prisma.trainingAssignment.count({ where: { courseId: ids.course } });
    expect((await call('amy', 'POST', '/training/manage/assignments', { courseIds: [ids.course], targetKind: 'USER', targetId: w.people.ben, mandatory: false })).status).toBe(400);
    expect((await call('amy', 'POST', '/training/manage/assignments', { courseIds: [ids.course], targetKind: 'COMPANY', targetId: w.companies.B, mandatory: false })).status).toBe(403);
    expect(await prisma.trainingAssignment.count({ where: { courseId: ids.course } })).toBe(before);
    // Her options list only her companies' people.
    const options = await data<{ people: { id: string }[] }>(call('amy', 'GET', '/training/manage/options'));
    expect(options.people.map((p) => p.id)).not.toContain(w.people.ben);
    expect(options.people.map((p) => p.id)).toContain(w.people.ana);
    // The site's tour settings are for administrators only.
    expect((await call('amy', 'GET', '/training/settings')).status).toBe(403);
    expect((await call('admin', 'GET', '/training/settings')).status).toBe(200);
  });

  it('an administrator may do everything (publish, unpublish, archive, delete a draft)', async () => {
    expect((await call('admin', 'POST', `/training/manage/courses/${ids.course}/unpublish`, {})).status).toBe(200);
    expect((await call('admin', 'POST', `/training/manage/courses/${ids.course}/publish`, { change: 'MINOR' })).status).toBe(200);
    expect((await call('admin', 'DELETE', `/training/manage/courses/${ids.draft}`)).status).toBe(204);
    expect((await call('admin', 'POST', `/training/manage/courses/${ids.course}/archive`, {})).status).toBe(200);
  });
});
