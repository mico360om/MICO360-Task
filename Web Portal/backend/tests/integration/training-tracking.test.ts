import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { HttpError } from '../../src/lib/http-errors';
import { validationErrorBody } from '../../src/lib/validation-errors';
import { shiftDayKey, todayKey } from '../../src/lib/due-date';
import { createTokenService } from '../../src/modules/auth/token-service';
import { createAuthGuard } from '../../src/modules/auth/auth-guard';
import { trainingContext } from '../../src/modules/training/training-context';
import { createTrainingFileStore } from '../../src/modules/training/training-files';
import { createTrainingTracking } from '../../src/modules/training/training-tracking';
import { createCourseReminders } from '../../src/modules/training/training-course-remind';
import { registerTrainingTrackingRoutes } from '../../src/modules/training/training-tracking-routes';
import type { RemindPreview, RemindProgress, TrackList, TrackOptions, TrackPerson } from '../../src/modules/training/training-types';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Learning Hub tracking (28 Dec 2026) on a real database: the list, its filters and totals for every kind of reader;
// one person with their modules; the files; reminders — who may send, who is skipped, once a day, one message a
// person, two servers at once, a restart, a failing email.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL!);
const TZ = 'Asia/Muscat';
const today = todayKey(TZ);
let w: CompanyWorld;
let app: FastifyInstance;
let clientId: string;
let deptId: string;
let safety: string;
let meetings: string;
let archived: string;
const notices: { userId: string; type: string; title: string; body: string | null; entityType: string | null; entityId: string | null; noEmail: boolean }[] = [];
const emails: { userId: string; courses: string[]; note: string | null; link: string }[] = [];
const audits: { action: string; newValue?: unknown }[] = [];
let mail: 'on' | 'off' | 'fails' = 'on';
let bell: 'on' | 'fails' | 'muted' = 'on';
const tokens = createTokenService({ accessSecret: 'track-access', refreshSecret: 'track-refresh', accessTtl: 900, refreshTtl: 1000, refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} } });
const ctx = trainingContext({
  prisma,
  files: createTrainingFileStore(join(mkdtempSync(join(tmpdir(), 'track-')), 'training-files')),
  timeZone: TZ,
  appUrl: 'http://localhost:5173',
  notify: async (n, opts) => {
    if (bell === 'fails') throw new Error('no bell');
    if (bell === 'muted') return null;
    notices.push({ userId: n.userId, type: n.type, title: n.title, body: n.body, entityType: n.entityType, entityId: n.entityId, noEmail: opts?.noEmail === true });
  },
  rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }, step1Days: 3, step2Days: 5 }),
  audit: async (e) => void audits.push(e),
  courseReminderEmail: {
    ready: () => mail !== 'off',
    send: async (to, p) => {
      if (mail === 'fails') throw new Error('no mail');
      emails.push({ userId: to.userId, courses: p.courses.map((c) => c.courseTitle), note: p.note, link: p.link });
      return 'sent';
    },
  },
});
const tracking = createTrainingTracking(ctx);
const reminders = createCourseReminders(ctx, tracking);
const other = createCourseReminders(ctx, tracking);

type Who = 'admin' | 'ana' | 'amy' | 'ben' | 'bob' | 'client';
const idOf = (who: Who) => (who === 'client' ? clientId : w.people[who]);
async function call(who: Who, method: 'GET' | 'POST', path: string, payload?: object) {
  const roles = who === 'client' ? ['CLIENT'] : who === 'admin' ? ['ADMIN'] : ['EMPLOYEE'];
  const { accessToken } = await tokens.issueTokens({ id: idOf(who), roles });
  return app.inject({ method, url: `/api/v1/training/tracking${path}`, headers: { authorization: `Bearer ${accessToken}` }, ...(payload ? { payload } : {}) });
}
async function data<T>(who: Who, method: 'GET' | 'POST', path: string, payload?: object): Promise<T> {
  const res = await call(who, method, path, payload);
  if (res.statusCode >= 300) throw new Error(`${method} ${path} as ${who} → ${res.statusCode}: ${res.body}`);
  return (res.json() as { data: T }).data;
}
const list = (who: Who, q = '') => data<TrackList>(who, 'GET', `?q=${encodeURIComponent('')}${q}`);

