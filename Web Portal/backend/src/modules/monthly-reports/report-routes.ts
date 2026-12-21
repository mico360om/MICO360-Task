import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError, ValidationError } from '../../lib/http-errors';
import { fileTooLargeMessage } from '../../lib/upload-safety';
import { isClientRoles } from '../clients/client-kind';
import type { PickOf } from '../companies/company-pick';
import type { TrainingUpload } from '../training/training-files';
import { LIMITS as TRAINING_LIMITS } from '../training/training-types';
import { REPORT_STATUSES } from './status-rules';
import type { ReportService, ReportViewer } from './report-service';

/**
 * Monthly reports (design §7): one report over HTTP. Signed-in staff only; who may see a report is the service's
 * question (404 for anyone else, on every route here — its files, history and trends too). Clients are refused.
 *
 *   GET    /monthly-reports/access                 own   is this person part of monthly reporting (the sidebar)
 *   GET    /monthly-reports                        list  the reports this person may see (?month=&status=&scope=mine|review|all&projectId=)
 *   GET    /monthly-reports/trends?target=&key=    12 months of one field or figure of a target
 *   GET    /monthly-reports/:id                    the report: structure, answers, figures, last month, comments, can, lock
 *   PUT    /monthly-reports/:id/answers            save { answers, version } (needs the lock; 409 on a newer copy)
 *   POST   /monthly-reports/:id/lock               { takeOver? } the 5-minute editing lock
 *   POST   /monthly-reports/:id/submit|recall|start-review|return|approve|reopen
 *                                                  submit / return / approve carry { version } — the copy the person saw (409 REPORT_VERSION when newer)
 *   POST   /monthly-reports/:id/comments           { fieldId?, body }
 *   GET    /monthly-reports/:id/history            every event, oldest first
 *   POST   /monthly-reports/:id/files              multipart: one file + fieldId
 *   GET    /monthly-reports/:id/files/:fileId      the file (private folder; never under /uploads)
 *   DELETE /monthly-reports/:id/files/:fileId
 */
export interface MonthlyReportRouteDeps {
  service: ReportService;
  guard: AuthGuard;
  /** The request's company pick: a foreign x-company-id is refused (403) before anything is read. */
  pickOf?: PickOf;
}

const id = z.string().min(1).max(191);
const idParam = z.object({ id });
const fileParam = z.object({ id, fileId: id });
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const listQuery = z.object({ month: month.optional(), status: z.enum(REPORT_STATUSES).optional(), scope: z.enum(['mine', 'review', 'all']).optional(), projectId: id.optional() });
const trendQuery = z.object({ target: z.string().min(1).max(200), key: z.string().min(1).max(100) });
const answersBody = z.object({ answers: z.record(z.string().max(60), z.unknown()), version: z.number().int().min(0) }).strict();
const lockBody = z.object({ takeOver: z.boolean().optional() }).strict();
const reasonBody = z.object({ reason: z.string().max(4000) }).strict();
/** The copy the person was looking at: required by the service for submit / return / approve (checked after access, so outsiders still get 404). */
const version = z.number().int().min(0).optional();
const versionBody = z.object({ version }).strict();
const returnBody = z.object({ reason: z.string().max(4000), version, comments: z.array(z.object({ fieldId: z.string().max(60), body: z.string().max(4000) }).strict()).max(100).optional() }).strict();
const commentBody = z.object({ fieldId: z.string().max(60).nullable().optional(), body: z.string().max(4000) }).strict();
const empty = z.object({}).strict();

/** The one file of a multipart request (training's document size limit) and its text fields; plain words when it is too big or missing. */
async function readUpload(req: FastifyRequest): Promise<{ file: TrainingUpload; fields: Record<string, string> }> {
  const max = TRAINING_LIMITS.documentBytes;
  const tooLarge = (err: unknown) => (err as { code?: string })?.code === 'FST_REQ_FILE_TOO_LARGE';
  let part;
  try {
    part = await req.file({ limits: { fileSize: max, files: 1 } });
  } catch (err) {
    if (tooLarge(err)) throw new ValidationError(fileTooLargeMessage(max));
    if ((err as { code?: string })?.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') throw new ValidationError('Choose a file to upload.');
    throw err;
  }
  if (!part) throw new ValidationError('Choose a file to upload.');
  let content: Buffer;
  try {
    content = await part.toBuffer();
  } catch (err) {
    if (tooLarge(err)) throw new ValidationError(fileTooLargeMessage(max));
    throw err;
  }
  if (part.file.truncated) throw new ValidationError(fileTooLargeMessage(max));
  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries(part.fields ?? {})) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first && first.type === 'field' && typeof first.value === 'string') fields[name] = first.value;
  }
  return { file: { filename: part.filename, mimeType: part.mimetype, content }, fields };
}

