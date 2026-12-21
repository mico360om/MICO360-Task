import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import type { SetupService, SetupViewer } from './setup-service';

/**
 * Monthly reports (design §7): the administrators' setup. Every route is in the `admin` class (route-classes.ts):
 * company Managers and administrators in Manager View are refused by the auth guard, and the service asks again.
 *
 *   GET    /monthly-reports/templates                 the templates (with how many assignments use each)
 *   POST   /monthly-reports/templates                 a new one (version 1; the standard sections when none are sent)
 *   GET    /monthly-reports/templates/:id             one
 *   PUT    /monthly-reports/templates/:id             a change is a new version; applyToOpen: Draft/Pending reports take it
 *   DELETE /monthly-reports/templates/:id             only while never used and with no assignment (409 otherwise)
 *   POST   /monthly-reports/templates/:id/duplicate   a copy ("(copy)" in its language)
 *   POST   /monthly-reports/templates/:id/archive     { archived }
 *   GET    /monthly-reports/templates/:id/versions    its versions, newest first
 *   GET    /monthly-reports/assignments               the assignments
 *   POST   /monthly-reports/assignments               a new one (the assignment rules, in words)
 *   GET    /monthly-reports/assignments/defaults      the default submitters of a project or department
 *   PUT    /monthly-reports/assignments/:id           change one
 *   GET    /monthly-reports/options                   the pickers: live projects, active departments, staff, templates, companies
 *   GET    /monthly-reports/settings/:scopeKey        a consolidated report's settings and distribution list
 *   PUT    /monthly-reports/settings/:scopeKey        save them (the list is replaced)
 *
 * Clients (and guests, who never sign in) are refused everywhere.
 */
export interface MonthlyReportSetupRouteDeps {
  service: SetupService;
  guard: AuthGuard;
}

const id = z.string().min(1).max(191);
const idParam = z.object({ id });
const scopeParam = z.object({ scopeKey: z.string().min(1).max(200) });
const lang = z.enum(['en', 'ar']);
const sections = z.array(z.unknown()).max(100);
const templateBody = z.object({ name: z.string().max(800), lang: lang.optional(), sections: sections.optional() }).strict();
const templateUpdate = z.object({ name: z.string().max(800).optional(), lang: lang.optional(), sections: sections.optional(), applyToOpen: z.boolean().optional() }).strict();
const archiveBody = z.object({ archived: z.boolean() }).strict();
const kind = z.enum(['PROJECT', 'DEPARTMENT']);
const ids = z.array(id).max(500);
const assignmentBody = z
  .object({
    templateId: id,
    targets: z.array(z.object({ kind, id }).strict()).max(500),
    submitterIds: ids,
    reviewerIds: ids.default([]),
    reviewManagers: z.boolean().default(false),
    openDay: z.number().int().default(20),
    dueDay: z.number().int().default(5),
    startMonth: z.string().max(7),
    active: z.boolean().default(true),
  })
  .strict();
const defaultsQuery = z.object({ kind, id });
const settingsBody = z
  .object({
    consolidationDay: z.number().int(),
    autoBuild: z.boolean(),
    autoSend: z.boolean(),
    autoAi: z.boolean().optional(),
    distribution: z.object({ admins: z.boolean(), managers: z.boolean(), userIds: ids }).strict(),
  })
  .strict();

export async function registerMonthlyReportSetupRoutes(app: FastifyInstance, deps: MonthlyReportSetupRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const viewer = (req: FastifyRequest): SetupViewer => {
    const roles = req.user!.roles ?? [];
    if (isClientRoles(roles)) throw new NotFoundError('Not found.');
    return { id: req.user!.id, roles, ...(req.user!.managerView ? { managerView: true } : {}), ip: req.ip ?? null };
  };
  const admin = { preHandler: guard.requireRoles('ADMIN') };

  app.get('/monthly-reports/templates', admin, async (req) => ({ data: await service.listTemplates(viewer(req)) }));
  app.post('/monthly-reports/templates', admin, async (req, reply) => reply.status(201).send({ data: await service.createTemplate(viewer(req), templateBody.parse(req.body ?? {})) }));
  app.get('/monthly-reports/templates/:id', admin, async (req) => ({ data: await service.getTemplate(viewer(req), idParam.parse(req.params).id) }));
  app.put('/monthly-reports/templates/:id', admin, async (req) => ({ data: await service.updateTemplate(viewer(req), idParam.parse(req.params).id, templateUpdate.parse(req.body ?? {})) }));
  app.delete('/monthly-reports/templates/:id', admin, async (req, reply) => {
    await service.removeTemplate(viewer(req), idParam.parse(req.params).id);
    return reply.status(204).send();
  });
  app.post('/monthly-reports/templates/:id/duplicate', admin, async (req, reply) => reply.status(201).send({ data: await service.duplicateTemplate(viewer(req), idParam.parse(req.params).id) }));
  app.post('/monthly-reports/templates/:id/archive', admin, async (req) => ({ data: await service.archiveTemplate(viewer(req), idParam.parse(req.params).id, archiveBody.parse(req.body ?? {}).archived) }));
  app.get('/monthly-reports/templates/:id/versions', admin, async (req) => ({ data: await service.templateVersions(viewer(req), idParam.parse(req.params).id) }));

  app.get('/monthly-reports/assignments', admin, async (req) => ({ data: await service.listAssignments(viewer(req)) }));
  app.post('/monthly-reports/assignments', admin, async (req, reply) => reply.status(201).send({ data: await service.createAssignment(viewer(req), assignmentBody.parse(req.body ?? {})) }));
  app.get('/monthly-reports/assignments/defaults', admin, async (req) => {
    const q = defaultsQuery.parse(req.query ?? {});
    return { data: await service.assignmentDefaults(viewer(req), q.kind, q.id) };
  });
  app.put('/monthly-reports/assignments/:id', admin, async (req) => ({ data: await service.updateAssignment(viewer(req), idParam.parse(req.params).id, assignmentBody.parse(req.body ?? {})) }));

  app.get('/monthly-reports/options', admin, async (req) => ({ data: await service.options(viewer(req)) }));
  app.get('/monthly-reports/settings/:scopeKey', admin, async (req) => ({ data: await service.getSettings(viewer(req), scopeParam.parse(req.params).scopeKey) }));
  app.put('/monthly-reports/settings/:scopeKey', admin, async (req) => ({ data: await service.saveSettings(viewer(req), scopeParam.parse(req.params).scopeKey, settingsBody.parse(req.body ?? {})) }));
}
