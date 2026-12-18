import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { DependencyService } from './dependency-service';
import type { AuthGuard } from '../auth/auth-guard';
import { noteActivity, type RecordTaskActivity } from '../activity/task-activity';
import { idString } from './validation';

const addSchema = z.object({ dependsOnTaskId: idString });

export interface DependencyRouteDeps {
  dependencyService: DependencyService;
  guard: AuthGuard;
  /** Object-level view authorization: may this user see/edit this task's dependencies? */
  canViewTask?: (userId: string, roles: string[], taskId: string) => Promise<boolean>;
  /** Write a line to the task's activity timeline (who did what). */
  recordActivity?: RecordTaskActivity;
  /**
   * Speed (Dec 2026, audit fix 2): the linked tasks' key, title and status, read for the ids asked (only ones the
   * caller may open are ever asked). The task panel names its links from these, not from the project's whole list.
   */
  linkedTaskRefs?: (ids: string[]) => Promise<LinkedTaskRef[]>;
}

/** A linked task as the task panel shows it: its key, title and status (column name and stage). */
export interface LinkedTaskRef {
  id: string;
  key: string;
  title: string;
  statusName: string | null;
  statusCategory: string | null;
  done: boolean;
  /** Task archive: it no longer blocks (the panel marks it). */
  archived: boolean;
}

export async function registerDependencyRoutes(app: FastifyInstance, deps: DependencyRouteDeps): Promise<void> {
  const { dependencyService, guard } = deps;
  const canView = (req: { user?: { id: string; roles?: string[] } }, taskId: string) =>
    deps.canViewTask ? deps.canViewTask(req.user!.id, req.user!.roles ?? [], taskId) : Promise.resolve(true);
  const denied = { error: { code: 'FORBIDDEN', message: 'You do not have access to this task.' } };

  /** Keep only the task ids the caller may see — a dependency must not reveal hidden tasks. */
  async function visibleOnly(req: { user?: { id: string; roles?: string[] } }, ids: string[]): Promise<string[]> {
    if (!deps.canViewTask) return ids;
    const seen = await Promise.all(ids.map((taskId) => canView(req, taskId)));
    return ids.filter((_, i) => seen[i]);
  }

  app.get('/tasks/:id/dependencies', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const view = await dependencyService.listDependencies(id);
    const blockedBy = await visibleOnly(req, view.blockedBy);
    const blocks = await visibleOnly(req, view.blocks);
    // Only the tasks the caller may open are named; the others are counted (as the start warning does).
    const ids = [...new Set([...blockedBy, ...blocks])];
    const refs = ids.length && deps.linkedTaskRefs ? await deps.linkedTaskRefs(ids) : [];
    const hidden = { blockedBy: view.blockedBy.length - blockedBy.length, blocks: view.blocks.length - blocks.length };
    return { data: { blockedBy, blocks, refs, hidden } };
  });

  app.post('/tasks/:id/dependencies', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    const { dependsOnTaskId } = addSchema.parse(req.body);
    // Both ends must be visible; an inaccessible blocker looks exactly like a missing one.
    if (!(await canView(req, dependsOnTaskId))) {
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
    }
    const edge = await dependencyService.addDependency(id, dependsOnTaskId);
    await noteActivity(deps.recordActivity, { taskId: id, userId: req.user!.id, action: 'BLOCKER_ADDED', meta: { dependsOnTaskId } });
    return reply.status(201).send({ data: edge });
  });

  app.delete('/tasks/:id/dependencies/:dependsOnTaskId', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id, dependsOnTaskId } = req.params as { id: string; dependsOnTaskId: string };
    if (!(await canView(req, id))) return reply.status(403).send(denied);
    await dependencyService.removeDependency(id, dependsOnTaskId);
    await noteActivity(deps.recordActivity, { taskId: id, userId: req.user!.id, action: 'BLOCKER_REMOVED', meta: { dependsOnTaskId } });
    return reply.status(204).send();
  });
}
