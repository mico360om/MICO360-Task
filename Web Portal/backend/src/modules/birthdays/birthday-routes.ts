import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import type { Lang } from '../../lib/i18n-core';
import type { BirthdayService, BirthdayViewer } from './birthday-service';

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
 *
 * Clients (and guests, who never sign in) get 404 everywhere.
 */
export interface BirthdayRouteDeps {
  service: BirthdayService;
  guard: AuthGuard;
  pickOf?: (req: FastifyRequest) => Promise<string | null>;
  langOf?: (req: FastifyRequest) => Promise<Lang>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });
const num = z.number().int().nullable().optional();
const body = z.object({ month: num, day: num, year: num, shared: z.boolean().optional() }).strict();
const switchBody = z.object({ circlePush: z.boolean() }).strict();
const manageQuery = z.object({ days: z.coerce.number().int().min(1).max(366).optional() });

export const MISSING_COLUMNS = ['First name', 'Last name', 'Email', 'Birthday'] as const;

export async function registerBirthdayRoutes(app: FastifyInstance, deps: BirthdayRouteDeps): Promise<void> {
  const { service, guard } = deps;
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

  // "Phone alert to the close circle" for one company (owner, 20 Dec 2026): administrators and its Managers.
  app.put('/birthdays/companies/:id', auth, async (req) => ({ data: await service.setCirclePush(viewer(req), idParam.parse(req.params).id, switchBody.parse(req.body ?? {}).circlePush) }));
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
