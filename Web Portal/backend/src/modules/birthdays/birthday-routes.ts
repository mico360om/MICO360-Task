import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import type { Lang } from '../../lib/i18n-core';
import type { BirthdayService, BirthdayViewer } from './birthday-service';
import type { BirthdayAdminService } from './birthday-admin-service';

/**
 * Birthdays (owner, 20 Dec 2026). Route classes (route-classes.ts):
 *
 *   own     GET  /users/me/birthday              the person's own (with the year) and the share switch
 *   own     PUT  /users/me/birthday              set or clear it, or the switch
 *   admin   GET  /users/:id/birthday             Edit user (administrators)
 *   admin   PUT  /users/:id/birthday             Edit user (administrators; the switch stays the person's)
 *   people  GET  /birthdays/today                today's birthdays the person is told about (close circle first)
 *   list    GET  /birthdays/manage               the Birthdays page (administrators; company Managers: their companies)
 *   list    GET  /birthdays/manage/missing.xlsx  the people with no birthday, in the Excel import's columns
 *   own     GET  /birthdays/my-card              the birthday card on the person's own Dashboard, on their day
 *   list    GET  /birthdays/history              a year's greetings (administrators; Managers: their companies, shared)
 *   list    GET  /birthdays/history/:id/:year    who was told about one person, by which channel, and how it went
 *   admin   GET  /birthdays/settings             who is told, channels, card, wordings, departments
 *   admin   PUT  /birthdays/companies/:id        one company's choices
 *   admin   PUT  /birthdays/departments/:id      a department's own choice (null: its company's)
 *   admin   POST /birthdays/companies/:id/wordings, PUT and DELETE /birthdays/wordings/:id, POST …/preview
 *   admin   POST /birthdays/ask                  "Ask for it" (bell only, once in 7 days a person)
 *   admin   PUT  /birthdays/people/:id/declined  "Prefers not to say"
 *   admin   GET  /birthdays/activity             the changes to all of these
 *
 * Clients (and guests, who never sign in) get 404 everywhere.
 */
export interface BirthdayRouteDeps {
  service: BirthdayService;
  admin: BirthdayAdminService;
  guard: AuthGuard;
  pickOf?: (req: FastifyRequest) => Promise<string | null>;
  langOf?: (req: FastifyRequest) => Promise<Lang>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });
const num = z.number().int().nullable().optional();
const body = z.object({ month: num, day: num, year: num, shared: z.boolean().optional(), onlyIfEmpty: z.boolean().optional() }).strict();
const flag = z.boolean().optional();
const companyBody = z.object({ circlePush: flag, phone: flag, email: flag, card: flag }).strict();
const departmentBody = z.object({ circle: z.boolean().nullable() }).strict();
// Longer than allowed is the wording check's own plain message; this only stops nonsense.
const words = z.string().max(5000).optional();
const wordingBody = z.object({ titleEn: words, bodyEn: words, titleAr: words, bodyAr: words }).strict();
const previewBody = z.object({ wording: wordingBody.optional(), builtIn: z.number().int().min(0).max(50).optional() }).strict();
const askBody = z.object({ userIds: z.array(z.string().min(1).max(191)).min(1).max(500) }).strict();
const declinedBody = z.object({ declined: z.boolean() }).strict();
const year = z.coerce.number().int().min(2000).max(2200);
const historyQuery = z.object({ year: year.optional() });
const historyParams = z.object({ id: z.string().min(1).max(191), year });
const activityQuery = z.object({ page: z.coerce.number().int().min(1).max(10_000).optional() });
const manageQuery = z.object({ days: z.coerce.number().int().min(1).max(366).optional() });

export const MISSING_COLUMNS = ['First name', 'Last name', 'Email', 'Birthday'] as const;

