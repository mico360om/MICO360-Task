import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import { NotFoundError } from '../../lib/http-errors';
import type { ErrorLogService } from './error-log-service';
import type { DatabaseCheckResult } from './database-check';
import { HttpError } from '../../lib/http-errors';
import { requestLang } from '../../lib/export-i18n';
import { todayKey } from '../../lib/due-date';
import type { PdfBrand } from '../companies/company-branding';
import { closedSignal } from '../../lib/pdf-worker';
import { buildErrorLogMarkdown, type ExportScope } from './error-log-export';
import { createErrorLogPdfRunner } from './error-log-pdf-run';

export interface ErrorLogRouteDeps {
  service: ErrorLogService;
  guard: AuthGuard;
  /** The verified signed-in person of a request (its bearer token), or null — never taken from the body. */
  userIdOf: (req: FastifyRequest) => string | null;
  audit?: AuditService;
  /** 1.23.1: the database self-check's latest result (null until it ran), shown above the rows; 1.23.2: run it again. */
  databaseCheck?: { latest(): DatabaseCheckResult | null; run?(): Promise<DatabaseCheckResult> };
  /** Export (Dec 2026): the company's time zone, who made the file and the logo on its PDF. */
  timeZone?: string;
  userName?: (userId: string) => Promise<string | null>;
  pdfBrand?: (req: FastifyRequest) => Promise<PdfBrand>;
  now?: () => Date;
}

/** A batch of the page's reports, or one of the browser's security-policy reports, is never bigger than this. */
export const CLIENT_ERROR_BODY_LIMIT = 16 * 1024;
/** Told to a page while an administrator has "Collect browser errors" switched off: it stops sending. */
export const COLLECT_HEADER = 'x-collect-browser-errors';

const listQuery = z.object({
  kind: z.enum(['all', 'errors', 'blocked', 'slow', 'server']).default('all'),
  range: z.enum(['today', '7d', '30d']).default('7d'),
  q: z.string().max(100).optional(),
  status: z.enum(['open', 'fixed']).default('open'),
  before: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  /** 1.23.14: the page knows the Update restart kind (an older page's code gets those rows as Server rows). */
  updates: z.enum(['0', '1']).optional(),
});
/** Export: the same filters, `all` for fixed and not fixed together. */
const exportQuery = z.object({
  format: z.enum(['md', 'pdf']),
  kind: z.enum(['all', 'errors', 'blocked', 'slow', 'server']).default('all'),
  range: z.enum(['today', '7d', '30d']).default('30d'),
  q: z.string().max(100).optional(),
  status: z.enum(['open', 'fixed', 'all']).default('all'),
});
/** Files one administrator can make in a minute (each reads the whole log). */
export const EXPORTS_PER_MINUTE = 6;
const idParam = z.object({ id: z.string().min(1).max(64) });
/** Delete several errors at once: 1 to 500 different ids. */
export const DELETE_MANY_LIMIT = 500;
const deleteBody = z.object({
  ids: z
    .array(z.string().min(1).max(64))
    .min(1)
    .max(DELETE_MANY_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length, 'ids must be unique'),
});

/**
 * Whatever goes wrong with a report — a body too big, of another type, not JSON — the page is answered
 * 204 like any other: nothing it sends about an error may ever cause one it would show.
 */
const quiet = (_err: unknown, _req: FastifyRequest, reply: FastifyReply) => reply.code(204).send();
/** The API's own per-person limit would answer 429; these routes have their own (dropped quietly). */
const reportRoute = { bodyLimit: CLIENT_ERROR_BODY_LIMIT, config: { rateLimit: false as const }, errorHandler: quiet };

async function answer(service: ErrorLogService, reply: FastifyReply) {
  if (!(await service.collectingNow())) reply.header(COLLECT_HEADER, 'off');
  return reply.code(204).send();
}

/**
 * The Error log (1.22.4). Browsers send their errors, blocked files and slow pages to
 * POST /client-errors (any page, signed in or not: the sign-in page matters too) and their own
 * security-policy reports to POST /client-errors/csp. System Settings → Error log reads them with the
 * server's own errors (administrators only).
 */