async function enrol(userId: string, courseId: string, o: { completed?: boolean; started?: boolean; self?: boolean } = {}) {
  await prisma.trainingEnrolment.create({ data: { userId, courseId, selfStarted: o.self ?? false, startedAt: o.started || o.completed ? new Date() : null, lastActivityAt: o.started ? new Date() : null, completedAt: o.completed ? new Date() : null, completedVersion: o.completed ? 1 : null, progressPct: o.completed ? 100 : 0 } });
}
async function assign(userId: string, courseId: string, mandatory: boolean, dueDay: string | null) {
  const a = await prisma.trainingAssignment.create({ data: { courseId, targetKind: 'USER', targetId: userId, mandatory, dueDay, createdById: w.people.admin } });
  await prisma.trainingAssignee.create({ data: { assignmentId: a.id, userId, courseId, mandatory, dueDay } });
}
async function course(title: string, status = 'PUBLISHED') {
  const c = await prisma.trainingCourse.create({ data: { title: `${title} ${w.tag}`, moduleKey: 'tasks', audience: 'STAFF', status, publishedAt: new Date() } });
  await prisma.trainingLesson.createMany({ data: [0, 1].map((position) => ({ courseId: c.id, kind: 'GUIDE', title: `Lesson ${position + 1}`, position })) });
  return c.id;
}

beforeAll(async () => {
  w = await buildCompanyWorld(prisma);
  await prisma.user.update({ where: { id: w.people.amy }, data: { trainingManager: true } });
  const role = await prisma.role.upsert({ where: { name: 'CLIENT' }, create: { name: 'CLIENT' }, update: {} });
  clientId = (await prisma.user.create({ data: { email: `client.${w.tag}@world.test`, username: `client_${w.tag}`, passwordHash: 'x', firstName: 'Client', lastName: w.tag, roles: { create: { roleId: role.id } } } })).id;
  deptId = (await prisma.department.create({ data: { name: `Field ${w.tag}` } })).id;
  await prisma.user.update({ where: { id: w.people.ana }, data: { departmentId: deptId } });
  safety = await course('Safety');
  meetings = await course('Meetings');
  archived = await course('Old', 'ARCHIVED');
  const P = w.people;
  await enrol(P.ana, safety, { started: true });
  await assign(P.ana, safety, true, shiftDayKey(today, -3));
  const first = await prisma.trainingLesson.findFirst({ where: { courseId: safety, position: 0 } });
  await prisma.trainingProgress.create({ data: { userId: P.ana, courseId: safety, lessonId: first!.id, doneAt: new Date() } });
  await enrol(P.ana, meetings);
  await assign(P.ana, meetings, false, shiftDayKey(today, 9));
  await enrol(P.ben, safety);
  await assign(P.ben, safety, true, null);
  await enrol(P.bob, safety, { completed: true });
  await assign(P.bob, safety, true, null);
  await enrol(P.amy, meetings, { started: true, self: true });
  await enrol(P.ana, archived, { started: true });
  await assign(P.ana, archived, false, null);

  const guard = createAuthGuard(tokens);
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send(validationErrorBody(err));
    return reply.status(500).send({ error: { code: 'ERROR', message: (err as Error).message } });
  });
  await app.register(async (api) => registerTrainingTrackingRoutes(api, { tracking, reminders, guard, userName: async () => 'Admin' }), { prefix: '/api/v1' });
  await app.ready();
});
afterAll(async () => {
  const courseId = { in: [safety, meetings, archived].filter(Boolean) };
  await prisma.trainingCourseReminder.deleteMany({ where: { courseId } });
  await prisma.trainingAssignee.deleteMany({ where: { courseId } });
  await prisma.trainingAssignment.deleteMany({ where: { courseId } });
  await prisma.trainingProgress.deleteMany({ where: { courseId } });
  await prisma.trainingEnrolment.deleteMany({ where: { courseId } });
  await prisma.trainingCourse.deleteMany({ where: { id: courseId } });
  await prisma.user.updateMany({ where: { departmentId: deptId }, data: { departmentId: null } });
  await prisma.department.deleteMany({ where: { id: deptId } });
  await prisma.user.deleteMany({ where: { id: clientId } });
  await dropCompanyWorld(prisma, w);
  await app?.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await reminders.idle();
  await prisma.trainingCourseReminder.deleteMany({ where: { courseId: { in: [safety, meetings, archived] } } });
  notices.length = emails.length = audits.length = 0;
  mail = bell = 'on';
});

