import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { LearningService } from './learning-service';

/** Learning goals and reminders (staff): /training/goal, a lesson's time, a course's reminders, the time report. */
export async function registerLearningRoutes(app: FastifyInstance, { service, guard, timePerMinute = 30 }: { service: LearningService; guard: AuthGuard; timePerMinute?: number }): Promise<void> {
  const auth = { preHandler: guard.authenticate };
  const timed = { preHandler: guard.authenticate, config: { rateLimit: { max: timePerMinute, timeWindow: '1 minute' } } };
  const me = (req: FastifyRequest) => req.user!.id;
  const id = (req: FastifyRequest) => (req.params as { id?: string }).id;
  app.get('/training/goal', auth, async (req) => ({ data: await service.view(me(req)) }));
  app.put('/training/goal', auth, async (req) => ({ data: await service.savePrefs(me(req), req.body) }));
  app.put('/training/courses/:id/reminders', auth, async (req) => ({ data: await service.muteCourse(me(req), id(req), req.body) }));
  app.post('/training/lessons/:id/time', timed, async (req) => ({
    // Signed in as someone else: nothing is added to that person's time.
    data: await service.addTime(me(req), id(req), req.user!.actedBy ? { seconds: 0 } : req.body),
  }));
  app.get('/training/goal/settings', auth, async (req) => ({ data: await service.settings(me(req)) }));
  app.put('/training/goal/settings', auth, async (req) => ({ data: await service.saveSettings(me(req), req.body, req.ip) }));
  app.get('/training/reports/time', auth, async (req) => ({ data: await service.timeReport(me(req), req.query) }));
}
