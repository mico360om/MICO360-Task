import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaAiFeatureUsage } from '../../src/modules/ai/ai-feature-usage';
import { createAiFeedbackService } from '../../src/modules/ai/ai-feedback-service';
import { createMemoryAiConfigRepository } from '../../src/modules/ai/ai-config-repository';
import { emptyConfig } from '../../src/modules/ai/ai-config';
import { createPrismaMicoAiFiles, fileWords } from '../../src/modules/mico-ai/mico-ai-files';
import { createPrismaMicoAiRepository } from '../../src/modules/mico-ai/prisma-mico-ai-repository';
import { createAiQualityService } from '../../src/modules/ai-quality/quality-service';
import { QUALITY_QUESTIONS } from '../../src/modules/ai-quality/quality-questions';

// 24 Dec 2026 (better AI): usage by feature, ratings, file words and the quality check on a real database. Only this
// file's people (@aib-dev.test), project (AIB) and 2031 usage days are made and removed.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const DOMAIN = '@aib-dev.test';
const TZ = 'Asia/Muscat';
let ada: string, ben: string, project: string, other: string, column: string;

async function clean() {
  await prisma.aiQualityRun.deleteMany({});
  await prisma.$executeRaw`DELETE FROM ai_feature_days WHERE \`day\` LIKE '2031-%' OR feature = 'quality check'`;
  await prisma.task.deleteMany({ where: { project: { code: { in: ['AIB', 'AIC'] } } } });
  await prisma.project.deleteMany({ where: { code: { in: ['AIB', 'AIC'] } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}
const person = async (n: string) => (await prisma.user.create({ data: { email: `${n}${DOMAIN}`, username: `aib-${n}`, passwordHash: 'x', firstName: n, lastName: 'T' } })).id;
let n = 0;
async function taskWithFile(projectId: string, filename: string, text: string | null, extra: { facts?: object; status?: string; assignee?: string } = {}) {
  const t = await prisma.task.create({ data: { projectId, columnId: projectId === project ? column : other, title: `Task ${++n}`, key: `AIB-${n}`, createdById: ada, ...(extra.assignee ? { assignees: { create: { userId: extra.assignee } } } : {}) } as never });
  const f = await prisma.attachment.create({
    data: {
      taskId: t.id, uploadedById: ada, filename, mimeType: 'application/pdf', sizeBytes: 1, storageKey: `aib-${n}`, url: 'x',
      ...(text !== null || extra.status ? { searchText: { create: { status: extra.status ?? 'READ', text, readAt: new Date() } } } : {}),
      ...(extra.facts ? { aiFacts: { create: { facts: extra.facts, readById: ada } } } : {}),
    },
  });
  return { task: t.id, file: f.id };
}

beforeAll(async () => {
  await prisma.$connect();
  await clean();
  [ada, ben] = [await person('ada'), await person('ben')];
  const make = async (code: string) => prisma.project.create({ data: { code, name: `${code} project`, createdById: ada, columns: { create: { name: 'To do', position: 0, category: 'TODO' } } } as never, include: { columns: true } }) as never as { id: string; columns: Array<{ id: string }> };
  const a = await make('AIB');
  const b = await make('AIC');
  project = a.id;
  column = a.columns[0]!.id;
  other = b.columns[0]!.id;
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('usage by feature', () => {
  it('counts calls, failures and slow answers per day, feature and model; reads a period; forgets after 90 days', async () => {
    let now = new Date('2031-03-01T21:00:00Z'); // already 2 March in Muscat
    const usage = createPrismaAiFeatureUsage(prisma, TZ, () => now);
    await Promise.all([1000, 3000, 40_000].map((ms) => usage.record({ feature: 'smart reply', model: 'fast', ms, ok: true })));
    await usage.record({ feature: 'smart reply', model: 'fast', ms: 60_000, ok: false });
    await usage.record({ feature: 'Final MOM', model: 'strong', ms: 10, ok: true });
    expect(await usage.read(1)).toEqual({
      from: '2031-03-02', to: '2031-03-02',
      rows: [{ feature: 'smart reply', model: 'fast', calls: 4, failures: 1, slow: 1, averageMs: 26_000 }, { feature: 'Final MOM', model: 'strong', calls: 1, failures: 0, slow: 0, averageMs: 10 }],
    });
    now = new Date('2031-03-05T08:00:00Z');
    expect((await usage.read(2)).rows).toEqual([]);
    expect((await usage.read(7)).rows).toHaveLength(2);
    now = new Date('2031-07-01T08:00:00Z');
    expect(await usage.prune()).toBeGreaterThanOrEqual(2);
  });
});

describe('Was this helpful?', () => {
  const service = () => createAiFeedbackService({ prisma, canOpen: async (u, type, id) => u.id === ada && type === 'task' && id === 'task-1', modelName: async () => 'fast' });
  const user = (id: string) => ({ id, roles: [] });
  async function answer() {
    const repo = createPrismaMicoAiRepository(prisma);
    const chat = await repo.createChat(ada, 'c');
    const turn = await repo.startTurn(chat.id, { question: 'Private question?', step: 's', staleBefore: new Date(0), interrupted: {}, about: { type: 'task', id: 't', label: 'AIB-1 x' } });
    if (turn === 'busy') throw new Error('busy');
    expect(turn.question.content).toEqual({ about: { type: 'task', id: 't', label: 'AIB-1 x' } });
    await repo.updateMessage(turn.answer.id, { status: 'DONE', text: 'Private answer.', content: { kind: 'answer', model: 'strong' } });
    return turn.answer.id;
  }

  it('keeps one rating per answer, its words only when shared, and none for someone else’s answer', async () => {
    const s = service();
    const id = await answer();
    await expect(s.rate(user(ben), { feature: 'MICO AI', subjectId: id, helpful: true })).rejects.toThrow('doesn’t exist');
    await s.rate(user(ada), { feature: 'MICO AI', subjectId: id, helpful: false, reason: 'WRONG', note: ' two days off ' });
    let row = (await s.list({ days: 1, feature: 'MICO AI' })).rows[0]!;
    expect(row).toMatchObject({ helpful: false, reason: 'WRONG', note: 'two days off', model: 'strong', shared: false, question: null, answer: null });
    expect(JSON.stringify(row)).not.toContain(ada);
    await s.rate(user(ada), { feature: 'MICO AI', subjectId: id, helpful: false, share: true });
    row = (await s.list({ days: 1, feature: 'MICO AI', helpful: false })).rows[0]!;
    expect(row).toMatchObject({ shared: true, question: 'Private question?', answer: 'Private answer.' });
    expect(await s.mine(ada, 'MICO AI', [id])).toHaveLength(1);
    expect(await s.mine(ben, 'MICO AI', [id])).toEqual([]);
    expect(await s.rate(user(ada), { feature: 'MICO AI', subjectId: id, helpful: null })).toBeNull();
    expect((await s.list({ days: 1, feature: 'MICO AI' })).totals).toEqual([]);
  });

  it('dates a changed rating by when it was changed, so it is listed and kept', async () => {
    const id = await answer();
    const old = createAiFeedbackService({ prisma, canOpen: async () => true, modelName: async () => null, now: () => new Date(Date.now() - 200 * 86_400_000) });
    await old.rate(user(ada), { feature: 'MICO AI', subjectId: id, helpful: true });
    expect((await service().list({ days: 90, feature: 'MICO AI' })).rows).toEqual([]);
    await service().rate(user(ada), { feature: 'MICO AI', subjectId: id, helpful: false });
    expect((await service().list({ days: 1, feature: 'MICO AI' })).rows).toHaveLength(1);
    await service().rate(user(ada), { feature: 'MICO AI', subjectId: id, helpful: null });
  });

  it('keeps each answer of Catch me up apart, and still asks whether the task is theirs to open', async () => {
    const s = service();
    await expect(s.rate(user(ben), { feature: 'catch me up', subjectId: 'task-1#aa', helpful: true })).rejects.toThrow();
    await s.rate(user(ada), { feature: 'catch me up', subjectId: 'task-1#aa', helpful: false });
    await s.rate(user(ada), { feature: 'catch me up', subjectId: 'task-1#bb', helpful: true });
    expect((await s.list({ days: 1, feature: 'catch me up' })).rows).toHaveLength(2);
    await prisma.aiFeedback.deleteMany({ where: { userId: ada, feature: 'catch me up' } });
  });

  it('rates Catch me up only on a task the person may open', async () => {
    const s = service();
    await expect(s.rate(user(ben), { feature: 'catch me up', subjectId: 'task-1', helpful: true })).rejects.toThrow();
    await s.rate(user(ada), { feature: 'catch me up', subjectId: 'task-1', helpful: true, answer: 'Unshared words' });
    expect((await s.list({ days: 1, feature: 'catch me up' })).rows[0]).toMatchObject({ helpful: true, model: 'fast', answer: null });
  });
});

describe('the words of files on tasks', () => {
  it('finds a file by its words, name or facts, best first, within the person’s projects or own tasks', async () => {
    const invoice = await taskWithFile(project, 'scan-17.pdf', 'Fabrikam tax invoice. Total OMR 1,250.500');
    const named = await taskWithFile(project, 'fabrikam letter.pdf', null);
    const facts = await taskWithFile(project, 'photo.jpg', null, { facts: { supplier: 'Northwind Traders', amount: 9 }, status: 'EMPTY' });
    const bProject = (await prisma.project.findFirstOrThrow({ where: { code: 'AIC' } })).id;
    const secret = await taskWithFile(bProject, 'secret.pdf', 'Fabrikam invoice elsewhere', { assignee: ben });
    const port = createPrismaMicoAiFiles(prisma, async () => true);
    const ids = async (scope: Parameters<typeof port.find>[0], words: string[], extra = {}) => (await port.find(scope, { words, limit: 5, ...extra })).map((f) => f.id);
    expect(await ids({ projectIds: [project] }, ['fabrikam', 'invoice'])).toEqual([invoice.file, named.file]);
    expect(await ids({ projectIds: [project] }, ['northwind'])).toEqual([facts.file]);
    expect(await ids({ projectIds: [], own: { userId: ben, projectIds: null } }, ['fabrikam'])).toEqual([secret.file]);
    expect(await ids({ projectIds: [], own: { userId: ada, projectIds: null } }, ['fabrikam'])).toEqual([]);
    expect(await ids({ projectIds: [] }, ['fabrikam'])).toEqual([]);
    expect(await ids({ projectIds: [project] }, [], { taskId: named.task })).toEqual([named.file]);
    const [first, second] = await port.find({ projectIds: [project] }, { words: ['fabrikam'], limit: 5 }).then((x) => [x.find((f) => f.id === invoice.file)!, x.find((f) => f.id === named.file)!]);
    expect(first).toMatchObject({ text: expect.stringContaining('1,250.500'), waiting: false });
    expect(second).toMatchObject({ text: null, waiting: true });
    // Every project (an administrator): both, and Arabic however its letters are written — but not a word that only looks alike.
    expect((await ids({ projectIds: null }, ['fabrikam', 'invoice'], { projectId: undefined })).sort()).toEqual(expect.arrayContaining([invoice.file, secret.file].sort()));
    const arabic = await taskWithFile(project, 'scan-18.pdf', 'فاتورة ضريبية إلى مؤسسة نورثويند');
    await taskWithFile(project, 'scan-19.pdf', 'فاتور1');
    for (const said of ['فاتورة', 'ضريبيه', 'مؤسسه', 'فاتورة الى']) expect(await ids({ projectIds: [project] }, fileWords(said))).toEqual([arabic.file]);
    await prisma.task.update({ where: { id: invoice.task }, data: { deletedAt: new Date() } });
    expect(await ids({ projectIds: [project] }, ['invoice'])).toEqual([]);
  });
});

describe('the quality check', () => {
  const model = (id: string) => ({ id, providerId: 'p', modelKey: id, displayName: `${id} name`, capabilities: ['chat' as const], parameters: {}, concurrencyLimit: 4, enabled: true, available: true, createdAt: '', updatedAt: '' });
  const repo = createMemoryAiConfigRepository({
    ...emptyConfig(),
    providers: [{ id: 'p', name: 'P', kind: 'openai', apiBaseUrl: 'https://api.openai.com/v1', apiKey: 'k', enabled: true, createdAt: '', updatedAt: '' }],
    models: [model('good'), model('bad')], defaults: { chat: 'good' }, jobs: { assistant: 'good' },
  });
  const questions = QUALITY_QUESTIONS.filter((q) => ['manager-en', 'priority-ar', 'describe-en'].includes(q.id));
  const seen: string[] = [];
  const service = (gate?: Promise<void>) =>
    createAiQualityService({
      prisma, repo, questions, usage: createPrismaAiFeatureUsage(prisma, TZ),
      fetchImpl: (async (_u: string, init?: RequestInit) => {
        const text = String(init!.body);
        seen.push(text);
        await gate;
        const body = JSON.parse(text) as { model: string };
        const reply = body.model === 'bad' ? '{"action":"answer","text":"Adam","title":"x","priority":"LOW"}'
          : text.includes('triage') ? '{"priority":"URGENT","reason":"r"}'
          : text.includes('Extract a single task') ? '{"title":"Send the floor plan","dueDate":"2026-03-20","priority":"HIGH","project":"CWH"}'
          : text.includes('Tool results') ? '{"action":"answer","text":"It is Omar Saleh.","sources":[]}'
          : '{"action":"tool","name":"list_projects","args":{"text":"Contoso"}}';
        return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), { status: 200 });
      }) as unknown as typeof fetch,
    });

  it('marks each model’s answers, compares them, and sends only the made-up company', async () => {
    const s = service();
    const run = await s.start(ada, ['good', 'bad']);
    expect(run).toMatchObject({ status: 'RUNNING', total: 6, done: 0 });
    await s.settled(run.id);
    const out = await s.get(run.id);
    expect(out.results.map((r) => [r.model, r.question, r.mark, r.why])).toEqual([
      ['good', 'manager-en', 'right', null], ['good', 'describe-en', 'right', null], ['good', 'priority-ar', 'right', null],
      ['bad', 'manager-en', 'wrong', expect.any(String)], ['bad', 'describe-en', 'wrong', expect.any(String)], ['bad', 'priority-ar', 'wrong', expect.any(String)],
    ]);
    expect(out).toMatchObject({ status: 'DONE', done: 6, models: [{ name: 'good name', right: 3, wrong: 0 }, { name: 'bad name', right: 0, wrong: 3 }] });
    expect(seen.join()).not.toMatch(/AIB|aib-/);
    const usage = await createPrismaAiFeatureUsage(prisma, TZ).read(1);
    expect(usage.rows.filter((r) => r.feature === 'quality check').length).toBeGreaterThan(0);
    expect(usage.rows.some((r) => r.feature === 'MICO AI')).toBe(false);
  });

  it('starts one of two pressed together, and says when a model was switched off meanwhile', async () => {
    const s = service();
    const two = await Promise.allSettled([s.start(ada, ['good']), service().start(ben, ['good'])]);
    expect(two.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const first = two.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>;
    if (two[0]!.status === 'fulfilled') await s.settled(first.value.id);
    else await s.stop(first.value.id);
    let loads = 0;
    const off = createAiQualityService({ prisma, questions, repo: { ...repo, load: async () => { const c = await repo.load(); return loads++ ? { ...c, models: c.models.map((m) => (m.id === 'good' ? { ...m, enabled: false } : m)) } : c; } }, fetchImpl: (async () => { throw new Error('asked another model'); }) as unknown as typeof fetch });
    const run = await off.start(ada, ['good']);
    await off.settled(run.id);
    expect((await off.get(run.id)).results.map((r) => r.why)).toEqual(Array(3).fill('This model was switched off while the check was running.'));
  });

  it('runs one at a time, stops when asked, and closes a run a restart cut off', async () => {
    let open!: () => void;
    const s = service(new Promise<void>((r) => (open = r)));
    await expect(s.start(ada, [])).rejects.toThrow('1 to 3');
    await expect(s.start(ada, ['gone'])).rejects.toThrow('can’t be used');
    const run = await s.start(ada, ['good']);
    await expect(service().start(ada, ['good'])).rejects.toThrow('already running');
    const stopped = await s.stop(run.id);
    expect(stopped.status).toBe('STOPPED');
    open();
    await s.settled(run.id);
    expect((await s.get(run.id)).status).toBe('STOPPED');
    const cut = await prisma.aiQualityRun.create({ data: { status: 'RUNNING', models: [], results: [], total: 3 } });
    await prisma.$executeRaw`UPDATE ai_quality_runs SET updatedAt = '2020-01-01 00:00:00' WHERE id = ${cut.id}`;
    expect((await s.list()).find((r) => r.id === cut.id)).toMatchObject({ status: 'FAILED' });
  });
});
