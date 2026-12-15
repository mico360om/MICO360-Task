import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import type { RuleService } from './rule-service';

/** What the rule form offers: the companies, their open projects, the active staff and the tags in use. */
export interface RuleOptions {
  companies: { id: string; name: string }[];
  projects: { id: string; name: string; code: string; companyIds: string[] }[];
  people: { id: string; name: string; companyIds: string[] }[];
  tags: string[];
}

export interface RuleRouteDeps {
  guard: AuthGuard;
  rules: RuleService;
  /** The form's choices, limited to these companies (null = every company). */
  options: (companyIds: string[] | null) => Promise<RuleOptions>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });

/**
 * System Settings → Automatic rules (15 Dec 2026). Every route is `admin` in companies/route-classes.ts and reviewed
 * into COMPANY_MANAGER_OPEN (auth/company-manager.ts): administrators see every company's rules; a company Manager
 * (owner, 15 Dec 2026) only their own companies' — the service checks each rule's company (403 otherwise).
 */
export async function registerRuleRoutes(api: FastifyInstance, deps: RuleRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN', 'MANAGER') };
  const viewer = (req: { user?: { id: string; roles: string[] } }) => ({ id: req.user!.id, roles: req.user!.roles });

  api.get('/automation-rules', admin, async (req) => {
    const { companyId } = z.object({ companyId: z.string().min(1).max(191).optional() }).parse(req.query);
    return { data: await deps.rules.list(companyId ?? null, viewer(req)) };
  });

  api.get('/automation-rules/options', admin, async (req) => ({ data: await deps.options(await deps.rules.scope(viewer(req))) }));

  api.post('/automation-rules', admin, async (req, reply) => {
    const rule = await deps.rules.create(req.body, viewer(req));
    return reply.status(201).send({ data: rule });
  });

  api.patch('/automation-rules/:id', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    return { data: await deps.rules.update(id, req.body, viewer(req)) };
  });

  api.delete('/automation-rules/:id', admin, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await deps.rules.remove(id, viewer(req));
    return reply.status(204).send();
  });

  api.get('/automation-rules/:id/runs', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    return { data: await deps.rules.runs(id, viewer(req)) };
  });

  // "Test on a task": the rule as the form has it, on one task — nothing is changed.
  api.post('/automation-rules/test', admin, async (req) => {
    const body = z.object({ rule: z.unknown(), task: z.string().trim().min(1, 'Type a task number.').max(40) }).strict().parse(req.body);
    return { data: await deps.rules.test(body.rule, body.task, viewer(req)) };
  });
}
