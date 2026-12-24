import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import { READY_KEYS } from './ready-templates';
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
 *   GET    /monthly-reports/templates/ready           the ready-made templates (?lang=en|ar)
 *   POST   /monthly-reports/templates/ready/import    { keys, lang, missingOnly } published copies of them
 *   PUT    /monthly-reports/templates/:id/draft       Save draft { rev, name, lang, sections } (409: changed meanwhile)
 *   POST   /monthly-reports/templates/:id/draft/discard   { rev }
 *   POST   /monthly-reports/templates/:id/publish     { rev, …, applyToOpen } the next version
 *   POST   /monthly-reports/templates/:id/versions/:version/restore   { rev } an old version into the draft
 *   GET    /monthly-reports/assignments               the assignments
 *   POST   /monthly-reports/assignments               a new one (the assignment rules, in words)
 *   GET    /monthly-reports/assignments/defaults      the default submitters of a project or department
 *   PUT    /monthly-reports/assignments/:id           change one
 *   GET    /monthly-reports/options                   the pickers: live projects, active departments, staff, templates, companies
 *   GET    /monthly-reports/settings/:scopeKey        a consolidated report's settings and distribution list
 *   PUT    /monthly-reports/settings/:scopeKey        save them (the lists are replaced)
 *   POST   /monthly-reports/settings/:scopeKey/preview  who the report would go to with these settings (nothing is saved)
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
const rev = z.number().int().min(0);
const draftBody = z.object({ rev, name: z.string().max(800).optional(), lang: lang.optional(), sections: sections.optional() }).strict();
const publishBody = draftBody.extend({ applyToOpen: z.boolean().optional() }).strict();
const revBody = z.object({ rev }).strict();
const versionParam = z.object({ id, version: z.coerce.number().int().min(1) });
const readyQuery = z.object({ lang: lang.default('en') });
const importBody = z.object({ keys: z.array(z.enum(READY_KEYS)).min(1).max(READY_KEYS.length), lang, missingOnly: z.boolean().optional(), name: z.string().max(800).optional() }).strict();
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
    attachPdf: z.boolean().optional(),
    distribution: z.object({ admins: z.boolean(), managers: z.boolean(), userIds: ids }).strict(),
    cc: z.object({ userIds: ids, emails: z.array(z.object({ email: z.string().max(400), name: z.string().max(400) }).strict()).max(200) }).strict().optional(),
    previewKey: z.string().max(64).optional(),
  })
  .strict();

/** The preview asks only what decides who gets it; the switches may be left out. */
const previewBody = settingsBody.partial({ autoBuild: true, autoSend: true });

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

  app.get('/monthly-reports/templates/ready', admin, async (req) => ({ data: await service.readyTemplates(viewer(req), readyQuery.parse(req.query ?? {}).lang) }));
  app.post('/monthly-reports/templates/ready/import', admin, async (req, reply) => reply.status(201).send({ data: await service.importReady(viewer(req), importBody.parse(req.body ?? {})) }));
  app.put('/monthly-reports/templates/:id/draft', admin, async (req) => ({ data: await service.saveDraft(viewer(req), idParam.parse(req.params).id, draftBody.parse(req.body ?? {})) }));
  app.post('/monthly-reports/templates/:id/draft/discard', admin, async (req) => ({ data: await service.discardDraft(viewer(req), idParam.parse(req.params).id, revBody.parse(req.body ?? {}).rev) }));
  app.post('/monthly-reports/templates/:id/publish', admin, async (req) => ({ data: await service.publishTemplate(viewer(req), idParam.parse(req.params).id, publishBody.parse(req.body ?? {})) }));
  app.post('/monthly-reports/templates/:id/versions/:version/restore', admin, async (req) => {
    const p = versionParam.parse(req.params);
    return { data: await service.restoreVersion(viewer(req), p.id, p.version, revBody.parse(req.body ?? {}).rev) };
  });

  app.get('/monthly-reports/assignments', admin, async (req) => ({ data: await service.listAssignments(viewer(req)) }));
  app.post('/monthly-reports/assignments', admin, async (req, reply) => reply.status(201).send({ data: await service.createAssignment(viewer(req), assignmentBody.parse(req.body ?? {})) }));
  app.get('/monthly-reports/assignments/defaults', admin, async (req) => {
    const q = defaultsQuery.parse(req.query ?? {});
    return { data: await service.assignmentDefaults(viewer(req), q.kind, q.id) };
  });
  app.put('/monthly-reports/assignments/:id', admin, async (req) => ({ data: await service.updateAssignment(viewer(req), idParam.parse(req.params).id, assignmentBody.parse(req.body ?? {})) }));

  app.get('/monthly-reports/options', admin, async (req) => ({ data: await service.options(viewer(req)) }));
  app.get('/monthly-reports/settings/:scopeKey', admin, async (req) => ({ data: await service.getSettings(viewer(req), scopeParam.parse(req.params).scopeKey) }));
  app.post('/monthly-reports/settings/:scopeKey/preview', admin, async (req) => ({ data: await service.previewSettings(viewer(req), scopeParam.parse(req.params).scopeKey, { autoBuild: true, autoSend: true, ...previewBody.parse(req.body ?? {}) }) }));
  app.put('/monthly-reports/settings/:scopeKey', admin, async (req) => ({ data: await service.saveSettings(viewer(req), scopeParam.parse(req.params).scopeKey, settingsBody.parse(req.body ?? {})) }));
}