export async function registerErrorLogRoutes(app: FastifyInstance, deps: ErrorLogRouteDeps): Promise<void> {
  const { service } = deps;
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };

  app.post('/client-errors', reportRoute, async (req, reply) => {
    service.acceptClientBatch({ body: req.body, ip: req.ip, userAgent: req.headers['user-agent'], userId: deps.userIdOf(req) });
    return answer(service, reply);
  });

  // The browser's own reports come in their own content types, read as text here (this scope only).
  await app.register(async (app) => {
    app.addContentTypeParser(['application/csp-report', 'application/reports+json'], { parseAs: 'string', bodyLimit: CLIENT_ERROR_BODY_LIMIT }, (_req, body, done) => done(null, body));
    app.post('/client-errors/csp', reportRoute, async (req, reply) => {
      service.acceptCspReports({ body: req.body, ip: req.ip, userAgent: req.headers['user-agent'] });
      return answer(service, reply);
    });
  });

  app.get('/error-log', admin, async (req) => {
    const q = listQuery.parse(req.query);
    const page = await service.list({ kind: q.kind, range: q.range, q: q.q ?? null, status: q.status, before: q.before ?? null, limit: q.limit, updateKind: q.updates === '1' });
    // 1.23.1: "Database check: OK (MySQL 8.0.46)" or its problems (administrators only, like the rest).
    return { data: { ...page, databaseCheck: deps.databaseCheck?.latest() ?? null } };
  });

  // 1.23.2: "Check again" beside the result — the check runs now (administrators only; clients refused).
  app.post('/error-log/database-check', admin, async (req, reply) => {
    if (!deps.databaseCheck?.run) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'The database check isn’t available.' } });
    return { data: await deps.databaseCheck.run() };
  });

  // Export (Dec 2026): every matching error as one .md or .pdf file. The Audit Log says who took it and what it covered.
  const made = new Map<string, number[]>();
  const renderPdf = createErrorLogPdfRunner({ onError: (err) => app.log.error({ err }, 'the Error Log PDF could not be made') });
  app.get('/error-log/export', admin, async (req, reply) => {
    const { format, ...asked } = exportQuery.parse(req.query);
    const scope: ExportScope = { ...asked, q: asked.q?.trim() || null };
    const at = deps.now?.() ?? new Date();
    const me = req.user!.id;
    const recent = (made.get(me) ?? []).filter((t) => at.getTime() - t < 60_000);
    if (recent.length >= EXPORTS_PER_MINUTE) throw new HttpError('Too many files in a minute. Please wait a moment and try again.', 'RATE_LIMITED', 429);
    made.set(me, [...recent, at.getTime()]);
    const timeZone = deps.timeZone ?? 'UTC';
    const [data, generatedBy, company, lang] = await Promise.all([
      service.exportRows(scope),
      deps.userName?.(me).catch(() => null) ?? null,
      format === 'pdf' && deps.pdfBrand ? deps.pdfBrand(req).catch(() => null) : null,
      requestLang(req),
    ]);
    const meta = { generatedAt: at, timeZone, generatedBy, company, ...(lang === 'ar' ? { lang } : {}) };
    const file = format === 'pdf' ? await renderPdf({ data, scope, meta }, closedSignal(reply)) : Buffer.from(buildErrorLogMarkdown(data, scope, meta), 'utf8');
    await deps.audit?.record({ userId: me, ip: req.ip ?? null, module: 'error-log', action: 'error-log.exported', entityId: null, oldValue: null, newValue: { format, count: data.items.length, kind: scope.kind, range: scope.range, status: scope.status, ...(scope.q ? { q: scope.q } : {}) } });
    return reply
      .header('Content-Type', format === 'pdf' ? 'application/pdf' : 'text/markdown; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="Error log ${todayKey(timeZone, at)}.${format}"`)
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(file);
  });

  app.get('/error-log/:id', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const found = await service.detail(id);
    if (!found) throw new NotFoundError('That error is no longer in the log.');
    return { data: found };
  });

  const record = (req: FastifyRequest, action: string, id: string, title: string) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'error-log', action, entityId: id, oldValue: null, newValue: { title } });

  app.post('/error-log/:id/fixed', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const group = await service.markFixed(id, req.user!.id);
    if (!group) throw new NotFoundError('That error is no longer in the log.');
    await record(req, 'error-log.fixed', id, group.title);
    return { data: group };
  });

  app.delete('/error-log/:id/fixed', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const group = await service.reopen(id);
    if (!group) throw new NotFoundError('That error is no longer in the log.');
    await record(req, 'error-log.not-fixed', id, group.title);
    return { data: group };
  });

  /** One Audit Log entry per delete: who, how many, and the ids and titles (cut short). */
  const recordDeleted = (req: FastifyRequest, items: { id: string; title: string }[]) =>
    deps.audit?.record({
      userId: req.user?.id ?? null,
      ip: req.ip ?? null,
      module: 'error-log',
      action: 'error-log.deleted',
      entityId: items.length === 1 ? items[0]!.id : null,
      oldValue: null,
      newValue: { count: items.length, ids: items.slice(0, 20).map((i) => i.id), titles: items.slice(0, 20).map((i) => i.title.slice(0, 120)) },
    });

  async function deleteErrors(req: FastifyRequest, ids: string[]) {
    const { deleted, items } = await service.deleteErrors(ids);
    if (deleted) await recordDeleted(req, items);
    return { data: { deleted } };
  }

  app.delete('/error-log/:id', admin, async (req) => deleteErrors(req, [idParam.parse(req.params).id]));

  app.post('/error-log/delete', admin, async (req) => deleteErrors(req, deleteBody.parse(req.body).ids));

  // The page asks once when it opens: the rows first seen (or back) since then are marked new.
  app.post('/error-log/visit', admin, async (req) => {
    const previous = await service.visit(req.user!.id);
    return { data: { previousVisitAt: previous ? previous.toISOString() : null } };
  });
}