export async function registerBirthdayRoutes(app: FastifyInstance, deps: BirthdayRouteDeps): Promise<void> {
  const { service, admin, guard } = deps;
  const viewer = (req: FastifyRequest): BirthdayViewer => {
    const roles = req.user!.roles ?? [];
    if (isClientRoles(roles)) throw new NotFoundError('Not found.');
    return { id: req.user!.id, roles, ...(req.user!.managerView ? { managerView: true } : {}), ip: req.ip ?? null };
  };
  const pick = async (req: FastifyRequest) => (deps.pickOf ? await deps.pickOf(req) : null);
  const auth = { preHandler: guard.authenticate };
  const adminOnly = { preHandler: guard.requireRoles('ADMIN') };

  app.get('/users/me/birthday', auth, async (req) => ({ data: await service.mine(viewer(req)) }));
  app.put('/users/me/birthday', auth, async (req) => ({ data: await service.setMine(viewer(req), body.parse(req.body ?? {})) }));

  app.get('/users/:id/birthday', adminOnly, async (req) => ({ data: await service.forUser(idParam.parse(req.params).id) }));
  app.put('/users/:id/birthday', adminOnly, async (req) => ({ data: await service.setForUser(viewer(req), idParam.parse(req.params).id, body.parse(req.body ?? {})) }));

  app.get('/birthdays/today', auth, async (req) => ({ data: await service.today(viewer(req)) }));

  app.get('/birthdays/my-card', auth, async (req) => ({ data: await admin.myCard(viewer(req)) }));

  // The administrators' settings (the service refuses Manager View too).
  app.get('/birthdays/settings', adminOnly, async (req) => ({ data: await admin.settings(viewer(req)) }));
  app.put('/birthdays/companies/:id', adminOnly, async (req) => ({ data: await admin.setCompany(viewer(req), idParam.parse(req.params).id, companyBody.parse(req.body ?? {})) }));
  app.put('/birthdays/departments/:id', adminOnly, async (req) => ({ data: await admin.setDepartment(viewer(req), idParam.parse(req.params).id, departmentBody.parse(req.body ?? {}).circle) }));
  app.post('/birthdays/companies/:id/wordings', adminOnly, async (req, reply) => {
    const row = await admin.addWording(viewer(req), idParam.parse(req.params).id, wordingBody.parse(req.body ?? {}));
    return reply.status(201).send({ data: row });
  });
  app.post('/birthdays/companies/:id/preview', adminOnly, async (req) => {
    const b = previewBody.parse(req.body ?? {});
    return { data: await admin.preview(viewer(req), idParam.parse(req.params).id, { ...(b.wording ? { wording: b.wording } : {}), ...(b.builtIn !== undefined ? { builtIn: b.builtIn } : {}) }) };
  });
  app.put('/birthdays/wordings/:id', adminOnly, async (req) => ({ data: await admin.editWording(viewer(req), idParam.parse(req.params).id, wordingBody.parse(req.body ?? {})) }));
  app.delete('/birthdays/wordings/:id', adminOnly, async (req) => ({ data: await admin.removeWording(viewer(req), idParam.parse(req.params).id) }));
  app.post('/birthdays/ask', adminOnly, async (req) => ({ data: await admin.ask(viewer(req), askBody.parse(req.body ?? {}).userIds) }));
  app.put('/birthdays/people/:id/declined', adminOnly, async (req) => ({ data: await admin.setDeclined(viewer(req), idParam.parse(req.params).id, declinedBody.parse(req.body ?? {}).declined) }));
  app.get('/birthdays/activity', adminOnly, async (req) => ({ data: await admin.activity(viewer(req), activityQuery.parse(req.query ?? {}).page ?? 1) }));

  app.get('/birthdays/history', auth, async (req) => ({ data: await admin.history(viewer(req), await pick(req), historyQuery.parse(req.query ?? {}).year) }));
  app.get('/birthdays/history/:id/:year', auth, async (req) => {
    const p = historyParams.parse(req.params);
    return { data: await admin.recipients(viewer(req), await pick(req), p.id, p.year) };
  });
  app.get('/birthdays/manage', auth, async (req) => {
    const q = manageQuery.parse(req.query ?? {});
    return { data: await service.manage(viewer(req), await pick(req), q.days ?? 30) };
  });

  app.get('/birthdays/manage/missing.xlsx', auth, async (req, reply) => {
    const page = await service.manage(viewer(req), await pick(req), 30);
    const lang = deps.langOf ? await deps.langOf(req) : 'en';
    const file = buildXlsx(
      [
        {
          name: 'Users',
          columns: MISSING_COLUMNS.map((header) => ({ header })),
          rows: page.missing.map((p) => [p.firstName, p.lastName, p.email, '']),
        },
      ],
      { title: 'People with no birthday', lang },
    );
    return reply
      .header('Content-Type', XLSX_CONTENT_TYPE)
      .header('Content-Disposition', `attachment; filename="People with no birthday ${page.today}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(file);
  });
}
