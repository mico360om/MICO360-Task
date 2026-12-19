import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { TaskRemindService } from './task-remind-service';

export interface TaskRemindRouteDeps {
  service: TaskRemindService;
  guard: AuthGuard;
  /** Reminders one person may send a minute (the site's general limit aside) — far more than anyone sends by hand. */
  perMinute?: number;
}

export const REMINDERS_PER_MINUTE = 30;

/**
 * Send reminder (owner, 20 Dec 2026):
 *   GET  /tasks/:id/remind — what the dialog offers: may the person send, the channels (unavailable with why), the
 *                            assignees but themselves, each with what they can get;
 *   POST /tasks/:id/remind — { channels: ('email'|'sms')[], userIds: string[], note?: string } → { results } per
 *                            person. 409 REMINDER_JUST_SENT for a double click (same sender, task and channels
 *                            within 10 s). Staff only (a client account is refused by the guard's route table);
 *                            an archived project or task refuses it (archive-guard), a merged task too (merge-routes).
 */
export async function registerTaskRemindRoutes(app: FastifyInstance, deps: TaskRemindRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const viewer = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });

  app.get('/tasks/:id/remind', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    return { data: await service.options(viewer(req), id) };
  });

  app.post('/tasks/:id/remind', { preHandler: guard.authenticate, config: { rateLimit: { max: deps.perMinute ?? REMINDERS_PER_MINUTE, timeWindow: '1 minute' } } }, async (req) => {
    const { id } = req.params as { id: string };
    return { data: await service.send(viewer(req), id, req.body ?? {}) };
  });
}
