import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createTaskFieldService } from '../../src/modules/task-fields/task-field-service';
import { createPrismaAiJobStore } from '../../src/modules/ai-jobs/prisma-ai-job-store';
import { createAiJobRunner } from '../../src/modules/ai-jobs/ai-job-runner';
import { createAiFilesService, type AiFilesDeps } from '../../src/modules/ai-files/ai-files-service';
import { sourceHash } from '../../src/modules/ai-files/translation';
import { ValidationError } from '../../src/lib/http-errors';

// AI lane D (16 Dec 2026): Translate (Arabic users, cached per text + language) and Read files (facts kept per file,
// fields filled only from suggestions, an audit line) — with the real job runner and store, and a fake AI.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const store = createPrismaAiJobStore(prisma);
const fields = createTaskFieldService({ prisma, recordActivity: async () => {} });
const CODE = 'AIFD';
const audits: Array<{ action: string; newValue?: unknown }> = [];
let calls: Array<{ system: string; prompt: string; feature?: string }> = [];
let answer: (prompt: string) => string = () => '{"text":"مرحبا"}';
let switches = { translate: true, readFiles: true };
let ocr = { ready: true, text: '' };
const files: Record<string, Buffer> = {};
let arabicUser = '';
let englishUser = '';
let taskId = '';
let projectId = '';

const runner = createAiJobRunner({ store, retryDelaysMs: [], sweepMs: 60_000 });
const deps: AiFilesDeps = {
  prisma,
  ai: {
    chatReady: async () => true,
    ocrReady: async () => ocr.ready,
    checkLimits: async () => {},
    chat: async (input) => {
      calls.push(input);
      return answer(input.prompt);
    },
    readDocument: async () => ({ text: ocr.text }),
  },
  jobs: runner,
  store,
  switches: async () => switches,
  storage: { read: async (key) => files[key] ?? Promise.reject(new Error('gone')) },
  fields,
  audit: { record: async (d) => void audits.push(d) },
};
const service = createAiFilesService(deps);
runner.register('translate', service.translateHandler);
runner.register('read-file', service.readHandler);
const viewer = (userId: string) => ({ userId, roles: [] as string[] });

async function cleanup() {
  const ids = (await prisma.project.findMany({ where: { code: CODE }, select: { id: true } })).map((p) => p.id);
  await prisma.task.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.aiJob.deleteMany({ where: { kind: { in: ['translate', 'read-file'] } } });
  await prisma.aiTranslation.deleteMany({});
  await prisma.user.deleteMany({ where: { email: { in: ['aifd-ar@mico360.test', 'aifd-en@mico360.test'] } } });
}

async function file(name: string, mimeType: string, content: Buffer, searchText?: string) {
  const key = `aifd-${Math.random().toString(36).slice(2)}`;
  files[key] = content;
  const f = await prisma.attachment.create({ data: { taskId, uploadedById: englishUser, filename: name, mimeType, sizeBytes: content.length, storageKey: key, url: `/uploads/${key}` } });
  if (searchText) await prisma.searchFileText.create({ data: { fileId: f.id, status: 'READ', method: 'pdf', text: searchText, readAt: new Date() } });
  return f.id;
}

beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  runner.stop();
  await cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanup();
  calls = [];
  audits.length = 0;
  switches = { translate: true, readFiles: true };
  ocr = { ready: true, text: '' };
  answer = () => '{"text":"مرحبا بالعالم"}';
  arabicUser = (await prisma.user.create({ data: { email: 'aifd-ar@mico360.test', username: 'aifdar', passwordHash: 'x', firstName: 'Layla', lastName: 'Hassan', locale: 'ar' } })).id;
  englishUser = (await prisma.user.create({ data: { email: 'aifd-en@mico360.test', username: 'aifden', passwordHash: 'x', firstName: 'Omar', lastName: 'Ahmed' } })).id;
  const p = await prisma.project.create({ data: { code: CODE, name: 'Contoso tower', createdById: englishUser } });
  projectId = p.id;
  const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
  taskId = (await prisma.task.create({ data: { key: `${CODE}-1`, title: 'Pay Contoso', projectId: p.id, columnId: todo.id, createdById: englishUser } })).id;
});

