import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import type { ProfileSetupService } from './profile-setup-service';

/**
 * Complete your profile (owner, 21 Dec 2026). The state itself is part of GET /users/me (`profile`). Every route is 404
 * for clients; the three that write are refused in a Sign in as session (auth/impersonation.ts).
 *
 *   own     POST /users/me/profile-setup/shown              the window opens by itself: once, in one tab
 *   own     PUT  /users/me/profile-setup/birthday-declined  “Prefers not to say” about their own birthday
 *   own     PUT  /users/me/profile-setup/designation        their own designation, only while it is empty
 *   people  GET  /users/designations                        designations already used in the person's own companies (the
 *                                                           words only); administrators: in the companies they name, or all
 */
export async function registerProfileSetupRoutes(app: FastifyInstance, deps: { service: ProfileSetupService; guard: AuthGuard }): Promise<void> {
  const own = { preHandler: deps.guard.authenticate };
  const me = (req: FastifyRequest): string => {
    if (isClientRoles(req.user!.roles)) throw new NotFoundError('Not found.');
    return req.user!.id;
  };
  const declinedBody = z.object({ declined: z.boolean() }).strict();
  // Longer than allowed is the designation check's own plain message; this only stops nonsense.
  const designationBody = z.object({ designation: z.string().max(2000) }).strict();
  const designationsQuery = z.object({ companies: z.string().max(5000).optional() });

  app.post('/users/me/profile-setup/shown', own, async (req) => ({ data: await deps.service.shown(me(req)) }));
  app.put('/users/me/profile-setup/birthday-declined', own, async (req) => ({
    data: await deps.service.setBirthdayDeclined(me(req), declinedBody.parse(req.body ?? {}).declined, req.ip ?? null),
  }));
  app.put('/users/me/profile-setup/designation', own, async (req) => ({
    data: await deps.service.setDesignation(me(req), designationBody.parse(req.body ?? {}).designation, req.ip ?? null),
  }));
  app.get('/users/designations', own, async (req) => {
    const id = me(req);
    if (!req.user!.roles?.includes('ADMIN')) return { data: await deps.service.designations({ memberId: id }) };
    const companyIds = (designationsQuery.parse(req.query ?? {}).companies ?? '').split(',').filter(Boolean).slice(0, 50);
    return { data: await deps.service.designations(companyIds.length ? { companyIds } : {}) };
  });
}
