import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AiQualityService } from '../ai-quality/quality-service';
import { FEEDBACK_FEATURES, FEEDBACK_REASONS, type AiFeedbackService } from './ai-feedback-service';
import type { AiFeatureUsage } from './ai-feature-usage';

const id = z.string().trim().min(1).max(64);
const days = z.coerce.number().int().min(1).max(90).default(30);
const rateBody = z.object({
  feature: z.enum(FEEDBACK_FEATURES),
  subjectId: id,
  helpful: z.boolean().nullable(),
  reason: z.enum(FEEDBACK_REASONS).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  share: z.boolean().optional(),
  answer: z.string().max(20_000).nullable().optional(),
});
const mineQuery = z.object({ feature: z.enum(FEEDBACK_FEATURES), ids: z.string().max(8000).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100)) });
const listQuery = z.object({ days, feature: z.enum(FEEDBACK_FEATURES).optional(), helpful: z.enum(['yes', 'no']).optional() });

export interface AiInsightsDeps {
  guard: AuthGuard;
  usage: AiFeatureUsage;
  feedback: AiFeedbackService;
  quality: AiQualityService;
}

/**
 * Better AI (24 Dec 2026), AI Management — administrators only, but for rating an answer:
 *   GET  /ai/usage?days=30                  calls, failures and speed by feature and model
 *   PUT  /ai/feedback                       anyone: "Was this helpful?" on an answer of theirs
 *   GET  /ai/feedback/mine?feature=&ids=    anyone: their own ratings of these answers
 *   GET  /ai/feedback?days=&feature=&helpful=   the ratings, without names
 *   GET  /ai/quality/runs · GET /ai/quality/runs/:id · POST /ai/quality/runs {models} · POST …/:id/stop
 */
export async function registerAiInsightsRoutes(app: FastifyInstance, { guard, usage, feedback, quality }: AiInsightsDeps): Promise<void> {
  const admin = { preHandler: guard.requireRoles('ADMIN') };
  const auth = { preHandler: guard.authenticate };
  const user = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const runId = (req: FastifyRequest) => id.parse((req.params as { id: string }).id);

  app.get('/ai/usage', admin, async (req) => ({ data: await usage.read(z.object({ days }).parse(req.query ?? {}).days) }));

  app.put('/ai/feedback', auth, async (req) => ({ data: await feedback.rate(user(req), rateBody.parse(req.body ?? {})) }));
  app.get('/ai/feedback/mine', auth, async (req) => {
    const q = mineQuery.parse(req.query ?? {});
    return { data: await feedback.mine(req.user!.id, q.feature, q.ids) };
  });
  app.get('/ai/feedback', admin, async (req) => {
    const q = listQuery.parse(req.query ?? {});
    return { data: await feedback.list({ days: q.days, feature: q.feature, helpful: q.helpful === undefined ? undefined : q.helpful === 'yes' }) };
  });

  app.get('/ai/quality/runs', admin, async () => ({ data: { runs: await quality.list(), questions: quality.questionCount } }));
  app.get('/ai/quality/runs/:id', admin, async (req) => ({ data: await quality.get(runId(req)) }));
  app.post('/ai/quality/runs', admin, async (req, reply) => {
    const { models } = z.object({ models: z.array(id).min(1).max(3) }).parse(req.body ?? {});
    return reply.status(202).send({ data: await quality.start(req.user!.id, models) });
  });
  app.post('/ai/quality/runs/:id/stop', admin, async (req) => ({ data: await quality.stop(runId(req)) }));
}
