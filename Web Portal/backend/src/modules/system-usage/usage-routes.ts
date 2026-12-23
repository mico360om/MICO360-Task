import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import { OWNED_MODULES } from './usage-rules';
import { MAX_PLAN_GB, type UsageService } from './usage-service';

export interface UsageRouteDeps {
  service: UsageService;
  guard: AuthGuard;
  audit?: AuditService;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Not a date.');
const id = z.string().min(1).max(191);
const querySchema = z
  .object({ companyId: id.optional(), userId: id.optional(), module: z.enum(OWNED_MODULES).optional(), from: day.optional(), to: day.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'The first day must not be after the last day.');
const planSchema = z.object({ planGb: z.number().positive().max(MAX_PLAN_GB).nullable() });

/** System Usage & Storage (administrators only): the page's numbers and the hosting plan's size. */
export async function registerUsageRoutes(app: FastifyInstance, deps: UsageRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };

  app.get('/system-usage', admin, async (req) => ({ data: await deps.service.overview(querySchema.parse(req.query)) }));

  app.put('/system-usage/plan', admin, async (req) => {
    const { planGb } = planSchema.parse(req.body);
    const before = (await deps.service.overview({})).plan.planGb;
    await deps.service.setPlanGb(planGb);
    await deps.audit?.record({ module: 'system-usage', entityId: null, userId: req.user!.id, ip: req.ip ?? null, action: 'system-usage.plan', oldValue: { planGb: before }, newValue: { planGb } });
    return { data: { planGb } };
  });
}
