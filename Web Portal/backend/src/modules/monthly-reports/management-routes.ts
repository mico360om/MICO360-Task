import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import type { PickOf } from '../companies/company-pick';
import type { ManagementService } from './management-service';
import type { ReportViewer } from './report-service';

/**
 * Monthly reports (design §4, §7): the consolidated monthly management reports over HTTP. Who sees one is the
 * service's question (administrators all; otherwise only the people its distribution list names — 404 for anyone
 * else); building and the summary are for administrators (the `admin` class, the service asks again). Clients are
 * refused.
 *
 *   GET  /management-reports                          list    the newest version of each scope and month (?month=)
 *   GET  /management-reports/:id                      object  one version: content, summary, "Prepared with AI"
 *   GET  /management-reports/:id/versions             object  every version of its scope and month, newest first
 *   POST /management-reports/build                    admin   { scopeKey, month } a new version (409 with no report)
 *   PUT  /management-reports/:id/summary              admin   { summary } an administrator's edit
 *   POST /management-reports/:id/summary/regenerate   admin   { lang } written again in English or Arabic
 *   GET  /management-reports/:id/pdf                  object  the PDF (cached in the private folder; never under /uploads)
 *   POST /management-reports/:id/send                 admin   "Send to management": an email with a sign-in link + a notice each
 */
export interface ManagementRouteDeps {
  service: ManagementService;
  guard: AuthGuard;
  /** The request's company pick: a foreign x-company-id is refused (403) before anything is read. */
  pickOf?: PickOf;
}

const idParam = z.object({ id: z.string().min(1).max(191) });
const listQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });
const buildBody = z.object({ scopeKey: z.string().min(1).max(200), month: z.string().max(7) }).strict();
const summaryBody = z.object({ summary: z.record(z.string(), z.unknown()) }).strict();
const regenerateBody = z.object({ lang: z.enum(['en', 'ar']) }).strict();

export async function registerManagementReportRoutes(app: FastifyInstance, deps: ManagementRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const auth = { preHandler: guard.authenticate };
  const admin = { preHandler: guard.requireRoles('ADMIN') };
  const viewer = async (req: FastifyRequest): Promise<ReportViewer> => {
    const roles = req.user!.roles ?? [];
    if (isClientRoles(roles)) throw new NotFoundError('Not found.');
    const pick = deps.pickOf ? await deps.pickOf(req) : null;
    return { id: req.user!.id, roles, ...(req.user!.managerView ? { managerView: true } : {}), ...(pick ? { pick } : {}), ip: req.ip ?? null };
  };
  const rid = (req: FastifyRequest) => idParam.parse(req.params).id;

  app.get('/management-reports', auth, async (req) => ({ data: await service.list(await viewer(req), listQuery.parse(req.query ?? {})) }));
  app.get('/management-reports/:id', auth, async (req) => ({ data: await service.get(await viewer(req), rid(req)) }));
  app.get('/management-reports/:id/versions', auth, async (req) => ({ data: await service.versions(await viewer(req), rid(req)) }));
  app.post('/management-reports/build', admin, async (req, reply) => {
    const body = buildBody.parse(req.body ?? {});
    return reply.status(201).send({ data: await service.build(await viewer(req), body.scopeKey, body.month) });
  });
  app.put('/management-reports/:id/summary', admin, async (req) => ({ data: await service.editSummary(await viewer(req), rid(req), summaryBody.parse(req.body ?? {}).summary) }));
  app.post('/management-reports/:id/summary/regenerate', admin, async (req) => ({ data: await service.regenerate(await viewer(req), rid(req), regenerateBody.parse(req.body ?? {}).lang) }));
  app.get('/management-reports/:id/pdf', auth, async (req, reply) => {
    const { pdf, fileName } = await service.pdf(await viewer(req), rid(req));
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `attachment; filename="${fileName}"`).header('Cache-Control', 'no-store').send(pdf);
  });
  app.post('/management-reports/:id/send', admin, async (req) => ({ data: await service.send(await viewer(req), rid(req)) }));
}
