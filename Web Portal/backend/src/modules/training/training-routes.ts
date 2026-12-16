import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { trainingFileHeaders } from './training-files';
import type { LearnerMode, TrainingLearner } from './training-learner';
import { localizeTraining, trainingLangOf, type TrainingLang } from './starter/starter-locale';

/**
 * Arabic version (Dec 2026): the language of a training answer — the website says it (`?lang=en|ar`, the language
 * on screen, which may have just changed), else the person's account language (User.locale).
 */
export async function trainingLang(req: FastifyRequest, fallback?: () => Promise<TrainingLang>): Promise<TrainingLang> {
  const q = (req.query as { lang?: unknown } | undefined)?.lang;
  if (q === 'en' || q === 'ar') return q;
  return fallback ? fallback().catch(() => 'en' as const) : trainingLangOf(q);
}

/**
 * Taking training over HTTP. Staff routes (/training/*): the guard's route table refuses a client
 * account's session, and the learner service refuses one again. The public certificate check
 * (GET /training/verify/:code) needs no sign-in and answers only the course, the name, the dates and
 * the status — 30 checks a minute per address. The Client portal's routes are in portal-training-routes.ts
 * (the same handlers in client mode).
 */
export interface TrainingRouteDeps {
  learner: TrainingLearner;
  guard: AuthGuard;
  /** Certificate checks per address a minute (default 30). */
  verifyPerMinute?: number;
  /** Ratings, questions and "outdated" reports per person a minute (default 10). */
  feedbackPerMinute?: number;
  /** Progress saves per person a minute (default 240: a video saves every few seconds). */
  progressPerMinute?: number;
  /** Training files per person a minute (default 60). */
  filesPerMinute?: number;
  /** Certificate PDFs per person a minute (default 10). */
  pdfsPerMinute?: number;
}

type Params = { id?: string; code?: string };

/** The handlers both families share, in one mode (staff or client). */
export function learnerHandlers(deps: TrainingRouteDeps, mode: LearnerMode) {
  const { learner, guard } = deps;
  const me = (req: FastifyRequest) => req.user!.id;
  const id = (req: FastifyRequest) => (req.params as Params).id;
  const limit = (max: number) => ({ preHandler: guard.authenticate, config: { rateLimit: { max, timeWindow: '1 minute' } } });
  /** Built-in course words in the learner's language (starter/starter-locale.ts). */
  const out = async <T>(req: FastifyRequest, data: T) => ({ data: localizeTraining(data, await trainingLang(req, () => learner.localeOf(me(req)))) });
  return {
    out,
    signedIn: { preHandler: guard.authenticate },
    progressLimit: limit(deps.progressPerMinute ?? 240),
    feedbackLimit: limit(deps.feedbackPerMinute ?? 10),
    fileLimit: limit(deps.filesPerMinute ?? 60),
    pdfLimit: limit(deps.pdfsPerMinute ?? 10),
    catalogue: async (req: FastifyRequest) => out(req, await learner.catalogue(me(req), mode, req.query)),
    course: async (req: FastifyRequest) => out(req, await learner.course(me(req), mode, id(req))),
    start: async (req: FastifyRequest) => out(req, await learner.start(me(req), mode, id(req))),
    lesson: async (req: FastifyRequest) => out(req, await learner.lesson(me(req), mode, id(req))),
    progress: async (req: FastifyRequest) => out(req, await learner.saveProgress(me(req), mode, id(req), req.body)),
    complete: async (req: FastifyRequest) => out(req, await learner.complete(me(req), mode, id(req))),
    startAttempt: async (req: FastifyRequest) => out(req, await learner.startAttempt(me(req), mode, id(req))),
    saveAnswers: async (req: FastifyRequest) => out(req, await learner.saveAnswers(me(req), mode, id(req), req.body)),
    submit: async (req: FastifyRequest) => out(req, await learner.submit(me(req), mode, id(req), req.body)),
    result: async (req: FastifyRequest) => out(req, await learner.result(me(req), mode, id(req))),
    file: async (req: FastifyRequest, reply: FastifyReply) => {
      const f = await learner.file(me(req), mode, id(req));
      return reply.headers(trainingFileHeaders(f)).send(f.content);
    },
    certificatePdf: async (req: FastifyRequest, reply: FastifyReply) => {
      const made = await learner.certificatePdf(me(req), mode, id(req), await trainingLang(req, () => learner.localeOf(me(req))));
      return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `attachment; filename="${made.fileName}"`).header('Cache-Control', 'no-store').send(made.pdf);
    },
    feedback: async (req: FastifyRequest, reply: FastifyReply) => reply.status(201).send(await out(req, await learner.feedback(me(req), mode, id(req), req.body))),
    tour: async (req: FastifyRequest) => out(req, await learner.tour(me(req), mode, req.body)),
  };
}

export async function registerTrainingRoutes(app: FastifyInstance, deps: TrainingRouteDeps): Promise<void> {
  const { learner } = deps;
  const h = learnerHandlers(deps, 'staff');
  const me = (req: FastifyRequest) => req.user!.id;

  app.get('/training/access', h.signedIn, async (req) => ({ data: await learner.access(me(req)) }));
  app.get('/training/me', h.signedIn, async (req) => h.out(req, await learner.me(me(req), 'staff')));
  app.get('/training/catalogue', h.signedIn, h.catalogue);
  app.get('/training/learn', h.signedIn, async (req) => h.out(req, await learner.learn(me(req), req.query)));
  app.get('/training/courses/:id', h.signedIn, h.course);
  app.post('/training/courses/:id/start', h.signedIn, h.start);
  app.get('/training/lessons/:id', h.signedIn, h.lesson);
  app.put('/training/lessons/:id/progress', h.progressLimit, h.progress);
  app.post('/training/lessons/:id/complete', h.signedIn, h.complete);
  app.post('/training/lessons/:id/attempts', h.signedIn, h.startAttempt);
  app.put('/training/attempts/:id', h.progressLimit, h.saveAnswers);
  app.post('/training/attempts/:id/submit', h.signedIn, h.submit);
  app.get('/training/attempts/:id', h.signedIn, h.result);
  app.get('/training/files/:id', h.fileLimit, h.file);
  app.get('/training/certificates/:id/pdf', h.pdfLimit, h.certificatePdf);
  app.post('/training/courses/:id/feedback', h.feedbackLimit, h.feedback);
  app.put('/training/tour', h.signedIn, h.tour);

  // Public: anyone with a certificate's code (its PDF's link) — no sign-in, only the five facts.
  app.get(
    '/training/verify/:code',
    { config: { rateLimit: { max: deps.verifyPerMinute ?? 30, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => `training-verify:${req.ip}` } } },
    // Arabic version: a built-in course's title in the language the page asks for (no sign-in: no account language).
    async (req, reply) => reply.header('Cache-Control', 'no-store').send({ data: localizeTraining(await learner.verify((req.params as Params).code), await trainingLang(req)) }),
  );
}
