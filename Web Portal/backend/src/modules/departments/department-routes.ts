import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import type { DepartmentService, DeptViewer } from './department-service';

/**
 * Department Management (owner, 20 Dec 2026). Route classes (route-classes.ts):
 *
 *   list    GET    /departments                  the Departments page (shared + the viewer's companies' ∩ the pick)
 *   list    GET    /departments/options          pickers: active departments usable in the given companies
 *   list    GET    /departments/search           the top bar: departments by name or code
 *   object  GET    /departments/:id              one department's page (its people and projects as far as the viewer sees)
 *   object  POST   /departments                  make one (shared: administrators; company-only: its Managers too)
 *   object  PATCH  /departments/:id              rename, code, description, (de)activate, move (administrators)
 *   object  DELETE /departments/:id              only while nothing uses it
 *   object  PUT    /departments/:id/heads        its Heads (shown only)
 *   object  PUT    /projects/:id/departments     a project's departments (whoever may change the project)
 *   people  GET    /people/:id/card              the read-only person card (name, job title, department)
 *
 * Clients (and guests, who never sign in) get 404 everywhere.
 */
export interface DepartmentRouteDeps {
  service: DepartmentService;
  guard: AuthGuard;
  pickOf?: (req: FastifyRequest) => Promise<string | null>;
  /** The project, if this person may change it (404 hidden / 403 refused, as Edit project), with its companies. */
  projectToChange?: (viewer: DeptViewer, projectId: string) => Promise<{ id: string; companyIds: string[] }>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });
const listQuery = z.object({ inactive: z.enum(['0', '1']).optional() });
const optionsQuery = z.object({ companyIds: z.string().max(2000).optional() });
const searchQuery = z.object({ q: z.string().max(100).default('') });
const optionalText = (max: number) => z.string().max(max * 4).nullable().optional();
const createBody = z.object({ name: z.string().max(400), code: optionalText(12), description: optionalText(500), companyId: z.string().min(1).max(191).nullable().optional() }).strict();
const updateBody = z
  .object({ name: z.string().max(400).optional(), code: optionalText(12), description: optionalText(500), active: z.boolean().optional(), companyId: z.string().min(1).max(191).nullable().optional() })
  .strict();
const headsBody = z.object({ userIds: z.array(z.string().min(1).max(191)).max(50) }).strict();
const projectBody = z.object({ departmentIds: z.array(z.string().min(1).max(191)).max(50) }).strict();

export async function registerDepartmentRoutes(app: FastifyInstance, deps: DepartmentRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const viewer = (req: FastifyRequest): DeptViewer => {
    const roles = req.user!.roles ?? [];
    if (isClientRoles(roles)) throw new NotFoundError('Not found.');
    return { id: req.user!.id, roles, ...(req.user!.managerView ? { managerView: true } : {}), ip: req.ip ?? null };
  };
  const pick = async (req: FastifyRequest) => (deps.pickOf ? await deps.pickOf(req) : null);
  const auth = { preHandler: guard.authenticate };

  app.get('/departments', auth, async (req) => {
    const q = listQuery.parse(req.query ?? {});
    return { data: await service.list(viewer(req), { pick: await pick(req), includeInactive: q.inactive !== '0' }) };
  });

  app.get('/departments/options', auth, async (req) => {
    const q = optionsQuery.parse(req.query ?? {});
    const companyIds = (q.companyIds ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
    // A list route like the others: a company pick the viewer may not use is refused (403), never widened (company matrix).
    await pick(req);
    return { data: await service.options(viewer(req), companyIds) };
  });

  app.get('/departments/search', auth, async (req) => {
    const { q } = searchQuery.parse(req.query ?? {});
    return { data: await service.search(viewer(req), q, await pick(req)) };
  });

  app.get('/departments/:id', auth, async (req) => ({ data: await service.get(viewer(req), idParam.parse(req.params).id, await pick(req)) }));

  app.post('/departments', auth, async (req, reply) => reply.status(201).send({ data: await service.create(viewer(req), createBody.parse(req.body ?? {})) }));

  app.patch('/departments/:id', auth, async (req) => ({ data: await service.update(viewer(req), idParam.parse(req.params).id, updateBody.parse(req.body ?? {})) }));

  app.delete('/departments/:id', auth, async (req, reply) => {
    await service.remove(viewer(req), idParam.parse(req.params).id);
    return reply.status(204).send();
  });

  app.put('/departments/:id/heads', auth, async (req) => ({ data: await service.setHeads(viewer(req), idParam.parse(req.params).id, headsBody.parse(req.body ?? {}).userIds) }));

  const projectToChange = deps.projectToChange;
  if (projectToChange) {
    app.put('/projects/:id/departments', auth, async (req) => {
      const v = viewer(req);
      const project = await projectToChange(v, idParam.parse(req.params).id);
      return { data: await service.setProjectDepartments(v, project, projectBody.parse(req.body ?? {}).departmentIds) };
    });
  }

  app.get('/people/:id/card', auth, async (req) => ({ data: await service.personCard(viewer(req), idParam.parse(req.params).id) }));
}
