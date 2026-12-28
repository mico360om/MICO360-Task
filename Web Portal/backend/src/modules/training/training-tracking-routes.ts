import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { attachmentDisposition } from '../clients/portal-routes';
import { requestLang } from '../../lib/export-i18n';
import { trainingLang } from './training-routes';
import type { TrainingLang } from './starter/starter-locale';
import type { TrainingTracking } from './training-tracking';
import type { CourseReminders } from './training-course-remind';

/**
 * Learning Hub tracking over HTTP (28 Dec 2026): the reports' readers (administrators, Training managers, project
 * managers — the services refuse anyone else); reminders: administrators and Training managers.
 */
export interface TrainingTrackingRouteDeps {
  tracking: TrainingTracking;
  reminders: CourseReminders;
  guard: AuthGuard;
  userName?: (id: string) => Promise<string | null>;
  filesPerMinute?: number;
  sendsPerMinute?: number;
  localeOf?: (id: string) => Promise<TrainingLang>;
}

export async function registerTrainingTrackingRoutes(app: FastifyInstance, deps: TrainingTrackingRouteDeps): Promise<void> {
  const { tracking, reminders, guard } = deps;
  const auth = { preHandler: guard.authenticate };
  const limited = (max: number) => ({ preHandler: guard.authenticate, config: { rateLimit: { max, timeWindow: '1 minute' } } });
  const me = (req: FastifyRequest) => req.user!.id;
  const lang = (req: FastifyRequest) => trainingLang(req, deps.localeOf ? () => deps.localeOf!(me(req)) : undefined);
  const file = async (req: FastifyRequest, reply: FastifyReply, format: 'xlsx' | 'pdf') => {
    const by = (await deps.userName?.(me(req)).catch(() => null)) ?? null;
    const out = await tracking.exportFile(me(req), req.query, format, by, await requestLang(req));
    return reply.header('Content-Type', out.contentType).header('Content-Disposition', attachmentDisposition(out.fileName)).header('Cache-Control', 'no-store').send(out.body);
  };

  app.get('/training/tracking', auth, async (req) => ({ data: await tracking.list(me(req), req.query, await lang(req)) }));
  app.get('/training/tracking/options', auth, async (req) => ({ data: await tracking.options(me(req), await lang(req)) }));
  app.get('/training/tracking/person/:id', auth, async (req) => ({ data: await tracking.person(me(req), (req.params as { id?: string }).id, await lang(req)) }));
  app.get('/training/tracking/export.xlsx', limited(deps.filesPerMinute ?? 10), async (req, reply) => file(req, reply, 'xlsx'));
  app.get('/training/tracking/export.pdf', limited(deps.filesPerMinute ?? 10), async (req, reply) => file(req, reply, 'pdf'));
  app.post('/training/tracking/remind/preview', auth, async (req) => ({ data: await reminders.preview(me(req), req.body, await lang(req)) }));
  app.post('/training/tracking/remind', limited(deps.sendsPerMinute ?? 20), async (req, reply) => reply.code(202).send({ data: await reminders.send(me(req), req.body, req.ip, await lang(req)) }));
  app.get('/training/tracking/remind/:id', auth, async (req) => ({ data: await reminders.progress(me(req), (req.params as { id?: string }).id) }));
}
