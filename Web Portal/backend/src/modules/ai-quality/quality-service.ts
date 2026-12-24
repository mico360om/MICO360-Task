import type { Prisma, PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { usableModels, type AiConfig } from '../ai/ai-config';
import type { AiConfigRepository } from '../ai/ai-config-repository';
import type { AiFeatureUsage } from '../ai/ai-feature-usage';
import { AI_SLOW_MS } from '../ai/ai-feature-usage';
import { createAiFeatureService, type AiFeatureServiceDeps } from '../ai/ai-feature-service';
import { createPrismaBackupLock } from '../backups/prisma-backup-repository';
import { createMicoAiTools } from '../mico-ai/mico-ai-tools';
import { createMemoryMicoAiData } from '../mico-ai/mico-ai-memory-data';
import { runTurn } from '../mico-ai/mico-ai-loop';
import { SAMPLE, SAMPLE_FILES, SAMPLE_NOW, SAMPLE_TODAY, SAMPLE_VIEWER, SAMPLE_ZONE } from './quality-data';
import { QUALITY_QUESTIONS, wordsOf, type QualityQuestion } from './quality-questions';

/**
 * The AI quality check (owner, 24 Dec 2026): an administrator presses one button and the real models answer 30 fixed
 * questions through the real MICO AI, "Describe a task" and priority code — on a made-up company, so no company data is
 * read or sent. One question at a time, in the background; the page follows it and may stop it.
 */
/** A question may take this long; past it, it counts as failed. */
const QUESTION_TIMEOUT_MS = 120_000;
/** A run untouched this long was cut off by a restart. */
const STALE_MS = 5 * 60_000;
export const QUALITY_KEEP_RUNS = 20;
export const MAX_QUALITY_MODELS = 3;

export type QualityMark = 'right' | 'wrong' | 'slow' | 'failed';
export interface QualityResult {
  model: string;
  question: string;
  mark: QualityMark;
  ms: number;
  answer: string;
  /** Why it is wrong or failed. */
  why: string | null;
}
type RunModel = { id: string; name: string };

export interface QualityDeps {
  prisma: PrismaClient;
  repo: AiConfigRepository;
  allowPrivateHosts?: boolean;
  usage?: Pick<AiFeatureUsage, 'record'>;
  /** Never while a Restore replaces the database. */
  paused?: () => boolean;
  logger?: AiFeatureServiceDeps['logger'] & { error(message: string, meta?: Record<string, unknown>): void };
  audit?: { record(e: { userId: string | null; module: string; action: string; entityId: string | null; newValue?: unknown }): Promise<unknown> };
  /** Tests: the provider, and the questions. */
  fetchImpl?: typeof fetch;
  questions?: QualityQuestion[];
  now?: () => Date;
}

const nameOf = (config: AiConfig, id: string) => config.models.find((m) => m.id === id)?.displayName ?? id;

export function createAiQualityService(deps: QualityDeps) {
  const { prisma } = deps;
  const questions = deps.questions ?? QUALITY_QUESTIONS;
  const now = deps.now ?? (() => new Date());
  /** Runs this process is working on. */
  const running = new Map<string, { stop: AbortController; done: Promise<void> }>();

  /** The AI features exactly as the site runs them, on one chosen model and the made-up company. */
  function featuresOn(modelId: string) {
    const projects = SAMPLE.projects.map((p) => ({ id: p.id, code: p.code, number: p.number, name: p.name, status: p.status }));
    return createAiFeatureService({
      repo: {
        ...deps.repo,
        load: async () => {
          const config = await deps.repo.load();
          return { ...config, defaults: { ...config.defaults, chat: modelId }, jobs: {} };
        },
      },
      listProjectsFor: async () => projects,
      timeZone: SAMPLE_ZONE,
      allowPrivateHosts: deps.allowPrivateHosts,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.usage ? { featureUsage: { record: (f) => deps.usage!.record({ ...f, feature: 'quality check' }) } } : {}),
      ...(deps.logger ? { logger: deps.logger } : {}),
      limits: { perMinute: 100_000, perDay: 100_000 },
    });
  }

  async function answer(ai: ReturnType<typeof featuresOn>, q: QualityQuestion, signal: AbortSignal): Promise<{ said: string; wrong: string | null }> {
    const who = { userId: SAMPLE_VIEWER.userId, roles: SAMPLE_VIEWER.roles };
    if (q.kind === 'describe') {
      const t = await ai.parseTask({ text: q.text, today: SAMPLE_TODAY }, who);
      return { said: [t.title, t.dueDate, t.priority, t.project?.name, t.recurrence?.freq].filter(Boolean).join(' · '), wrong: q.check(t) };
    }
    if (q.kind === 'priority') {
      const p = await ai.suggestPriority(q.task, who);
      return { said: [p.priority, p.reason].filter(Boolean).join(' · '), wrong: q.check(p) };
    }
    const tools = createMicoAiTools({ data: createMemoryMicoAiData(SAMPLE), files: SAMPLE_FILES, timeZone: SAMPLE_ZONE, now: () => SAMPLE_NOW });
    const out = await runTurn(
      {
        complete: (req) => ai.chat(req, undefined),
        tools: tools.catalogue,
        runTool: (name, args) => tools.run({ ...SAMPLE_VIEWER, lang: q.lang }, name, args),
        context: { today: SAMPLE_TODAY, todayLabel: 'Wed 18 Mar 2026', timeZone: SAMPLE_ZONE, userName: 'Nadia Harib', lang: q.lang },
      },
      { question: q.text, history: [], summary: null, earlier: [], signal },
    );
    return { said: wordsOf(out), wrong: q.check(out) };
  }

  async function one(ai: ReturnType<typeof featuresOn>, model: string, q: QualityQuestion, stop: AbortSignal): Promise<QualityResult> {
    const started = Date.now();
    const limit = new AbortController();
    const abort = () => limit.abort();
    stop.addEventListener('abort', abort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { said, wrong } = await Promise.race([
        answer(ai, q, limit.signal),
        new Promise<never>((_, no) => {
          timer = setTimeout(() => {
            limit.abort();
            no(new Error('No answer within 2 minutes.'));
          }, QUESTION_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
      const ms = Date.now() - started;
      return { model, question: q.id, mark: wrong ? 'wrong' : ms > AI_SLOW_MS ? 'slow' : 'right', ms, answer: said.slice(0, 1000), why: wrong };
    } catch (err) {
      return { model, question: q.id, mark: 'failed', ms: Date.now() - started, answer: '', why: (err instanceof Error ? err.message : 'It failed.').slice(0, 300) };
    } finally {
      clearTimeout(timer);
      stop.removeEventListener('abort', abort);
    }
  }

  async function work(id: string, models: RunModel[], stop: AbortSignal): Promise<void> {
    const results: QualityResult[] = [];
    let status = 'DONE';
    try {
      outer: for (const m of models) {
        const ai = featuresOn(m.id);
        for (const q of questions) {
          if (stop.aborted || deps.paused?.()) {
            status = 'STOPPED';
            break outer;
          }
          // Switched off meanwhile: the site would quietly answer with another model, so say so instead.
          const ready = usableModels(await deps.repo.load(), 'chat').some((x) => x.id === m.id);
          const r: QualityResult = ready ? await one(ai, m.id, q, stop) : { model: m.id, question: q.id, mark: 'failed', ms: 0, answer: '', why: 'This model was switched off while the check was running.' };
          if (stop.aborted) {
            status = 'STOPPED';
            break outer;
          }
          results.push(r);
          // Stopped from another server process: the row says so.
          const { count } = await prisma.aiQualityRun.updateMany({ where: { id, status: 'RUNNING' }, data: { results: results as unknown as Prisma.InputJsonValue, done: results.length } });
          if (!count) return;
        }
      }
      await prisma.aiQualityRun.updateMany({ where: { id, status: 'RUNNING' }, data: { status, finishedAt: now() } });
    } catch (err) {
      deps.logger?.error('AI quality check failed', { err });
      await prisma.aiQualityRun.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'FAILED', error: 'Something went wrong. Run it again.', finishedAt: now() } }).catch(() => undefined);
    }
  }

  /** A run a restart cut off is closed, so the next one can start. */
  async function closeStale(): Promise<void> {
    await prisma.aiQualityRun.updateMany({
      where: { status: 'RUNNING', updatedAt: { lt: new Date(now().getTime() - STALE_MS) }, id: { notIn: [...running.keys()] } },
      data: { status: 'FAILED', error: 'The server restarted while it was running. Run it again.', finishedAt: now() },
    });
  }

  type Row = Prisma.AiQualityRunGetPayload<object>;
  function summary(r: Row) {
    const results = (r.results as unknown as QualityResult[]) ?? [];
    const models = (r.models as unknown as RunModel[]) ?? [];
    return {
      id: r.id,
      status: r.status as 'RUNNING' | 'DONE' | 'STOPPED' | 'FAILED',
      total: r.total,
      done: r.done,
      error: r.error,
      createdAt: r.createdAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      models: models.map((m) => {
        const mine = results.filter((x) => x.model === m.id);
        const count = (k: QualityMark) => mine.filter((x) => x.mark === k).length;
        return { ...m, answered: mine.length, right: count('right'), wrong: count('wrong'), slow: count('slow'), failed: count('failed'), averageMs: mine.length ? Math.round(mine.reduce((n, x) => n + x.ms, 0) / mine.length) : 0 };
      }),
    };
  }
  const detail = (r: Row) => ({ ...summary(r), questions: questions.map((q) => ({ id: q.id, lang: q.lang, kind: q.kind, text: q.text })), results: r.results as unknown as QualityResult[] });

  async function list() {
    await closeStale();
    return (await prisma.aiQualityRun.findMany({ orderBy: { createdAt: 'desc' }, take: QUALITY_KEEP_RUNS })).map(summary);
  }
  async function get(id: string) {
    await closeStale();
    const r = await prisma.aiQualityRun.findUnique({ where: { id } });
    if (!r) throw new NotFoundError('That quality check doesn’t exist.');
    return detail(r);
  }

  async function start(userId: string, modelIds: string[]) {
    if (deps.paused?.()) throw new ConflictError('The site is being restored. Try again in a few minutes.');
    const config = await deps.repo.load();
    const usable = new Set(usableModels(config, 'chat').map((m) => m.id));
    const ids = [...new Set(modelIds)];
    if (!ids.length || ids.length > MAX_QUALITY_MODELS) throw new ValidationError('Choose 1 to 3 models.');
    if (ids.some((id) => !usable.has(id))) throw new ValidationError('One of these models can’t be used now. Reload the page and choose again.');
    await closeStale();
    const models = ids.map((id) => ({ id, name: nameOf(config, id) }));
    // Two administrators pressing at the same moment: one starts.
    const busy = () => new ConflictError('A quality check is already running. Wait for it, or stop it first.');
    const lock = createPrismaBackupLock(prisma, { name: 'ai-quality-start', leaseMs: 30_000 });
    if (!(await lock.acquire(new Date()))) throw busy();
    let row: Row;
    try {
      if (await prisma.aiQualityRun.count({ where: { status: 'RUNNING' } })) throw busy();
      row = await prisma.aiQualityRun.create({ data: { startedById: userId, status: 'RUNNING', models, results: [], total: models.length * questions.length } });
    } finally {
      await lock.release();
    }
    await deps.audit?.record({ userId, module: 'ai', action: 'ai.quality.run', entityId: row.id, newValue: { models: models.map((m) => m.name) } }).catch(() => undefined);
    const old = await prisma.aiQualityRun.findMany({ orderBy: { createdAt: 'desc' }, skip: QUALITY_KEEP_RUNS, take: 100, select: { id: true } });
    if (old.length) await prisma.aiQualityRun.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    const stop = new AbortController();
    const done = work(row.id, models, stop.signal).finally(() => running.delete(row.id));
    running.set(row.id, { stop, done });
    return detail(row);
  }

  async function stop(id: string) {
    running.get(id)?.stop.abort();
    await prisma.aiQualityRun.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'STOPPED', finishedAt: now() } });
    return get(id);
  }

  /** Tests: wait for a run to end. */
  const settled = (id: string) => running.get(id)?.done ?? Promise.resolve();
  return { list, get, start, stop, settled, questionCount: questions.length };
}
export type AiQualityService = ReturnType<typeof createAiQualityService>;