describe('the list', () => {
  it('an administrator sees everyone: status, progress, lessons, due, the most urgent first', async () => {
    const l = await list('admin', `&courseId=${safety}`);
    expect(l).toMatchObject({ scope: 'ALL', canRemind: true, total: 3, page: 1, pageSize: 50 });
    expect(l.totals).toMatchObject({ rows: 3, people: 3, assigned: 3, notStarted: 1, inProgress: 1, completed: 1, overdue: 1, completionRate: 33 });
    const [ana, ben, bob] = l.rows;
    expect(ana).toMatchObject({ userId: w.people.ana, status: 'IN_PROGRESS', overdue: true, daysLate: 3, progressPct: 50, lessonsDone: 1, lessonsLeft: 1, mandatory: true, department: `Field ${w.tag}`, skip: null, lastReminded: null });
    expect(ana!.companies).toHaveLength(1);
    expect(ana!.lastActivityAt).toBeTruthy();
    expect(ben).toMatchObject({ userId: w.people.ben, status: 'NOT_STARTED', lessonsLeft: 2, skip: null });
    expect(bob).toMatchObject({ userId: w.people.bob, status: 'COMPLETED', progressPct: 100, lessonsLeft: 0, skip: 'completed' });
  });
  it('the filters: status (the tiles stay whole), company, department, person, search, page', async () => {
    const overdue = await list('admin', `&courseId=${safety}&status=overdue`);
    expect(overdue.rows.map((r) => r.userId)).toEqual([w.people.ana]);
    expect(overdue.totals.rows).toBe(3);
    expect((await list('admin', `&courseId=${safety}&companyId=${w.companies.B}`)).rows.map((r) => r.userId).sort()).toEqual([w.people.ben, w.people.bob].sort());
    expect((await list('admin', `&departmentId=${deptId}`)).total).toBe(3);
    expect((await list('admin', `&userId=${w.people.amy}`)).rows).toMatchObject([{ assigned: false, skip: 'notAssigned' }]);
    expect((await data<TrackList>('admin', 'GET', `?courseId=${safety}&q=zzz-nobody`)).total).toBe(0);
    // The box searches the person and the course, together too.
    expect((await data<TrackList>('admin', 'GET', `?departmentId=${deptId}&q=safety`)).rows.map((r) => r.courseId)).toEqual([safety]);
    expect((await list('admin', `&courseId=${safety}&page=99`)).page).toBe(1);
    expect((await call('admin', 'GET', '?status=wrong')).statusCode).toBe(400);
    expect((await call('admin', 'GET', '?courseId=missing')).statusCode).toBe(404);
  });
  it('a Training manager sees her companies only; another company’s filter finds nobody; an employee and a client are refused', async () => {
    const l = await list('amy', `&courseId=${safety}`);
    expect(l).toMatchObject({ scope: 'COMPANIES', canRemind: true });
    expect(l.rows.map((r) => r.userId)).toEqual([w.people.ana]);
    expect((await list('amy', `&companyId=${w.companies.B}`)).total).toBe(0);
    expect((await call('amy', 'GET', `/person/${w.people.ben}`)).statusCode).toBe(404);
    const o = await data<TrackOptions>('amy', 'GET', '/options');
    expect(o.companies.map((c) => c.id)).toEqual([w.companies.A]);
    expect(o.people.map((p) => p.id)).not.toContain(w.people.ben);
    for (const who of ['bob', 'client'] as const) {
      const employee = await call(who, 'GET', '');
      expect([403, 404]).toContain(employee.statusCode);
    }
  });
  it('one person: their courses with the lessons done and left', async () => {
    const p = await data<TrackPerson>('admin', 'GET', `/person/${w.people.ana}`);
    expect(p.courses).toHaveLength(3);
    expect(p.courses[0]!.units).toEqual([{ moduleTitle: null, done: 1, left: 1, lessons: [expect.objectContaining({ lessonTitle: 'Lesson 1', done: true }), expect.objectContaining({ lessonTitle: 'Lesson 2', done: false })] }]);
    expect(p.courses.find((c) => c.courseId === archived)!.skip).toBe('courseOff');
  });
  it('the files', async () => {
    for (const [ext, head] of [['xlsx', 'PK'], ['pdf', '%PDF']] as const) {
      const res = await call('admin', 'GET', `/export.${ext}?courseId=${safety}&status=overdue`);
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.subarray(0, head.length).toString()).toBe(head);
      expect(res.headers['content-disposition']).toContain('Learning Hub tracking');
    }
    expect([403, 404]).toContain((await call('bob', 'GET', '/export.pdf')).statusCode);
  });
});

