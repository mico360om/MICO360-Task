import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AssigneeService } from './assignee-service';
import type { AuthGuard } from '../auth/auth-guard';
import { offlineStampOf } from '../offline/offline-context';
import { EditConflictError } from '../offline/clash';

const assignSchema = z.object({ userIds: z.array(z.string().min(1)).min(1) });
const mergeSchema = z.object({ add: z.array(z.string().min(1).max(191)).max(200), remove: z.array(z.string().min(1).max(191)).max(200), base: z.array(z.string().min(1).max(191)).max(500) })
  .refine((b) => !b.add.some((x) => b.remove.includes(x)), { message: 'The same one cannot be both added and removed.' });
const swapSchema = z.object({ from: z.string().min(1).max(191), to: z.string().min(1).max(191), expectedVersion: z.number().int().optional() });

export interface AssigneeRouteDeps {
  assigneeService: AssigneeService;
  guard: AuthGuard;
  /** Broadcast assignee changes so open boards/detail views refresh in real time. */
  broadcast?: (projectId: string, event: string, payload: unknown) => void;
  /** Resolve a task's project so a broadcast can be scoped to its board. */
  projectIdOfTask?: (taskId: string) => Promise<string | null>;
  /** Object-level guard: only users who can view the task may read or change its assignees. */
  canViewTask?: (userId: string, roles: string[], taskId: string) => Promise<boolean>;
  /** N12: the task as an edit answers it (the Workload swap moves its version on: open views learn the new one). */
  taskOf?: (taskId: string) => Promise<{ projectId: string }>;
  /** Offline app: the secret that signs sync tokens (a change made offline keeps the time it was made). */
  offlineSecret?: string;
}

export async function registerAssigneeRoutes(app: FastifyInstance, deps: AssigneeRouteDeps): Promise<void> {
  const { assigneeService, guard } = deps;
  const denied = { error: { code: 'FORBIDDEN', message: 'You do not have access to this task.' } };
  const canView = (req: FastifyRequest, taskId: string): Promise<boolean> =>
    deps.canViewTask ? deps.canViewTask(req.user!.id, req.user!.roles ?? [], taskId) : Promise.resolve(true);

  async function announce(taskId: string, assignees: unknown): Promise<void> {
    if (!deps.broadcast || !deps.projectIdOfTask) return;
    const projectId = await deps.projectIdOfTask(taskId);
    if (projectId) deps.broadcast(projectId, 'task:assignees', { taskId, assignees });
  }

  app.get('/tasks/:id/assignees', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    return { data: await assigneeService.listAssignees(id) };
  });

  app.post('/tasks/:id/assignees', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const { userIds } = assignSchema.parse(req.body);
    const assignees = await assigneeService.assignUsers(id, userIds, req.user!.id);
    await announce(id, assignees);
    return { data: assignees };
  });

  // Offline app: people added and removed while offline merge person by person; one changed the other way meanwhile is a clash.
  app.post('/tasks/:id/assignees/merge', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const body = mergeSchema.parse(req.body);
    const offline = offlineStampOf(req, deps.offlineSecret);
    const r = await assigneeService.mergeAssignees(id, body, req.user!.id, { ...(offline ? { offline } : {}) });
    if (r.applied.length > 0) await announce(id, r.assignees);
    if (r.clashes.length > 0) throw new EditConflictError(r.clashes, r.applied);
    return { data: r.assignees };
  });

  // Hand a task from one person to another in one write (the Workload page's suggestion).
  app.post('/tasks/:id/assignees/swap', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const { from, to, expectedVersion } = swapSchema.parse(req.body);
    const assignees = await assigneeService.swapAssignee(id, from, to, req.user!.id, { expectedVersion });
    await announce(id, assignees);
    // N12: the swap moved the task's version on — as for any task edit, open boards and task screens get the task.
    if (deps.broadcast && deps.taskOf) {
      const task = await deps.taskOf(id).catch(() => null);
      if (task) deps.broadcast(task.projectId, 'task:updated', task);
    }
    return { data: assignees };
  });

  app.delete('/tasks/:id/assignees/:userId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, userId } = req.params as { id: string; userId: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    await assigneeService.unassignUser(id, userId, req.user!.id);
    await announce(id, await assigneeService.listAssignees(id));
    return reply.status(204).send();
  });
}
