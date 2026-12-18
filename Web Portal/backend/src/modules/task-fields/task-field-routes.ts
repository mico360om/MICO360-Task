import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { TaskFieldService } from './task-field-service';
import { idString } from '../tasks/validation';
import { FIELD_WORDS, MAX_DROPDOWN_OPTIONS } from '../tasks/task-fields';

/**
 * Custom task fields (15 Dec 2026). A project's list: anyone who can see the project reads it; admins, Managers
 * (their companies) and the project's managers change it — projectAuthz.canManageProject — 403 otherwise, 404 for
 * someone who can't see the project. A task's values: whoever may edit the task (as its categories).
 *
 *   GET    /projects/:id/task-fields                 the list in order (archived ones marked; managers: value counts)
 *   GET    /task-fields?projectIds=a,b               several projects' lists at once, by project id (lists across
 *                                                    projects, e.g. My Tasks); a project the caller can't see is left out
 *   POST   /projects/:id/task-fields                 add one
 *   PUT    /projects/:id/task-fields/order           { orderedIds }
 *   POST   /projects/:id/task-fields/copy            { fromProjectId } — that project must be visible too
 *   PUT    /projects/:id/task-fields/:fieldId        change, archive or use again
 *   DELETE /projects/:id/task-fields/:fieldId        an archived field, with its values
 *   PUT    /tasks/:id/fields                         { values: { [fieldId]: value | null } } — only those change
 */
const optionSchema = z.object({ id: z.string().max(40).nullable().optional(), label: z.string().max(500).nullable().optional() });
const fieldSchema = z.object({
  name: z.string().max(500).nullable().optional(),
  type: z.string().max(20).nullable().optional(),
  options: z.array(optionSchema).max(MAX_DROPDOWN_OPTIONS * 2).nullable().optional(),
  currency: z.string().max(10).nullable().optional(),
  helpText: z.string().max(1000).nullable().optional(),
  required: z.boolean().optional(),
  showOnCard: z.boolean().optional(),
  clientVisible: z.boolean().optional(),
  archived: z.boolean().optional(),
});
const orderSchema = z.object({ orderedIds: z.array(idString).max(200) });
const copySchema = z.object({ fromProjectId: idString });
/** Several projects' lists at once: their ids, comma-separated (at most MAX_MANY are read). */
const manySchema = z.object({ projectIds: z.string().max(20_000).optional() });
const MAX_MANY = 300;
const valuesSchema = z.object({ values: z.record(z.string().max(191), z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()])) });

type Check = (userId: string, roles: string[], id: string) => Promise<boolean>;

export interface TaskFieldRouteDeps {
  service: TaskFieldService;
  guard: AuthGuard;
  canViewProject?: Check;
  canManageProject?: Check;
  canViewTask?: Check;
  canEditTask?: Check;
  audit?: AuditService;
  broadcast?: (projectId: string, event: string, payload: unknown) => void;
  taskOf?: (taskId: string) => Promise<{ projectId: string } | null>;
}

const noProject = { error: { code: 'NOT_FOUND', message: 'Project not found.' } };
const notManager = { error: { code: 'FORBIDDEN', message: FIELD_WORDS.notManager } };
const noTask = { error: { code: 'NOT_FOUND', message: 'Task not found.' } };

