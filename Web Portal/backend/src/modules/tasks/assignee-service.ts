import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import type { AssigneeRepository, AssigneeUser, TaskLookup } from './assignee-repository';
import { mergeSet, type MergeClash } from '../offline/merge-set';

/** Offline app: when a change was made on the phone and when it was sent (absent = made online). */
export interface OfflineWhen {
  madeAt: Date;
  sentAt: Date | null;
}

export interface AssigneeServiceDeps {
  repo: AssigneeRepository;
  taskLookup: TaskLookup;
  /** Fired after users are assigned (used to create notifications + activity). `actorId` is who assigned them. */
  onAssigned?: (taskId: string, userIds: string[], actorId?: string, offline?: OfflineWhen) => void | Promise<void>;
  /** Fired after someone is taken off a task, with who did it (activity timeline). */
  onUnassigned?: (taskId: string, userId: string, actorId?: string, offline?: OfflineWhen) => void | Promise<void>;
  /** 1.24: refuse taking these people off first (a task with guests keeps a team member) — throws to refuse. */
  beforeUnassign?: (taskId: string, userIds: string[], opts?: { incoming?: string[] }) => Promise<void>;
}

export function createAssigneeService({ repo, taskLookup, onAssigned, onUnassigned, beforeUnassign }: AssigneeServiceDeps) {
  async function ensureTask(taskId: string): Promise<void> {
    if (!(await taskLookup.exists(taskId))) throw new NotFoundError('Task not found.');
  }

  /** The subset of `userIds` that can be assigned in the project (all of them when unchecked). */
  async function eligibleAssignees(projectId: string, userIds: string[]): Promise<string[]> {
    const unique = [...new Set(userIds)];
    if (!repo.eligibleUserIds || unique.length === 0) return unique;
    const ok = new Set(await repo.eligibleUserIds(projectId, unique));
    return unique.filter((id) => ok.has(id));
  }

  /**
   * Only active users who can see the project may be assigned — being assigned must never be a
   * way to hand someone outside the project access to its work.
   */
  async function assertAssignable(projectId: string, userIds: string[]): Promise<string[]> {
    const unique = [...new Set(userIds)];
    const ok = new Set(await eligibleAssignees(projectId, unique));
    const rejected = unique.filter((id) => !ok.has(id));
    if (rejected.length > 0) {
      throw new ValidationError('Only active members of this project can be assigned.', { userIds: rejected });
    }
    return unique;
  }

  async function assignUsers(taskId: string, userIds: string[], actorId?: string): Promise<AssigneeUser[]> {
    await ensureTask(taskId);
    const projectId = repo.projectIdOfTask ? await repo.projectIdOfTask(taskId) : null;
    const ids = projectId ? await assertAssignable(projectId, userIds) : [...new Set(userIds)];
    for (const userId of ids) {
      await repo.add(taskId, userId);
    }
    if (ids.length > 0) await onAssigned?.(taskId, ids, actorId);
    return repo.list(taskId);
  }

  /** Fire the assignment side effects for users assigned elsewhere (e.g. atomically on task create). */
  async function notifyAssigned(taskId: string, userIds: string[], actorId?: string): Promise<void> {
    if (userIds.length > 0) await onAssigned?.(taskId, userIds, actorId);
  }

  async function unassignUser(taskId: string, userId: string, actorId?: string): Promise<void> {
    await ensureTask(taskId);
    await beforeUnassign?.(taskId, [userId]);
    await repo.remove(taskId, userId);
    await onUnassigned?.(taskId, userId, actorId);
  }

  /**
   * Hands a task from one person to another (the Workload page's suggestion) in one write, with the
   * usual checks and side effects: only if the task hasn't changed since it was read and isn't done,
   * the person is still on it, and the other may be assigned in the project.
   */
  async function swapAssignee(taskId: string, fromId: string, toId: string, actorId?: string, opts: { expectedVersion?: number } = {}): Promise<AssigneeUser[]> {
    await ensureTask(taskId);
    const state = taskLookup.state ? await taskLookup.state(taskId) : null;
    if (state && opts.expectedVersion !== undefined && state.version !== opts.expectedVersion) {
      throw new ConflictError('This task was changed by someone else. Reload and try again.', 'VERSION_CONFLICT');
    }
    if (state?.done) throw new ConflictError('This task is already done.', 'TASK_DONE');
    const current = await repo.list(taskId);
    if (!current.some((u) => u.id === fromId)) throw new ConflictError('That person is no longer on this task.', 'ASSIGNEE_GONE');
    const alreadyOn = current.some((u) => u.id === toId);
    const projectId = repo.projectIdOfTask ? await repo.projectIdOfTask(taskId) : null;
    if (projectId) await assertAssignable(projectId, [toId]);
    // N12: the write itself checks the version again and moves it on (two changes at once: one is saved).
    if (repo.swap) await repo.swap(taskId, fromId, toId, { expectedVersion: opts.expectedVersion });
    else {
      await repo.add(taskId, toId);
      await repo.remove(taskId, fromId);
    }
    if (!alreadyOn) await onAssigned?.(taskId, [toId], actorId);
    await onUnassigned?.(taskId, fromId, actorId);
    return repo.list(taskId);
  }

  /**
   * Offline app (design §6): a change made offline — who it added, who it removed, and the people on the task as
   * the person saw it (`base`) — merges person by person. Someone changed the other way meanwhile is a clash
   * (reported, left alone); everyone else goes through with the usual checks and side effects, once per person
   * really added or removed (never for a no-op).
   */
  async function mergeAssignees(
    taskId: string,
    change: { add: string[]; remove: string[]; base: string[] },
    actorId?: string,
    opts: { offline?: OfflineWhen } = {},
  ): Promise<{ assignees: AssigneeUser[]; clashes: MergeClash[]; applied: string[] }> {
    await ensureTask(taskId);
    const current = await repo.list(taskId);
    const now = current.map((u) => u.id);
    const { next, clashes } = mergeSet(now, change.base, change.add, change.remove);
    const toAdd = next.filter((id) => !now.includes(id));
    const toRemove = now.filter((id) => !next.includes(id));
    // Everything is checked before anything is written, so a refusal changes nothing.
    if (toAdd.length > 0) {
      const projectId = repo.projectIdOfTask ? await repo.projectIdOfTask(taskId) : null;
      if (projectId) await assertAssignable(projectId, toAdd);
    }
    if (toRemove.length > 0) await beforeUnassign?.(taskId, toRemove, { incoming: toAdd });
    for (const userId of toAdd) await repo.add(taskId, userId);
    if (toAdd.length > 0) await onAssigned?.(taskId, toAdd, actorId, opts.offline);
    for (const userId of toRemove) {
      await repo.remove(taskId, userId);
      await onUnassigned?.(taskId, userId, actorId, opts.offline);
    }
    return {
      assignees: await repo.list(taskId),
      clashes: clashes.map((c) => ({ ...c, changedBy: null, changedAt: null })),
      applied: [...toAdd, ...toRemove],
    };
  }

  async function listAssignees(taskId: string): Promise<AssigneeUser[]> {
    await ensureTask(taskId);
    return repo.list(taskId);
  }

  /** Offline snapshot (e2e fix 2): the assignees of many tasks (ids from the person's own scope), one read when the repository can. */
  async function listAssigneesMany(taskIds: string[]): Promise<Map<string, AssigneeUser[]>> {
    if (repo.listMany) return repo.listMany(taskIds);
    const out = new Map<string, AssigneeUser[]>();
    for (const id of taskIds) out.set(id, await repo.list(id));
    return out;
  }

  return { assignUsers, unassignUser, swapAssignee, mergeAssignees, listAssignees, listAssigneesMany, eligibleAssignees, assertAssignable, notifyAssigned };
}

export type AssigneeService = ReturnType<typeof createAssigneeService>;
