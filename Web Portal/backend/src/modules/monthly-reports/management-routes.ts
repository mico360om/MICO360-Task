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
 * else); building, the summary, the notes and sending are for administrators and, for their own companies only, company
 * Managers (the `admin` class, opened in COMPANY_MANAGER_OPEN; the service asks again). Approving is for administrators.
 * Clients are refused.
 *
 *   GET  /management-reports                          list    the newest version of each scope and month (?month=)
 *   GET  /management-reports/overview                 admin   a scope's month at a glance (?scopeKey=&month=)
 *   GET  /management-reports/:id                      object  one version: content, summary, "Prepared with AI"
 *   GET  /management-reports/:id/versions             object  every version of its scope and month, newest first
 *   POST /management-reports/build                    admin   { scopeKey, month } a new version (409 with no report)
 *   PUT  /management-reports/:id/summary              admin   { summary, rev } an administrator's edit (a draft only)
 *   PUT  /management-reports/:id/notes                admin   { note, decisions, rev } the management note and the decisions asked
 *   POST /management-reports/:id/approve              admin   { rev } approves the copy that was read, and locks it
 *   POST /management-reports/:id/summary/regenerate   admin   { lang } written again in English or Arabic
 *   GET  /management-reports/:id/pdf                  object  the PDF (cached in the private folder; never under /uploads)
 *   GET  /management-reports/:id/distribution         admin   the distribution preview: who gets it, how, who is skipped
 *   POST /management-reports/:id/send                 admin   { previewKey } "Send to management" (approved versions only)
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
const rev = z.number().int().min(0);
const overviewQuery = z.object({ scopeKey: z.string().min(1).max(200), month: z.string().max(7) });
const summaryBody = z.object({ summary: z.record(z.string(), z.unknown()), rev: rev.optional() }).strict();
const notesBody = z.object({ note: z.string().max(20_000).nullable().optional(), decisions: z.string().max(20_000).nullable().optional(), rev }).strict();
const approveBody = z.object({ rev }).strict();
const sendBody = z.object({ previewKey: z.string().max(64).optional() });
const regenerateBody = z.object({ lang: z.enum(['en', 'ar']) }).strict();

export async function registerManagementReportRoutes(app: FastifyInstance, deps: ManagementRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const auth = { preHandler: guard.authenticate };
  const admin = { preHandler: guard.requireRoles('ADMIN') };
  // Administrators, and company Managers for their own companies' report (owner, 26 Dec 2026): the service decides which.
  const lead = { preHandler: guard.requireRoles('ADMIN', 'MANAGER') };
  const viewer = async (req: FastifyRequest): Promise<ReportViewer> => {
    const roles = req.user!.roles ?? [];
    if (isClientRoles(roles)) throw new NotFoundError('Not found.');
    const pick = deps.pickOf ? await deps.pickOf(req) : null;
    return { id: req.user!.id, roles, ...(req.user!.managerView ? { managerView: true } : {}), ...(pick ? { pick } : {}), ip: req.ip ?? null };
  };
  const rid = (req: FastifyRequest) => idParam.parse(req.params).id;

  app.get('/management-reports', auth, async (req) => ({ data: await service.list(await viewer(req), listQuery.parse(req.query ?? {})) }));
  app.get('/management-reports/overview', lead, async (req) => {
    const q = overviewQuery.parse(req.query ?? {});
    return { data: await service.overview(await viewer(req), q.scopeKey, q.month) };
  });
  app.get('/management-reports/:id', auth, async (req) => ({ data: await service.get(await viewer(req), rid(req)) }));
  app.get('/management-reports/:id/versions', auth, async (req) => ({ data: await service.versions(await viewer(req), rid(req)) }));
  app.post('/management-reports/build', lead, async (req, reply) => {
    const body = buildBody.parse(req.body ?? {});
    return reply.status(201).send({ data: await service.build(await viewer(req), body.scopeKey, body.month) });
  });
  app.put('/management-reports/:id/summary', lead, async (req) => {
    const body = summaryBody.parse(req.body ?? {});
    return { data: await service.editSummary(await viewer(req), rid(req), body.summary, body.rev) };
  });
  app.put('/management-reports/:id/notes', lead, async (req) => ({ data: await service.editNotes(await viewer(req), rid(req), notesBody.parse(req.body ?? {})) }));
  app.post('/management-reports/:id/approve', admin, async (req) => ({ data: await service.approve(await viewer(req), rid(req), approveBody.parse(req.body ?? {}).rev) }));
  app.post('/management-reports/:id/ask-approval', lead, async (req) => ({ data: await service.askApproval(await viewer(req), rid(req)) }));
  app.get('/management-reports/:id/distribution', lead, async (req) => ({ data: await service.preview(await viewer(req), rid(req)) }));
  app.post('/management-reports/:id/summary/regenerate', lead, async (req) => ({ data: await service.regenerate(await viewer(req), rid(req), regenerateBody.parse(req.body ?? {}).lang) }));
  app.get('/management-reports/:id/pdf', auth, async (req, reply) => {
    const { pdf, fileName } = await service.pdf(await viewer(req), rid(req));
    return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `attachment; filename="${fileName}"`).header('Cache-Control', 'no-store').send(pdf);
  });
  app.post('/management-reports/:id/send', lead, async (req) => ({ data: await service.send(await viewer(req), rid(req), sendBody.parse(req.body ?? {}).previewKey) }));
}