export async function registerTaskFieldRoutes(app: FastifyInstance, deps: TaskFieldRouteDeps): Promise<void> {
  const { service, guard } = deps;
  const ask = (check: Check | undefined, req: FastifyRequest, id: string, fallback = true) => (check ? check(req.user!.id, req.user!.roles ?? [], id) : Promise.resolve(fallback));
  const isAdmin = (req: FastifyRequest) => (req.user!.roles ?? []).includes('ADMIN');
  async function mayManage(req: FastifyRequest, projectId: string): Promise<'ok' | 'hidden' | 'refused'> {
    if (!(await ask(deps.canViewProject, req, projectId))) return 'hidden';
    return (await ask(deps.canManageProject, req, projectId, isAdmin(req))) ? 'ok' : 'refused';
  }
  const refusal = (verdict: 'hidden' | 'refused') => (verdict === 'hidden' ? ([404, noProject] as const) : ([403, notManager] as const));
  const audit = (req: FastifyRequest, action: string, entityId: string, newValue?: unknown) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'task-fields', action, entityId, newValue })?.catch?.(() => undefined);

  app.get('/projects/:id/task-fields', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await ask(deps.canViewProject, req, id))) return reply.status(404).send(noProject);
    const manager = await ask(deps.canManageProject, req, id, isAdmin(req));
    return { data: { fields: await service.list(id, { usage: manager }), canManage: manager } };
  });

  // Speed check (18 Dec 2026, item 7): My Tasks read each project's list with its own request (40 for an
  // administrator). One request now; each project checked as above, the hidden ones left out (never an error).
  app.get('/task-fields', { preHandler: guard.authenticate }, async (req) => {
    const { projectIds } = manySchema.parse(req.query ?? {});
    const asked = [...new Set((projectIds ?? '').split(',').map((s) => s.trim()).filter(Boolean))].slice(0, MAX_MANY);
    const seen = await Promise.all(asked.map(async (id) => ((await ask(deps.canViewProject, req, id)) ? id : null)));
    const visible = seen.filter((id): id is string => id !== null);
    const data: Record<string, unknown[]> = {};
    if (visible.length === 0) return { data };
    const lists = await service.listMany(visible);
    for (const id of visible) data[id] = lists.get(id) ?? [];
    return { data };
  });

  app.post('/projects/:id/task-fields', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const verdict = await mayManage(req, id);
    if (verdict !== 'ok') return reply.status(refusal(verdict)[0]).send(refusal(verdict)[1]);
    const made = await service.create(id, fieldSchema.parse(req.body ?? {}), req.user!.id);
    await audit(req, 'FIELD_CREATED', made.id, { projectId: id, name: made.name, type: made.type });
    return reply.status(201).send({ data: made });
  });

  app.put('/projects/:id/task-fields/order', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const verdict = await mayManage(req, id);
    if (verdict !== 'ok') return reply.status(refusal(verdict)[0]).send(refusal(verdict)[1]);
    const { orderedIds } = orderSchema.parse(req.body ?? {});
    const fields = await service.reorder(id, orderedIds);
    await audit(req, 'FIELDS_REORDERED', id, { orderedIds });
    return { data: fields };
  });

  app.post('/projects/:id/task-fields/copy', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const verdict = await mayManage(req, id);
    if (verdict !== 'ok') return reply.status(refusal(verdict)[0]).send(refusal(verdict)[1]);
    const { fromProjectId } = copySchema.parse(req.body ?? {});
    if (!(await ask(deps.canViewProject, req, fromProjectId))) return reply.status(404).send(noProject);
    const r = await service.copyFrom(id, fromProjectId, req.user!.id);
    await audit(req, 'FIELDS_COPIED', id, { fromProjectId, added: r.added });
    return { data: r };
  });

  app.put('/projects/:id/task-fields/:fieldId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, fieldId } = req.params as { id: string; fieldId: string };
    const verdict = await mayManage(req, id);
    if (verdict !== 'ok') return reply.status(refusal(verdict)[0]).send(refusal(verdict)[1]);
    const body = fieldSchema.parse(req.body ?? {});
    const field = await service.update(id, idString.parse(fieldId), body);
    await audit(req, 'FIELD_UPDATED', field.id, { projectId: id, ...body });
    return { data: field };
  });

  app.delete('/projects/:id/task-fields/:fieldId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, fieldId } = req.params as { id: string; fieldId: string };
    const verdict = await mayManage(req, id);
    if (verdict !== 'ok') return reply.status(refusal(verdict)[0]).send(refusal(verdict)[1]);
    const r = await service.remove(id, idString.parse(fieldId));
    await audit(req, 'FIELD_DELETED', fieldId, { projectId: id, ...r });
    return { data: r };
  });

  app.put('/tasks/:id/fields', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await ask(deps.canViewTask, req, id)) || !(await ask(deps.canEditTask, req, id))) return reply.status(404).send(noTask);
    const { values } = valuesSchema.parse(req.body ?? {});
    const fields = await service.setForTask(id, values, req.user!.id);
    if (deps.broadcast && deps.taskOf) {
      const task = await deps.taskOf(id).catch(() => null);
      if (task) deps.broadcast(task.projectId, 'task:updated', task);
    }
    return { data: { fields } };
  });
}
