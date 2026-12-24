import type { PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../lib/http-errors';

/**
 * "Was this helpful?" (owner, 24 Dec 2026): a person's thumbs up or down on an AI answer, with an optional reason and
 * note. The question and the answer are kept only when the person ticks "Share"; administrators see the ratings without
 * names. One rating per person and answer: rating again replaces it, and null takes it back.
 */
export const FEEDBACK_FEATURES = ['MICO AI', 'catch me up', 'Team update'] as const;
export type FeedbackFeature = (typeof FEEDBACK_FEATURES)[number];
export const FEEDBACK_REASONS = ['WRONG', 'MISSING', 'UNCLEAR', 'LANGUAGE', 'OTHER'] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];
/** Ratings go after a year. */
export const FEEDBACK_KEEP_DAYS = 365;
const MAX_LISTED = 200;

export interface FeedbackInput {
  feature: FeedbackFeature;
  /** A MICO AI answer's id; a task's (Catch me up) or a project's (Team update), then "#" and a mark of its own for each answer. */
  subjectId: string;
  /** Null: take the rating back. */
  helpful: boolean | null;
  reason?: FeedbackReason | null;
  note?: string | null;
  share?: boolean;
  /** Catch me up and Team update: the words shown (kept only with `share`). MICO AI's own are read from the chat. */
  answer?: string | null;
}
export interface FeedbackView {
  subjectId: string;
  helpful: boolean;
  reason: string | null;
  note: string | null;
  shared: boolean;
}

export interface FeedbackDeps {
  prisma: PrismaClient;
  /** May this person open the task or project? */
  canOpen(user: { id: string; roles: string[] }, type: 'task' | 'project', id: string): Promise<boolean>;
  modelName(feature: string): Promise<string | null>;
  now?: () => Date;
}

const view = (r: { subjectId: string; helpful: boolean; reason: string | null; note: string | null; shared: boolean }): FeedbackView => ({ subjectId: r.subjectId, helpful: r.helpful, reason: r.reason, note: r.note, shared: r.shared });

export function createAiFeedbackService({ prisma, canOpen, modelName, now = () => new Date() }: FeedbackDeps) {
  /** The answer rated, if it is the person's own (MICO AI) or about a record they may open. */
  async function subject(user: { id: string; roles: string[] }, input: FeedbackInput): Promise<{ question: string | null; answer: string | null; model: string | null }> {
    if (input.feature !== 'MICO AI') {
      if (!(await canOpen(user, input.feature === 'Team update' ? 'project' : 'task', input.subjectId.split('#')[0]!))) throw new NotFoundError('That answer doesn’t exist.');
      return { question: null, answer: input.answer?.trim() || null, model: await modelName(input.feature).catch(() => null) };
    }
    const a = await prisma.micoAiMessage.findFirst({ where: { id: input.subjectId, role: 'assistant', status: 'DONE', chat: { userId: user.id } }, select: { chatId: true, text: true, content: true, createdAt: true } });
    if (!a) throw new NotFoundError('That answer doesn’t exist.');
    const q = input.share ? await prisma.micoAiMessage.findFirst({ where: { chatId: a.chatId, role: 'user', createdAt: { lte: a.createdAt } }, orderBy: { createdAt: 'desc' }, select: { text: true } }) : null;
    return { question: q?.text ?? null, answer: a.text, model: (a.content as { model?: string | null } | null)?.model ?? null };
  }

  async function rate(user: { id: string; roles: string[] }, input: FeedbackInput): Promise<FeedbackView | null> {
    const key = { subjectId: input.subjectId, feature: input.feature, userId: user.id };
    if (input.helpful === null) {
      await prisma.aiFeedback.deleteMany({ where: key });
      return null;
    }
    const about = await subject(user, input);
    const data = {
      helpful: input.helpful,
      reason: input.helpful ? null : (input.reason ?? null),
      note: input.note?.trim().slice(0, 500) || null,
      model: about.model,
      shared: !!input.share,
      question: input.share ? (about.question?.slice(0, 4000) ?? null) : null,
      answer: input.share ? (about.answer?.slice(0, 20_000) ?? null) : null,
    };
    return view(await prisma.aiFeedback.upsert({ where: { subjectId_feature_userId: key }, create: { ...key, ...data, createdAt: now() }, update: { ...data, createdAt: now() } }));
  }

  /** The person's own ratings of these answers (the page shows them again). */
  async function mine(userId: string, feature: FeedbackFeature, subjectIds: string[]): Promise<FeedbackView[]> {
    if (!subjectIds.length) return [];
    return (await prisma.aiFeedback.findMany({ where: { userId, feature, subjectId: { in: subjectIds } } })).map(view);
  }

  /** For administrators: how many of each, and the newest ratings — never whose they are. */
  async function list(q: { days: number; feature?: FeedbackFeature; helpful?: boolean }) {
    const since = new Date(now().getTime() - q.days * 86_400_000);
    const where = { createdAt: { gte: since }, ...(q.feature ? { feature: q.feature } : {}) };
    const [totals, reasons, rows] = await Promise.all([
      prisma.aiFeedback.groupBy({ by: ['feature', 'model', 'helpful'], where, _count: { _all: true } }),
      prisma.aiFeedback.groupBy({ by: ['reason'], where: { ...where, helpful: false }, _count: { _all: true } }),
      prisma.aiFeedback.findMany({
        where: { ...where, ...(q.helpful === undefined ? {} : { helpful: q.helpful }) },
        orderBy: { createdAt: 'desc' },
        take: MAX_LISTED,
        select: { id: true, feature: true, helpful: true, reason: true, note: true, model: true, shared: true, question: true, answer: true, createdAt: true },
      }),
    ]);
    return {
      totals: totals.map((t) => ({ feature: t.feature, model: t.model, helpful: t.helpful, count: t._count._all })),
      reasons: reasons.map((r) => ({ reason: r.reason, count: r._count._all })),
      rows: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    };
  }

  async function prune(): Promise<number> {
    return (await prisma.aiFeedback.deleteMany({ where: { createdAt: { lt: new Date(now().getTime() - FEEDBACK_KEEP_DAYS * 86_400_000) } } })).count;
  }

  return { rate, mine, list, prune };
}
export type AiFeedbackService = ReturnType<typeof createAiFeedbackService>;
