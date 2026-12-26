import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testPrisma } from './test-prisma';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { HttpError } from '../../src/lib/http-errors';
import { validationErrorBody } from '../../src/lib/validation-errors';
import { createTokenService } from '../../src/modules/auth/token-service';
import { createAuthGuard } from '../../src/modules/auth/auth-guard';
import { createAiFeatureService } from '../../src/modules/ai/ai-feature-service';
import { createMemoryAiConfigRepository } from '../../src/modules/ai/ai-config-repository';
import { createSettingsService } from '../../src/modules/settings/settings-service';
import { trainingContext } from '../../src/modules/training/training-context';
import { createTrainingFileStore } from '../../src/modules/training/training-files';
import { createTrainingSync } from '../../src/modules/training/training-sync';
import { createTrainingLearner } from '../../src/modules/training/training-learner';
import { createCourseHelper, type AskAnswer } from '../../src/modules/training/training-ask';
import { registerTrainingAskRoutes } from '../../src/modules/training/training-ask-routes';

// Requires a running MySQL (TEST_DATABASE_URL) with migrations applied. The AI provider is made up (fetch is ours).
// Learning Hub helper on a real database: what is read is only what the person can open now (a module hidden from
// them, a locked lesson, another company's or a clients' course never), a quiz never, clients refused, nothing saved.
const prisma = testPrisma(process.env.TEST_DATABASE_URL!);
const filesDir = join(mkdtempSync(join(tmpdir(), 'task-')), 'training-files');
const tokenService = createTokenService({
  accessSecret: 'training-ask-access',
  refreshSecret: 'training-ask-refresh',
  accessTtl: 3600,
  refreshTtl: 7200,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const ctx = trainingContext({
  prisma,
  files: createTrainingFileStore(filesDir),
  timeZone: 'Asia/Muscat',
  appUrl: 'http://localhost:5173',
  now: () => new Date(),
  notify: async () => undefined,
  rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, step1Days: 3, step2Days: 5 }),
});
const learner = createTrainingLearner(ctx, createTrainingSync(ctx));

