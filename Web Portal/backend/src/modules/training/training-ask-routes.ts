import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { AiCallStoppedError } from '../ai/ai-network';
import { ASK_MAX, type CourseHelper } from './training-ask';
import type { TrainingLearner } from './training-learner';
import { trainingLang } from './training-routes';

/**
 * Learning Hub helper (owner, 26 Dec 2026), staff only — there is no such route in the Client portal, the route table
 * refuses a client account's session here, and the learner service refuses one again.
 *
 *   GET  /training/helper/status     { on } — whether the panel is offered (the switch and a chat model)
 *   POST /training/lessons/:id/ask   { question } → { found, answer, links }. Nothing is saved.
 */
export interface TrainingAskRouteDeps {
  helper: CourseHelper;
  learner: Pick<TrainingLearner, 'localeOf'>;
  guard: AuthGuard;
  /** Questions per person a minute, before the AI limits (default 20). */
  asksPerMinute?: number;
}

const askBody = z.object({ question: z.string().trim().min(1).max(ASK_MAX) }).strict();

export async function registerTrainingAskRoutes(app: FastifyInstance, deps: TrainingAskRouteDeps): Promise<void> {
  const { helper, learner, guard } = deps;

  app.get('/training/helper/status', { preHandler: guard.authenticate }, async () => ({ data: await helper.status() }));

  app.post(
    '/training/lessons/:id/ask',
    { preHandler: guard.authenticate, config: { rateLimit: { max: deps.asksPerMinute ?? 20, timeWindow: '1 minute' } } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { question } = askBody.parse(req.body ?? {});
      const userId = req.user!.id;
      const lang = await trainingLang(req, () => learner.localeOf(userId));
      // The person left the page: the AI is not asked any further.
      const gone = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) gone.abort();
      };
      reply.raw.once('close', onClose);
      reply.header('Cache-Control', 'no-store');
      try {
        return { data: await helper.ask({ userId, lessonId: (req.params as { id: string }).id, question, lang, signal: gone.signal }) };
      } catch (err) {
        // Nobody is there to read it, and it is not an error to record.
        if (err instanceof AiCallStoppedError) return reply.status(499).send({ error: { code: 'STOPPED', message: 'Stopped.' } });
        throw err;
      } finally {
        reply.raw.off('close', onClose);
      }
    },
  );
}