export async function registerMonthlyReportRoutes(app: FastifyInstance, deps: MonthlyReportRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const auth = { preHandler: guard.authenticate };
  const viewer = async (req: FastifyRequest): Promise<ReportViewer> => {
    const roles = req.user!.roles ?? [];
    if (isClientRoles(roles)) throw new NotFoundError('Not found.');
    const pick = deps.pickOf ? await deps.pickOf(req) : null;
    return { id: req.user!.id, roles, ...(req.user!.managerView ? { managerView: true } : {}), ...(pick ? { pick } : {}), ip: req.ip ?? null };
  };
  const rid = (req: FastifyRequest) => idParam.parse(req.params).id;

  app.get('/monthly-reports/access', auth, async (req) => ({ data: await service.access(await viewer(req)) }));
  app.get('/monthly-reports', auth, async (req) => ({ data: await service.list(await viewer(req), listQuery.parse(req.query ?? {})) }));
  app.get('/monthly-reports/trends', auth, async (req) => {
    const q = trendQuery.parse(req.query ?? {});
    return { data: await service.trends(await viewer(req), q.target, q.key) };
  });
  app.get('/monthly-reports/:id', auth, async (req) => ({ data: await service.get(await viewer(req), rid(req)) }));
  app.put('/monthly-reports/:id/answers', auth, async (req) => ({ data: await service.save(await viewer(req), rid(req), answersBody.parse(req.body ?? {})) }));
  app.post('/monthly-reports/:id/lock', auth, async (req) => ({ data: await service.lock(await viewer(req), rid(req), lockBody.parse(req.body ?? {}).takeOver === true) }));

  app.post('/monthly-reports/:id/submit', auth, async (req) => {
    const body = versionBody.parse(req.body ?? {});
    return { data: await service.act(await viewer(req), rid(req), 'submit', body) };
  });
  app.post('/monthly-reports/:id/recall', auth, async (req) => {
    empty.parse(req.body ?? {});
    return { data: await service.act(await viewer(req), rid(req), 'recall') };
  });
  app.post('/monthly-reports/:id/start-review', auth, async (req) => {
    empty.parse(req.body ?? {});
    return { data: await service.act(await viewer(req), rid(req), 'startReview') };
  });
  app.post('/monthly-reports/:id/return', auth, async (req) => ({ data: await service.act(await viewer(req), rid(req), 'return', returnBody.parse(req.body ?? {})) }));
  app.post('/monthly-reports/:id/approve', auth, async (req) => {
    const body = versionBody.parse(req.body ?? {});
    return { data: await service.act(await viewer(req), rid(req), 'approve', body) };
  });
  app.post('/monthly-reports/:id/reopen', auth, async (req) => ({ data: await service.act(await viewer(req), rid(req), 'reopen', reasonBody.parse(req.body ?? {})) }));
  app.post('/monthly-reports/:id/comments', auth, async (req, reply) => reply.status(201).send({ data: await service.comment(await viewer(req), rid(req), commentBody.parse(req.body ?? {})) }));
  app.get('/monthly-reports/:id/history', auth, async (req) => ({ data: await service.history(await viewer(req), rid(req)) }));

  app.post('/monthly-reports/:id/files', auth, async (req, reply) => {
    const v = await viewer(req);
    const reportId = rid(req);
    await service.checkUpload(v, reportId); // 404 / 403 before the file is read
    const { file, fields } = await readUpload(req);
    const query = (req.query ?? {}) as Record<string, unknown>;
    const fromQuery = typeof query.fieldId === 'string' ? query.fieldId : '';
    const fieldId = (fields.fieldId ?? fromQuery).trim();
    if (!fieldId) throw new ValidationError('Choose a file field of this report.');
    return reply.status(201).send({ data: await service.uploadFile(v, reportId, fieldId, file) });
  });
  app.get('/monthly-reports/:id/files/:fileId', auth, async (req, reply) => {
    const p = fileParam.parse(req.params);
    const f = await service.readFile(await viewer(req), p.id, p.fileId);
    return reply.headers(f.headers).send(f.content);
  });
  app.delete('/monthly-reports/:id/files/:fileId', auth, async (req, reply) => {
    const p = fileParam.parse(req.params);
    await service.removeFile(await viewer(req), p.id, p.fileId);
    return reply.status(204).send();
  });
}