describe('reminders', () => {
  const send = async (who: Who, body: object) => {
    const p = await data<RemindProgress>(who, 'POST', '/remind', body);
    await reminders.idle();
    return data<RemindProgress>(who, 'GET', `/remind/${p.batchId}`);
  };
  it('everyone in the filtered list: one message a person, naming their courses; the list says when', async () => {
    const filter = { userId: w.people.ana };
    expect(await data<RemindPreview>('admin', 'POST', '/remind/preview', { filter })).toEqual({ people: 1, courses: 2, emailOn: true, skipped: [{ reason: 'courseOff', count: 1 }] });
    const p = await send('admin', { filter, note: '  Before\u202E Thursday ' });
    expect(p).toMatchObject({ people: 1, done: true, sent: 1, skipped: 0, failed: 0, emailFailed: 0 });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ userId: w.people.ana, type: 'TRAINING_REMINDER', entityType: 'training-my', entityId: null, noEmail: true });
    expect(emails).toEqual([{ userId: w.people.ana, courses: [`Safety ${w.tag}`, `Meetings ${w.tag}`], note: 'Before Thursday', link: '/training' }]);
    expect(audits).toMatchObject([{ action: 'training.reminder.send', newValue: { people: 1, note: 'Before Thursday' } }]);
    const row = (await list('admin', `&courseId=${safety}&userId=${w.people.ana}`)).rows[0]!;
    expect(row).toMatchObject({ skip: 'today', lastReminded: { automatic: false } });
  });
  it('one row: the notice opens the course; the same person and course once a day', async () => {
    const rows = [{ userId: w.people.ben, courseId: safety }];
    expect((await send('admin', { rows })).sent).toBe(1);
    expect(notices[0]).toMatchObject({ entityType: 'training-course', entityId: safety });
    const again = await call('admin', 'POST', '/remind', { rows });
    expect(again.statusCode).toBe(409);
    expect(notices).toHaveLength(1);
    // The next day it can go again.
    await prisma.trainingCourseReminder.updateMany({ where: { userId: w.people.ben }, data: { day: shiftDayKey(today, -1) } });
    expect((await send('admin', { rows })).sent).toBe(1);
  });
  it('a Training manager reaches only her companies’ people, and sees only her own sendings', async () => {
    const rows = [{ userId: w.people.ana, courseId: safety }, { userId: w.people.ben, courseId: safety }];
    expect(await data<RemindPreview>('amy', 'POST', '/remind/preview', { rows })).toMatchObject({ people: 1, courses: 1 });
    await send('amy', { rows });
    expect(notices.map((n) => n.userId)).toEqual([w.people.ana]);
    const mine = await data<RemindProgress>('admin', 'POST', '/remind', { rows });
    await reminders.idle();
    expect((await call('amy', 'GET', `/remind/${mine.batchId}`)).statusCode).toBe(404);
    expect((await call('amy', 'POST', '/remind', { rows: [rows[1]] })).statusCode).toBe(409);
  });
  it('nobody else sends; empty and mixed requests are refused', async () => {
    const rows = [{ userId: w.people.ana, courseId: safety }];
    for (const who of ['bob', 'ben', 'client'] as const) expect([403, 404]).toContain((await call(who, 'POST', '/remind', { rows })).statusCode);
    expect((await call('admin', 'POST', '/remind', {})).statusCode).toBe(400);
    expect((await call('admin', 'POST', '/remind', { rows, filter: {} })).statusCode).toBe(400);
    expect((await call('admin', 'POST', '/remind', { rows, note: 'x'.repeat(301) })).statusCode).toBe(400);
    expect(notices).toHaveLength(0);
  });
  it('two people press Send together: each person gets one message', async () => {
    const rows = [{ userId: w.people.ana, courseId: safety }, { userId: w.people.ben, courseId: safety }];
    await Promise.allSettled([reminders.send(w.people.admin, { rows }, null), other.send(w.people.admin, { rows }, null)]);
    await Promise.all([reminders.idle(), other.idle()]);
    expect(notices.map((n) => n.userId).sort()).toEqual([w.people.ana, w.people.ben].sort());
  });
  it('left by a restart: sent once when taken up, by one of two servers; a cut-off one is failed, never sent twice', async () => {
    const old = new Date(Date.now() - 20 * 60_000);
    const base = { courseId: safety, day: today, kind: 'MANUAL', batchId: `b_${w.tag}`, sentById: w.people.admin };
    await prisma.trainingCourseReminder.createMany({ data: [{ ...base, userId: w.people.ana, state: 'QUEUED', createdAt: old, updatedAt: old }, { ...base, userId: w.people.ben, state: 'SENDING', createdAt: old, updatedAt: old }, { ...base, userId: w.people.bob, state: 'QUEUED', createdAt: old, updatedAt: old }] });
    await Promise.all([reminders.resume(), other.resume()]);
    expect(notices.map((n) => n.userId)).toEqual([w.people.ana]);
    const states = new Map((await prisma.trainingCourseReminder.findMany({ where: { batchId: base.batchId } })).map((r) => [r.userId, r.state]));
    expect(states).toEqual(new Map([[w.people.ana, 'SENT'], [w.people.ben, 'FAILED'], [w.people.bob, 'SKIPPED']]));
    // A failed one may be tried again the same day.
    expect((await send('admin', { rows: [{ userId: w.people.ben, courseId: safety }] })).sent).toBe(1);
  });
  it('email off or failing: the app’s notice still goes, and the result says so; nothing at all: failed, by name', async () => {
    const rows = [{ userId: w.people.ana, courseId: safety }];
    mail = 'fails';
    expect(await send('admin', { rows })).toMatchObject({ sent: 1, emailFailed: 1, failed: 0 });
    mail = 'off';
    expect((await data<RemindPreview>('admin', 'POST', '/remind/preview', { rows: [{ userId: w.people.ben, courseId: safety }] })).emailOn).toBe(false);
    bell = 'fails';
    const p = await send('admin', { rows: [{ userId: w.people.ben, courseId: safety }] });
    expect(p).toMatchObject({ sent: 0, failed: 1 });
    expect(p.failedNames).toHaveLength(1);
  });
  it('training notices turned off: the email alone counts; with no email either, it is not called sent', async () => {
    const rows = [{ userId: w.people.ana, courseId: safety }];
    bell = 'muted';
    expect(await send('admin', { rows })).toMatchObject({ sent: 1, failed: 0, emailFailed: 0 });
    mail = 'off';
    expect(await send('admin', { rows: [{ userId: w.people.ben, courseId: safety }] })).toMatchObject({ sent: 0, failed: 1 });
  });
  it('left over from an earlier day, or by someone who may no longer send to them: failed, not sent', async () => {
    const old = new Date(Date.now() - 20 * 60_000);
    const base = { courseId: safety, kind: 'MANUAL', state: 'QUEUED', createdAt: old, updatedAt: old };
    await prisma.trainingCourseReminder.createMany({ data: [
      { ...base, userId: w.people.ana, day: shiftDayKey(today, -1), batchId: `d_${w.tag}`, sentById: w.people.admin },
      { ...base, userId: w.people.ben, day: today, batchId: `e_${w.tag}`, sentById: w.people.amy },
      { ...base, userId: w.people.ana, day: today, batchId: `f_${w.tag}`, sentById: w.people.bob },
    ] });
    await reminders.resume();
    expect([...notices, ...emails]).toHaveLength(0);
    expect((await prisma.trainingCourseReminder.findMany({ where: { batchId: { in: [`d_${w.tag}`, `e_${w.tag}`, `f_${w.tag}`] } } })).map((r) => r.state)).toEqual(['FAILED', 'FAILED', 'FAILED']);
  });
});