/** What the made-up provider was sent, and what it answers. */
const sent: string[] = [];
const counted: { feature: string; ok: boolean }[] = [];
let answer: unknown;
let hold: ((signal: AbortSignal | null | undefined) => Promise<void>) | null = null;
const ai = createAiFeatureService({
  repo: createMemoryAiConfigRepository({
    providers: [{ id: 'p', name: 'P', kind: 'openai', apiBaseUrl: 'https://ai.example.com/v1', apiKey: 'k', enabled: true, createdAt: '', updatedAt: '' }],
    models: [{ id: 'm', providerId: 'p', modelKey: 'm', displayName: 'M', capabilities: ['chat'], parameters: {}, concurrencyLimit: 4, enabled: true, available: true, createdAt: '', updatedAt: '' }],
    defaults: { chat: 'm' },
  }),
  fetchImpl: (async (_url: string, init?: RequestInit) => {
    sent.push(String(init!.body));
    if (hold) await hold(init!.signal);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch,
  limits: { perMinute: 6, perDay: 1000 },
  featureUsage: { record: async (r: { feature: string; ok: boolean }) => void counted.push({ feature: r.feature, ok: r.ok }) } as never,
});
const switches = new Map<string, unknown>();
const settings = createSettingsService({
  settings: { getAll: async () => [...switches].map(([key, value]) => ({ key, value })), set: async (key: string, value: unknown) => { switches.set(key, value); return { key, value }; } } as never,
});

let w: CompanyWorld;
let app: FastifyInstance;
let clientId: string;
const courseIds: string[] = [];
type Who = 'admin' | 'ana' | 'amy' | 'ben' | 'bob' | 'cat' | 'client';
const token = async (who: Who) =>
  (await tokenService.issueTokens({ id: who === 'client' ? clientId : w.people[who], roles: who === 'client' ? ['CLIENT'] : who === 'admin' ? ['ADMIN'] : ['EMPLOYEE'] })).accessToken;
async function ask(who: Who, lessonId: string, question = 'How do I press the zebra button?', query = '') {
  const res = await app.inject({ method: 'POST', url: `/api/v1/training/lessons/${lessonId}/ask${query}`, headers: { authorization: `Bearer ${await token(who)}` }, payload: { question } });
  const body = JSON.parse(res.body) as { data?: AskAnswer; error?: { code: string; message: string } };
  return { status: res.statusCode, data: body.data, error: body.error, headers: res.headers };
}
interface L { kind: 'GUIDE' | 'QUIZ' | 'VIDEO'; title: string; body?: string; steps?: string[]; moduleId?: string; secret?: string }
async function course(title: string, o: Record<string, unknown>, lessons: L[], modules: { title: string; roleKeys: string[] }[] = []) {
  const c = await prisma.trainingCourse.create({ data: { title: `${title} ${w.tag}`, moduleKey: 'tasks', audience: 'STAFF', difficulty: 'BEGINNER', status: 'PUBLISHED', publishedAt: new Date(), ...o } as never });
  courseIds.push(c.id);
  const moduleIds: string[] = [];
  for (const [i, m] of modules.entries()) moduleIds.push((await prisma.trainingModule.create({ data: { courseId: c.id, position: i, title: m.title, moduleKey: 'tasks', roleKeys: m.roleKeys } as never })).id);
  const ids: string[] = [];
  for (const [i, l] of lessons.entries()) {
    const made = await prisma.trainingLesson.create({
      data: { courseId: c.id, position: i, kind: l.kind, title: l.title, minutes: 3, body: l.body ?? null, moduleId: l.moduleId ? moduleIds[Number(l.moduleId)]! : null, ...(l.steps ? { steps: { create: l.steps.map((s, k) => ({ position: k, title: `Step about ${s}`, body: `<p>Press ${s}.</p>` })) } } : {}) },
    });
    ids.push(made.id);
    if (l.secret) {
      const quiz = await prisma.trainingQuiz.create({ data: { lessonId: made.id, passMark: 50 } });
      await prisma.trainingQuestion.create({ data: { quizId: quiz.id, position: 0, kind: 'SINGLE', prompt: `${l.secret} prompt`, explanation: `${l.secret} explanation`, options: { create: [{ position: 0, text: `${l.secret} option`, correct: true }] } } });
    }
  }
  return { id: c.id, ids };
}
const steps = (lessonId: string) => prisma.trainingStep.findMany({ where: { lessonId }, orderBy: { position: 'asc' } });
const saved = async () => Promise.all([prisma.trainingEnrolment.count(), prisma.trainingProgress.count(), prisma.auditLog.count()]);

beforeAll(async () => {
  w = await buildCompanyWorld(prisma);
  await prisma.user.update({ where: { id: w.people.amy }, data: { trainingManager: true } });
  const role = await prisma.role.upsert({ where: { name: 'CLIENT' }, create: { name: 'CLIENT' }, update: {} });
  clientId = (await prisma.user.create({ data: { email: `aclient.${w.tag}@world.test`, username: `aclient_${w.tag}`, passwordHash: 'x', firstName: 'Client', lastName: w.tag, roles: { create: { roleId: role.id } } } })).id;
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send(validationErrorBody(err));
    return reply.status((err as { statusCode?: number }).statusCode ?? 500).send({ error: { code: 'ERROR', message: (err as Error).message } });
  });
  await app.register(rateLimit, { global: false });
  const helper = createCourseHelper({ learner, enabled: () => settings.courseHelperOn(), ai });
  await app.register(async (api) => registerTrainingAskRoutes(api, { helper, learner, guard: createAuthGuard(tokenService), asksPerMinute: 100 }), { prefix: '/api/v1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
}, 120_000);

afterAll(async () => {
  await app?.close();
  await prisma.trainingCourse.deleteMany({ where: { id: { in: courseIds } } });
  if (clientId) await prisma.user.delete({ where: { id: clientId } });
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
  rmSync(filesDir, { recursive: true, force: true });
}, 120_000);

beforeEach(() => {
  sent.length = 0;
  counted.length = 0;
  switches.clear();
  hold = null;
  answer = { found: true, answer: 'Press zebra.', sources: ['L1.2'], closest: 'L1' };
});

describe('Ask about this course on a real database', () => {
  it('answers with a link to the step, reads no quiz, saves nothing and counts one use', async () => {
    const c = await course('Basics', {}, [
      { kind: 'GUIDE', title: 'Buttons', body: '<p>About buttons.</p>', steps: ['lion', 'zebra'] },
      { kind: 'QUIZ', title: 'Quizname check', body: '<p>Quizbody</p>', secret: 'Quizsecret' },
      { kind: 'VIDEO', title: 'Unlinked video' },
    ]);
    const before = await saved();
    const r = await ask('ana', c.ids[0]!);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const step = (await steps(c.ids[0]!))[1]!;
    expect(r.data).toEqual({ found: true, answer: 'Press zebra.', links: [{ lessonId: c.ids[0], lessonTitle: 'Buttons', stepId: step.id, stepNumber: 2, stepTitle: 'Step about zebra', path: `/training/courses/${c.id}/lessons/${c.ids[0]}?step=${step.id}` }] });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Press zebra.');
    for (const never of ['Quizname', 'Quizbody', 'Quizsecret', 'Unlinked video']) expect(sent[0]).not.toContain(never);
    expect(counted).toEqual([{ feature: 'course helper', ok: true }]);
    expect(await saved()).toEqual(before);
    // The page opens for them.
    expect((await learner.lesson(w.people.ana, 'staff', r.data!.links[0]!.lessonId)).title).toBe('Buttons');

    const quiz = await ask('ben', c.ids[1]!);
    expect([quiz.status, quiz.error?.code]).toEqual([409, 'QUIZ_LESSON']);
    expect(sent).toHaveLength(1);
  });

  it('never reads a module hidden from the person, and refuses its lessons; a Training manager reading one may ask there', async () => {
    const c = await course('Roles', {}, [
      { kind: 'GUIDE', title: 'For all', steps: ['open'], moduleId: '0' },
      { kind: 'GUIDE', title: 'For admins', steps: ['hiddenword'], moduleId: '1' },
    ], [{ title: 'Everyone', roleKeys: [] }, { title: 'Administrators', roleKeys: ['admins'] }]);
    answer = { found: true, answer: 'x', sources: ['L2.1'], closest: 'L2' };
    const ben = await ask('ben', c.ids[0]!);
    expect(sent[0]).not.toContain('hiddenword');
    expect(sent[0]).not.toContain('For admins');
    expect(ben.data).toMatchObject({ found: false, answer: null });
    expect(JSON.stringify(ben.data)).not.toContain(c.ids[1]);
    expect((await ask('ben', c.ids[1]!)).status).toBe(404);
    expect(sent).toHaveLength(1);
    expect((await ask('admin', c.ids[0]!)).data).toMatchObject({ found: true, links: [{ lessonId: c.ids[1] }] });
    expect((await ask('amy', c.ids[1]!)).status).toBe(200);
  });

  it('lessons in order: a locked one is neither read nor linked, and can’t be asked in', async () => {
    const c = await course('In order', { inOrder: true }, [
      { kind: 'GUIDE', title: 'First', steps: ['one'] },
      { kind: 'GUIDE', title: 'Second', steps: ['lockedword'] },
    ]);
    answer = { found: false, answer: '', sources: [], closest: 'L2' };
    const r = await ask('bob', c.ids[0]!, 'lockedword?');
    expect(sent[0]!.split('<lessons>\\n').at(-1)).not.toContain('lockedword');
    expect(r.data).toEqual({ found: false, answer: null, links: [] });
    expect((await ask('bob', c.ids[1]!)).error?.code).toBe('LESSON_LOCKED');
    await learner.complete(w.people.bob, 'staff', c.ids[0]!);
    expect((await ask('bob', c.ids[1]!)).status).toBe(200);
    expect(sent[1]).toContain('lockedword');
  });

  it('client accounts, other companies’ courses and courses for clients are refused before the AI is asked', async () => {
    const mine = await course('Only B', { companyIds: [w.companies.B] }, [{ kind: 'GUIDE', title: 'B', steps: ['b'] }]);
    const clients = await course('For clients', { audience: 'CLIENTS', moduleKey: 'portal' }, [{ kind: 'GUIDE', title: 'Portal', steps: ['p'] }]);
    expect((await ask('ana', mine.ids[0]!)).status).toBe(404);
    expect((await ask('client', mine.ids[0]!)).status).toBe(403);
    expect((await ask('client', clients.ids[0]!)).status).toBe(403);
    expect((await ask('ana', clients.ids[0]!)).status).toBe(404);
    expect((await ask('admin', clients.ids[0]!)).error?.code).toBe('HELPER_NOT_HERE');
    await expect(learner.readableLessons(clientId, clients.ids[0]!)).rejects.toMatchObject({ status: 403 });
    const status = await app.inject({ method: 'GET', url: '/api/v1/training/helper/status', headers: { authorization: `Bearer ${await token('client')}` } });
    expect(status.statusCode).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('the switch, the question’s length and the person’s own limit', async () => {
    const c = await course('Limits', {}, [{ kind: 'GUIDE', title: 'One', steps: ['a', 'b'] }]);
    const status = async () => (JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/training/helper/status', headers: { authorization: `Bearer ${await token('cat')}` } })).body) as { data: unknown }).data;
    expect(await status()).toEqual({ on: true });
    await settings.set('aiFeature.courseHelper', false);
    expect(await status()).toEqual({ on: false });
    expect((await ask('cat', c.ids[0]!)).error?.code).toBe('AI_FEATURE_OFF');
    await settings.set('aiFeature.courseHelper', true);
    expect((await ask('cat', c.ids[0]!, 'x'.repeat(501))).status).toBe(400);
    expect((await ask('cat', c.ids[0]!, '   ')).status).toBe(400);
    for (let i = 0; i < 6; i += 1) expect((await ask('cat', c.ids[0]!)).status).toBe(200);
    expect((await ask('cat', c.ids[0]!)).error?.code).toBe('AI_RATE_LIMITED');
    expect(sent).toHaveLength(6);
  });

  it('the person leaves the page: the AI call is stopped', async () => {
    const c = await course('Leaving', {}, [{ kind: 'GUIDE', title: 'One', steps: ['a'] }]);
    let asked!: () => void;
    const reached = new Promise<void>((r) => (asked = r));
    const stopped = new Promise<boolean>((resolve) => {
      hold = (signal) =>
        new Promise<void>((_r, reject) => {
          asked();
          signal?.addEventListener('abort', () => { resolve(true); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
          setTimeout(() => { resolve(false); reject(new Error('never stopped')); }, 10_000).unref();
        });
    });
    const leave = new AbortController();
    const page = fetch(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/training/lessons/${c.ids[0]}/ask`, { method: 'POST', headers: { authorization: `Bearer ${await token('admin')}`, 'content-type': 'application/json' }, body: JSON.stringify({ question: 'a?' }), signal: leave.signal }).catch(() => 'left');
    await reached;
    leave.abort();
    expect(await page).toBe('left');
    expect(await stopped).toBe(true);
    expect(counted).toEqual([]); // a stopped call isn't counted
  });
});
