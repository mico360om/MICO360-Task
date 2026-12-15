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
  options: () => Promise<RuleOptions>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });

/**
 * System Settings → Automatic rules (administrators only, 15 Dec 2026). Every route is `admin` in
 * companies/route-classes.ts: administrators see every company's rules.
 */
export async function registerRuleRoutes(api: FastifyInstance, deps: RuleRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };

  api.get('/automation-rules', admin, async (req) => {
    const { companyId } = z.object({ companyId: z.string().min(1).max(191).optional() }).parse(req.query);
    return { data: await deps.rules.list(companyId ?? null) };
  });

  api.get('/automation-rules/options', admin, async () => ({ data: await deps.options() }));

  api.post('/automation-rules', admin, async (req, reply) => {
    const rule = await deps.rules.create(req.body, req.user!.id);
    return reply.status(201).send({ data: rule });
  });

  api.patch('/automation-rules/:id', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    return { data: await deps.rules.update(id, req.body, req.user!.id) };
  });

  api.delete('/automation-rules/:id', admin, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await deps.rules.remove(id, req.user!.id);
    return reply.status(204).send();
  });

  api.get('/automation-rules/:id/runs', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    return { data: await deps.rules.runs(id) };
  });

  // "Test on a task": the rule as the form has it, on one task — nothing is changed.
  api.post('/automation-rules/test', admin, async (req) => {
    const body = z.object({ rule: z.unknown(), task: z.string().trim().min(1, 'Type a task number.').max(40) }).strict().parse(req.body);
    return { data: await deps.rules.test(body.rule, body.task) };
  });
}