describe('Translate on the spot', () => {
  it('only for Arabic users: the button shows and translating is allowed', async () => {
    expect(await service.status(viewer(arabicUser))).toEqual({ translate: true, readFiles: true });
    expect(await service.status(viewer(englishUser))).toEqual({ translate: false, readFiles: true });
    await expect(service.translate(viewer(englishUser), 'Hello world')).rejects.toMatchObject({ status: 403, code: 'TRANSLATE_ARABIC_ONLY' });
  });

  it('translates once (an AI job), then answers from the cache for everyone', async () => {
    expect(await service.translate(viewer(arabicUser), 'Hello world')).toEqual({ status: 'working', target: 'ar' });
    await runner.idle();
    expect(await service.translate(viewer(arabicUser), 'Hello world')).toEqual({ status: 'done', text: 'مرحبا بالعالم', target: 'ar' });
    expect(await service.translate(viewer(arabicUser), '  Hello world\r\n')).toMatchObject({ status: 'done' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.feature).toBe('Translate');
    expect(calls[0]!.system).toMatch(/Modern Standard Arabic/);
    expect(await prisma.aiTranslation.findUnique({ where: { hash_lang: { hash: sourceHash('Hello world'), lang: 'ar' } } })).toMatchObject({ text: 'مرحبا بالعالم' });
    expect(await service.cachedTranslation('Hello world', 'ar')).toBe('مرحبا بالعالم');
  });

  it('Arabic text is offered in English', async () => {
    answer = () => '{"text":"Hello"}';
    expect(await service.translate(viewer(arabicUser), 'مرحبا')).toEqual({ status: 'working', target: 'en' });
    await runner.idle();
    expect(await service.translate(viewer(arabicUser), 'مرحبا')).toEqual({ status: 'done', text: 'Hello', target: 'en' });
  });

  it('a failure is said plainly to whoever asks next, and tried again on request', async () => {
    answer = () => '{"text":""}';
    await service.translate(viewer(arabicUser), 'Please send it');
    await runner.idle();
    await expect(service.translate(viewer(arabicUser), 'Please send it')).rejects.toMatchObject({ message: 'The AI didn’t give a translation. Try again.' });
    answer = () => '{"text":"أرسله من فضلك"}';
    expect(await service.translate(viewer(arabicUser), 'Please send it', { retry: true })).toMatchObject({ status: 'working' });
    await runner.idle();
    expect(await service.translate(viewer(arabicUser), 'Please send it')).toMatchObject({ status: 'done', text: 'أرسله من فضلك' });
  });

  it('switched off: says so; nothing to translate: says so', async () => {
    switches = { translate: false, readFiles: true };
    await expect(service.translate(viewer(arabicUser), 'Hello')).rejects.toMatchObject({ status: 409, code: 'AI_FEATURE_OFF' });
    expect((await service.status(viewer(arabicUser))).translate).toBe(false);
    switches = { translate: true, readFiles: true };
    await expect(service.translate(viewer(arabicUser), '👍 42')).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('Read files', () => {
  const facts = JSON.stringify({ amount: 1250.5, currency: 'OMR', invoiceNumber: 'INV-142', poNumber: 'PO-7781', invoiceDate: '2026-12-01', dueDate: null, supplier: 'Contoso', customer: null, references: [], summary: 'Invoice from Contoso' });

  it('reads a PDF’s own text, keeps the facts, and suggests matching fields only', async () => {
    const cost = await fields.create(projectId, { name: 'Cost', type: 'MONEY' }, englishUser);
    const po = await fields.create(projectId, { name: 'PO number', type: 'TEXT' }, englishUser);
    await fields.create(projectId, { name: 'Site', type: 'TEXT' }, englishUser);
    answer = () => facts;
    const id = await file('invoice.pdf', 'application/pdf', Buffer.from('%PDF-'), 'INVOICE INV-142 Total 1,250.500 OMR PO-7781');
    expect(await service.factsOf(id, true)).toEqual({ status: 'none' });
    expect(await service.readFile(viewer(englishUser), id, { canEdit: true })).toEqual({ status: 'working' });
    await runner.idle();
    expect(calls[0]!.prompt).toContain('INV-142');
    const done = await service.readFile(viewer(englishUser), id, { canEdit: true });
    expect(done).toMatchObject({ status: 'done', found: true, method: 'text', facts: { amount: 1250.5, poNumber: 'PO-7781' } });
    if (done.status !== 'done') throw new Error('not done');
    expect(done.suggestions.map((s) => [s.fieldName, s.display])).toEqual([
      ['Cost', '1,250.500 OMR'],
      ['PO number', 'PO-7781'],
    ]);
    // Someone who can't edit the task sees the facts, no suggestions.
    expect(await service.factsOf(id, false)).toMatchObject({ status: 'done', suggestions: [], canFill: false });

    // Fill: only suggested fields, with the suggested values, through the normal save; one audit line.
    await expect(service.fill(viewer(englishUser), id, ['nope'])).rejects.toBeInstanceOf(ValidationError);
    const out = await service.fill(viewer(englishUser), id, [cost.id, po.id]);
    expect(out.fields).toEqual({ [cost.id]: '1250.500', [po.id]: 'PO-7781' });
    expect(audits).toEqual([expect.objectContaining({ action: 'AI_FIELDS_FILLED', newValue: expect.objectContaining({ text: 'Filled Cost, PO number from invoice.pdf with AI' }) })]);
    // Filled: nothing more to suggest.
    expect(await service.factsOf(id, true)).toMatchObject({ suggestions: [] });
  });

  it('a photo is read by OCR, with the summary in the person’s language; no OCR model says so', async () => {
    answer = () => facts;
    ocr = { ready: true, text: 'Contoso invoice INV-142' };
    const id = await file('receipt.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff]));
    await prisma.user.update({ where: { id: englishUser }, data: { locale: 'ar' } });
    await service.readFile(viewer(englishUser), id, { canEdit: true });
    await runner.idle();
    expect(calls.at(-1)!.system).toMatch(/Modern Standard Arabic/);
    expect(await service.factsOf(id, true)).toMatchObject({ status: 'done', method: 'ocr' });

    ocr = { ready: false, text: '' };
    const other = await file('scan.png', 'image/png', Buffer.from([0x89, 0x50]));
    await service.readFile(viewer(englishUser), other, { canEdit: true });
    await runner.idle();
    await expect(service.readFile(viewer(englishUser), other, { canEdit: true })).rejects.toMatchObject({ message: expect.stringMatching(/no OCR model/) });
  });

  it('refuses other files, huge files and a switched-off feature; facts go with their file', async () => {
    const doc = await file('notes.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.from('x'));
    await expect(service.readFile(viewer(englishUser), doc, { canEdit: true })).rejects.toMatchObject({ message: expect.stringMatching(/Only PDFs and photos/) });
    switches = { translate: true, readFiles: false };
    await expect(service.readFile(viewer(englishUser), doc, { canEdit: true })).rejects.toMatchObject({ code: 'AI_FEATURE_OFF' });
    switches = { translate: true, readFiles: true };
    answer = () => facts;
    const id = await file('invoice.pdf', 'application/pdf', Buffer.from('%PDF-'), 'Invoice INV-142');
    await service.readFile(viewer(englishUser), id, { canEdit: true });
    await runner.idle();
    expect(await prisma.aiFileFacts.count({ where: { fileId: id } })).toBe(1);
    await prisma.attachment.delete({ where: { id } });
    expect(await prisma.aiFileFacts.count({ where: { fileId: id } })).toBe(0);
  });
});
