import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import type { DependencyEdge, DependencyRepository } from './dependency-repository';
import type { TaskLookup } from './assignee-repository';

export interface DependencyServiceDeps {
  repo: DependencyRepository;
  taskLookup: TaskLookup;
  /** Task dependencies (review, 18 Dec): after a new link is saved (the Ready to start mark may be cleared). Never fails the link. */
  onLinked?: (taskId: string, dependsOnTaskId: string) => Promise<unknown>;
}

export interface DependencyView {
  /** Tasks this task depends on (its blockers). */
  blockedBy: string[];
  /** Tasks that depend on this task (the ones it blocks). */
  blocks: string[];
}

export function createDependencyService({ repo, taskLookup, onLinked }: DependencyServiceDeps) {
  async function ensureTask(id: string): Promise<void> {
    if (!(await taskLookup.exists(id))) throw new NotFoundError('Task not found.');
  }

  /**
   * Can we reach `target` by following dependsOn edges out of `start`? N12: through tasks in the Recycle
   * Bin too — restoring one brings its links back, so a loop through it would appear then.
   */
  async function reaches(links: DependencyRepository, start: string, target: string): Promise<boolean> {
    const next = (id: string) => (links.dependsOnAny ? links.dependsOnAny(id) : links.dependsOn(id));
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      const node = stack.pop()!;
      if (node === target) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      stack.push(...(await next(node)));
    }
    return false;
  }

  async function addDependency(taskId: string, dependsOnTaskId: string): Promise<DependencyEdge> {
    if (taskId === dependsOnTaskId) throw new ValidationError('A task cannot depend on itself.');
    await ensureTask(taskId);
    await ensureTask(dependsOnTaskId);
    // Review fix #12: the check and the insert as one step, one link at a time across the site — two
    // links made at the same moment can't close a loop together (cross-project links are allowed).
    const oneAtATime = repo.oneAtATime ? <T,>(work: (r: DependencyRepository) => Promise<T>) => repo.oneAtATime!(work) : <T,>(work: (r: DependencyRepository) => Promise<T>) => work(repo);
    const edge = await oneAtATime(async (links) => {
      if (await links.exists(taskId, dependsOnTaskId)) {
        throw new ConflictError('That dependency already exists.', 'DEPENDENCY_EXISTS');
      }
      // Adding taskId -> dependsOnTaskId is a cycle iff dependsOnTaskId already reaches taskId.
      if (await reaches(links, dependsOnTaskId, taskId)) {
        throw new ConflictError('That dependency would create a circular chain.', 'DEPENDENCY_CYCLE');
      }
      return links.add(taskId, dependsOnTaskId);
    });
    if (onLinked) await onLinked(taskId, dependsOnTaskId).catch(() => undefined);
    return edge;
  }

  async function removeDependency(taskId: string, dependsOnTaskId: string): Promise<void> {
    await repo.remove(taskId, dependsOnTaskId);
  }

  async function listDependencies(taskId: string): Promise<DependencyView> {
    await ensureTask(taskId);
    const [blockedBy, blocks] = await Promise.all([repo.dependsOn(taskId), repo.blocks(taskId)]);
    return { blockedBy, blocks };
  }

  return { addDependency, removeDependency, listDependencies };
}

export type DependencyService = ReturnType<typeof createDependencyService>;
