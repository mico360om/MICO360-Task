import type { PrismaClient, Prisma } from '@prisma/client';
import { HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { readFileTextOffThread } from '../../lib/file-text-thread';
import type { FileText } from '../../lib/file-text';
import { ocrPictures } from '../search/file-text-service';
import { FILE_FACTS_SCHEMA, TRANSLATION_SCHEMA } from '../ai/ai-schemas';
import type { AnswerSchema } from '../ai/ai-completion';
import type { AiJobHandler } from '../ai-jobs/ai-job-runner';
import type { AiJobError, AiJobKind, AiJobRecord, NewAiJob } from '../ai-jobs/ai-job-store';
import { fieldsOfProject, valuesOfTask } from '../task-fields/task-field-service';
import { ProjectArchivedError, TaskArchivedError } from '../companies/archive-guard';
import { ARCHIVE_SELECT, archivedOf } from '../companies/project-archive';
import { answerObject, EMPTY_FACTS, factsPrompt, fillAuditText, hasFacts, normalizeFacts, suggestFields, type FieldSuggestion, type FileFacts } from './file-facts';
import { hasWords, readTranslation, sourceHash, targetFor, translationPrompt, translationSource, type TranslationLanguage } from './translation';

/**
 * AI lane D (16 Dec 2026): "Translate on the spot" and "Read files" — both slow AI work, done as AI jobs (modules/
 * ai-jobs) so two people asking at once share one job and a closed page loses nothing. The page asks again every
 * couple of seconds until the answer is kept. Who may see what is checked by the routes; this service is given text
 * and files the viewer may see.
 */

export const TRANSLATE_JOB: AiJobKind = 'translate';
export const READ_FILE_JOB: AiJobKind = 'read-file';

/** The largest file that is read (bigger ones are refused, nothing is opened). */
export const READ_MAX_BYTES = 20 * 1024 * 1024;
/** A failure is shown to whoever asks within this long; after it, asking starts a new try. */
const FAILED_SHOWN_MS = 30_000;
/** Translations are kept this long. */
export const TRANSLATION_KEEP_MS = 90 * 24 * 60 * 60_000;

const PDF = 'application/pdf';
const PICTURE = /^image\/(jpeg|png|webp|gif)$/;
export const readableFile = (mimeType: string): boolean => mimeType === PDF || PICTURE.test(mimeType);

export const AI_FILES_WORDS = {
  off: 'This AI feature is turned off. An administrator can turn it on in System Settings → AI.',
  noModel: 'AI is not set up yet — an administrator needs to add a chat model in AI Management.',
  arabicOnly: 'Translate is for people whose language is set to Arabic.',
  nothing: 'There’s nothing to translate here.',
  noTranslation: 'The AI didn’t give a translation. Try again.',
  failed: 'Something went wrong with the AI. Try again in a moment.',
  notReadable: 'Only PDFs and photos (JPEG, PNG, WebP, GIF) can be read with AI.',
  tooLarge: 'This file is too large to read with AI (20 MB at most).',
  noOcr: 'This file is a scan or a photo, and no OCR model is set up in AI Management to read it.',
  unreadable: 'This file couldn’t be opened to read it.',
  notSuggested: 'Those fields can’t be filled from this file. Read it again and pick from the list.',
} as const;

export class AiFeatureOffError extends HttpError {
  constructor(message: string = AI_FILES_WORDS.off) {
    super(message, 'AI_FEATURE_OFF', 409);
  }
}

export interface AiFilesViewer {
  userId: string;
  roles: string[];
}

export interface AiFilesDeps {
  prisma: PrismaClient;
  ai: {
    chatReady(): Promise<boolean>;
    ocrReady(): Promise<boolean>;
    checkLimits(userId: string): Promise<void>;
    chat(
      input: { system: string; prompt: string; maxTokens?: number; json?: boolean; schema?: AnswerSchema; signal?: AbortSignal; idempotencyKey?: string; feature?: string; background?: boolean },
      requester?: { userId: string },
    ): Promise<string>;
    readDocument(
      doc: { data: Buffer; mimeType: string; filename: string },
      opts: { language?: string | null; key?: string; signal?: AbortSignal; pictures: () => Promise<{ data: Buffer; mimeType: string }[]> },
    ): Promise<{ text: string }>;
  };
  jobs: { enqueue(job: NewAiJob): Promise<{ job: AiJobRecord; joined: boolean }>; watch?(kind: AiJobKind, subjectId: string): Promise<void> };
  store: { active(kind: AiJobKind, subjectId: string): Promise<AiJobRecord | null>; latest(kind: AiJobKind, subjectId: string): Promise<AiJobRecord | null> };
  /** System Settings → AI switches. */
  switches(): Promise<{ translate: boolean; readFiles: boolean }>;
  storage: { read(storageKey: string): Promise<Buffer> };
  fields: { setForTask(taskId: string, values: Record<string, unknown>, actorId: string): Promise<Record<string, string>> };
  audit?: { record(data: { userId?: string | null; action: string; module: string; entityId?: string | null; newValue?: unknown }): Promise<unknown> };
  logger?: { error(message: string, meta?: Record<string, unknown>): void };
  /** Tests: read a file's text here (default: off the main thread). */
  readText?: (content: Buffer, file: { filename: string; mimeType: string }) => Promise<FileText>;
  now?: () => Date;
}

export type TranslateAnswer = { status: 'done'; text: string; target: TranslationLanguage } | { status: 'working'; target: TranslationLanguage };
export type ReadAnswer =
  | { status: 'done'; facts: FileFacts; found: boolean; method: string | null; readAt: string; suggestions: FieldSuggestion[]; canFill: boolean }
  | { status: 'working' }
  | { status: 'none' };

const isArabicLocale = (locale: string | null | undefined) => /^ar\b/i.test(locale ?? '');

export function createAiFilesService(deps: AiFilesDeps) {
  const { prisma } = deps;
  const now = deps.now ?? (() => new Date());
  const readText = deps.readText ?? ((content: Buffer, file: { filename: string; mimeType: string }) => readFileTextOffThread(content, file));

  /** Who sees the Translate button: Arabic users (owner, 16 Dec 2026), the switch on, a chat model ready. */
  async function status(viewer: AiFilesViewer): Promise<{ translate: boolean; readFiles: boolean }> {
    const [sw, ready, me] = await Promise.all([
      deps.switches().catch(() => ({ translate: false, readFiles: false })),
      deps.ai.chatReady().catch(() => false),
      prisma.user.findUnique({ where: { id: viewer.userId }, select: { locale: true } }),
    ]);
    return { translate: ready && sw.translate && isArabicLocale(me?.locale), readFiles: ready && sw.readFiles };
  }

  async function mustBeOn(which: 'translate' | 'readFiles'): Promise<void> {
    const sw = await deps.switches();
    if (!sw[which]) throw new AiFeatureOffError();
    if (!(await deps.ai.chatReady())) throw new AiFeatureOffError(AI_FILES_WORDS.noModel);
  }

  /** A failed job, told to whoever asks soon after (as the page polls); null when there is none or it is old. */
  async function recentFailure(kind: AiJobKind, subjectId: string): Promise<AiJobRecord | null> {
    const last = await deps.store.latest(kind, subjectId);
    if (!last || last.status !== 'FAILED' || !last.finishedAt) return null;
    return now().getTime() - last.finishedAt.getTime() < FAILED_SHOWN_MS ? last : null;
  }
  const failure = (job: AiJobRecord): HttpError => {
    const e = job.error;
    return new HttpError(e?.message ?? AI_FILES_WORDS.failed, e?.code ?? 'AI_FAILED', e && e.status < 500 ? e.status : 502);
  };

  // ── Translate ──

  /**
   * The translation of `text` (read by the route from something the viewer may see): from the cache at once, else a
   * job (shared by everyone asking for the same text and language). `retry`: a failure just shown is tried again.
   */
  async function translate(viewer: AiFilesViewer, rawText: string, opts: { target?: TranslationLanguage | null; retry?: boolean } = {}): Promise<TranslateAnswer> {
    await mustBeOn('translate');
    const me = await prisma.user.findUnique({ where: { id: viewer.userId }, select: { locale: true } });
    if (!isArabicLocale(me?.locale)) throw new HttpError(AI_FILES_WORDS.arabicOnly, 'TRANSLATE_ARABIC_ONLY', 403);
    const text = translationSource(rawText);
    if (!hasWords(text)) throw new ValidationError(AI_FILES_WORDS.nothing);
    const target = targetFor(text, opts.target);
    const hash = sourceHash(text);
    const cached = await prisma.aiTranslation.findUnique({ where: { hash_lang: { hash, lang: target } }, select: { text: true } });
    if (cached) return { status: 'done', text: cached.text, target };
    const subjectId = `${hash}:${target}`;
    if (await deps.store.active(TRANSLATE_JOB, subjectId)) {
      await deps.jobs.watch?.(TRANSLATE_JOB, subjectId);
      return { status: 'working', target };
    }
    if (!opts.retry) {
      const failed = await recentFailure(TRANSLATE_JOB, subjectId);
      if (failed) throw failure(failed);
    }
    await deps.ai.checkLimits(viewer.userId);
    await deps.jobs.enqueue({ kind: TRANSLATE_JOB, subjectId, requestedById: viewer.userId, input: { text, target }, watched: true });
    return { status: 'working', target };
  }

  /** A translation already kept (no AI): the minutes PDF's extra part. */
  async function cachedTranslation(rawText: string, target: TranslationLanguage): Promise<string | null> {
    const row = await prisma.aiTranslation.findUnique({ where: { hash_lang: { hash: sourceHash(rawText), lang: target } }, select: { text: true } });
    return row?.text ?? null;
  }

  const describe = (err: unknown): AiJobError =>
    err instanceof HttpError && err.status < 500 ? { message: err.message, code: err.code, status: err.status } : { message: AI_FILES_WORDS.failed, code: null, status: 500 };

  const logged = (what: string, job: AiJobRecord, err: unknown) => {
    try {
      deps.logger?.error(`AI ${what} failed`, { err, jobId: job.id, kind: job.kind });
    } catch {
      // Logging must never be what fails.
    }
  };

  const translateHandler: AiJobHandler = {
    async run(job, signal) {
      const text = String(job.input.text ?? '');
      const target = job.input.target === 'en' ? 'en' : 'ar';
      const { system, prompt } = translationPrompt(text, target);
      try {
        const answer = await deps.ai.chat(
          { system, prompt, maxTokens: Math.min(8000, 400 + Math.ceil(text.length * 1.5)), json: true, schema: TRANSLATION_SCHEMA, signal, idempotencyKey: `tasks-translate-${job.id}`, feature: 'Translate', background: true },
          { userId: job.requestedById },
        );
        const out = readTranslation(answer);
        if (!out) throw new ValidationError(AI_FILES_WORDS.noTranslation);
        return { text: out };
      } catch (err) {
        if (!signal.aborted) logged('translation', job, err);
        throw err;
      }
    },
    async save(job, result) {
      const [hash, lang] = job.subjectId.split(':');
      const text = String((result as { text?: unknown })?.text ?? '');
      await prisma.aiTranslation.upsert({ where: { hash_lang: { hash: hash!, lang: lang! } }, create: { hash: hash!, lang: lang!, text }, update: { text, createdAt: now() } });
      return { outcome: 'SAVED' };
    },
    describe,
  };

  /** Translations older than 90 days go (the comment or note may be long gone). */
  async function pruneTranslations(): Promise<number> {
    const r = await prisma.aiTranslation.deleteMany({ where: { createdAt: { lt: new Date(now().getTime() - TRANSLATION_KEEP_MS) } } });
    return r.count;
  }

  // ── Read files ──

  const fileOf = (fileId: string) =>
    prisma.attachment.findFirst({
      where: { id: fileId, task: { deletedAt: null } },
      select: { id: true, taskId: true, filename: true, mimeType: true, sizeBytes: true, storageKey: true, task: { select: { projectId: true } } },
    });

  async function answerFor(file: { id: string; taskId: string; task: { projectId: string } }, row: { facts: Prisma.JsonValue; method: string | null; readAt: Date }, canEdit: boolean): Promise<ReadAnswer> {
    const facts = normalizeFacts(row.facts);
    const [fields, values] = await Promise.all([fieldsOfProject(prisma, file.task.projectId), valuesOfTask(prisma, file.taskId)]);
    return { status: 'done', facts, found: hasFacts(facts), method: row.method, readAt: row.readAt.toISOString(), suggestions: canEdit ? suggestFields(facts, fields, values) : [], canFill: canEdit };
  }

  /** What was found in a file before (no AI): `none` when it was never read. */
  async function factsOf(fileId: string, canEdit: boolean): Promise<ReadAnswer> {
    const file = await fileOf(fileId);
    if (!file) throw new NotFoundError('File not found.');
    const row = await prisma.aiFileFacts.findUnique({ where: { fileId } });
    if (row) return answerFor(file, row, canEdit);
    return (await deps.store.active(READ_FILE_JOB, fileId)) ? { status: 'working' } : { status: 'none' };
  }

  /** Read a file (a job), or what it found already. `again`: read it once more (the old facts go). */
  async function readFile(viewer: AiFilesViewer, fileId: string, opts: { again?: boolean; canEdit: boolean; retry?: boolean }): Promise<ReadAnswer> {
    await mustBeOn('readFiles');
    const file = await fileOf(fileId);
    if (!file) throw new NotFoundError('File not found.');
    const mime = (file.mimeType ?? '').toLowerCase();
    if (!readableFile(mime)) throw new ValidationError(AI_FILES_WORDS.notReadable);
    if (file.sizeBytes > READ_MAX_BYTES) throw new ValidationError(AI_FILES_WORDS.tooLarge);
    if (await deps.store.active(READ_FILE_JOB, fileId)) {
      await deps.jobs.watch?.(READ_FILE_JOB, fileId);
      return { status: 'working' };
    }
    if (opts.again) await prisma.aiFileFacts.deleteMany({ where: { fileId } });
    else {
      const row = await prisma.aiFileFacts.findUnique({ where: { fileId } });
      if (row) return answerFor(file, row, opts.canEdit);
      if (!opts.retry) {
        const failed = await recentFailure(READ_FILE_JOB, fileId);
        if (failed) throw failure(failed);
      }
    }
    await deps.ai.checkLimits(viewer.userId);
    const me = await prisma.user.findUnique({ where: { id: viewer.userId }, select: { locale: true } });
    await deps.jobs.enqueue({ kind: READ_FILE_JOB, subjectId: fileId, requestedById: viewer.userId, input: { language: isArabicLocale(me?.locale) ? 'ar' : 'en' }, watched: true });
    return { status: 'working' };
  }

  /**
   * The file's words: its search text when already read (1.23 search), else our own reader (the text layer, off the
   * main thread); a scan or a photo by the OCR model. Nothing in the file is ever run.
   */
  async function wordsOf(fileId: string, signal: AbortSignal): Promise<{ text: string; method: 'text' | 'ocr' }> {
    const file = await prisma.attachment.findFirst({
      where: { id: fileId, task: { deletedAt: null } },
      select: { filename: true, mimeType: true, sizeBytes: true, storageKey: true, searchText: { select: { status: true, text: true } } },
    });
    if (!file) throw new NotFoundError('File not found.');
    if (file.sizeBytes > READ_MAX_BYTES) throw new ValidationError(AI_FILES_WORDS.tooLarge);
    const stored = file.searchText;
    if (stored?.text?.trim() && (stored.status === 'READ' || stored.status === 'OCR_DONE')) return { text: stored.text, method: stored.status === 'OCR_DONE' ? 'ocr' : 'text' };
    let content: Buffer;
    try {
      content = await deps.storage.read(file.storageKey);
    } catch {
      throw new ValidationError(AI_FILES_WORDS.unreadable);
    }
    const mime = file.mimeType.toLowerCase();
    let pages: Buffer[] = [];
    if (mime === PDF) {
      const t = await readText(content, { filename: file.filename, mimeType: mime });
      if (t.status === 'READ' && t.text.trim()) return { text: t.text, method: 'text' };
      if (t.status === 'FAILED') throw new ValidationError(AI_FILES_WORDS.unreadable);
      pages = t.images;
    }
    if (!(await deps.ai.ocrReady())) throw new ValidationError(AI_FILES_WORDS.noOcr);
    const pictures = async () => (PICTURE.test(mime) ? ocrPictures({ picture: { data: content, mimeType: mime } }) : ocrPictures({ pages }));
    const out = await deps.ai.readDocument({ data: content, mimeType: mime, filename: file.filename }, { language: null, key: `tasks-ai-read-${fileId}`, signal, pictures });
    return { text: out.text.trim(), method: 'ocr' };
  }

  const readHandler: AiJobHandler = {
    async run(job, signal) {
      try {
        const { text, method } = await wordsOf(job.subjectId, signal);
        if (!text) return { facts: EMPTY_FACTS, method };
        const file = await prisma.attachment.findUnique({ where: { id: job.subjectId }, select: { filename: true } });
        // Owner (16 Dec 2026): AI-written words in the person's language (Arabic: Modern Standard Arabic, Western digits).
        const { system, prompt } = factsPrompt(text, file?.filename ?? 'file', job.input.language === 'ar' ? 'ar' : 'en');
        const answer = await deps.ai.chat(
          { system, prompt, maxTokens: 800, json: true, schema: FILE_FACTS_SCHEMA, signal, idempotencyKey: `tasks-read-file-${job.id}`, feature: 'Read files', background: true },
          { userId: job.requestedById },
        );
        return { facts: normalizeFacts(answerObject(answer)), method };
      } catch (err) {
        if (!signal.aborted) logged('file reading', job, err);
        throw err;
      }
    },
    async save(job, result) {
      const r = (result ?? {}) as { facts?: unknown; method?: unknown };
      const facts = normalizeFacts(r.facts) as unknown as Prisma.InputJsonValue;
      const method = typeof r.method === 'string' ? r.method.slice(0, 8) : null;
      const exists = await prisma.attachment.findUnique({ where: { id: job.subjectId }, select: { id: true } });
      if (!exists) return { outcome: 'DISCARDED' };
      await prisma.aiFileFacts.upsert({
        where: { fileId: job.subjectId },
        create: { fileId: job.subjectId, facts, method, readById: job.requestedById, readAt: now() },
        update: { facts, method, readById: job.requestedById, readAt: now() },
      });
      return { outcome: 'SAVED' };
    },
    describe,
  };

  /**
   * Fill the ticked suggestions (the viewer may edit the task; the route checked): only fields the facts suggest,
   * with the suggested values — through the normal field save (the task's history) — and one audit entry.
   */
  async function fill(viewer: AiFilesViewer, fileId: string, fieldIds: string[]): Promise<{ fields: Record<string, string>; filled: string[] }> {
    await mustBeOn('readFiles');
    const file = await fileOf(fileId);
    if (!file) throw new NotFoundError('File not found.');
    const row = await prisma.aiFileFacts.findUnique({ where: { fileId } });
    if (!row) throw new ValidationError(AI_FILES_WORDS.notSuggested);
    const answer = await answerFor(file, row, true);
    if (answer.status !== 'done') throw new ValidationError(AI_FILES_WORDS.notSuggested);
    const wanted = new Set(fieldIds);
    const chosen = answer.suggestions.filter((s) => wanted.has(s.fieldId));
    if (chosen.length === 0 || chosen.length !== wanted.size) throw new ValidationError(AI_FILES_WORDS.notSuggested);
    // 1.41.0: filling writes the task's fields — refused, like every field save, on an archived task or project.
    const where = await prisma.task.findUnique({ where: { id: file.taskId }, select: { archivedAt: true, project: { select: ARCHIVE_SELECT } } });
    if (where?.project && archivedOf(where.project)) throw new ProjectArchivedError();
    if (where?.archivedAt) throw new TaskArchivedError();
    const fields = await deps.fields.setForTask(file.taskId, Object.fromEntries(chosen.map((s) => [s.fieldId, s.value])), viewer.userId);
    const names = chosen.map((s) => s.fieldName);
    await deps.audit
      ?.record({
        userId: viewer.userId,
        module: 'ai',
        action: 'AI_FIELDS_FILLED',
        entityId: file.taskId,
        newValue: { text: fillAuditText(names, file.filename), fileId, file: file.filename, fields: chosen.map((s) => ({ name: s.fieldName, value: s.display, was: s.currentDisplay })) },
      })
      .catch(() => undefined);
    return { fields, filled: names };
  }

  return { status, translate, cachedTranslation, pruneTranslations, translateHandler, readFile, factsOf, readHandler, fill };
}

export type AiFilesService = ReturnType<typeof createAiFilesService>;
