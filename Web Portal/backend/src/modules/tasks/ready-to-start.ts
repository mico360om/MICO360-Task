import { taskNoticeBody } from '../notifications/task-notice';

/**
 * Task dependencies (owner, 18 Dec 2026): when a task's last unfinished earlier task is finished (Done or archived),
 * the people assigned to the waiting task are told "Ready to start" — once each time it becomes ready (the task keeps
 * when it was sent; the mark is cleared when it is held back again: createReadyRearm), and not when it has already
 * started (Backlog, To Do and Blocked are not started). A notice kind of its own: each person's notification settings decide its
 * bell, push and email, and they can turn it off.
 */
export const READY_NOTICE = 'TASK_READY';
export const READY_TITLE = 'Ready to start: its earlier tasks are finished';

export interface ReadyPorts {
  /** The live tasks (not archived, not in the Recycle Bin) that wait on this one. */
  waitingOn(blockerId: string): Promise<string[]>;
  /** A waiting task now: not started yet (Backlog / To Do), and how many earlier tasks are still unfinished. */
  state(taskId: string): Promise<{ notStarted: boolean; unfinished: number; key: string; title: string } | null>;
  /** Mark it told, at most once (false: it was told before). */
  claim(taskId: string): Promise<boolean>;
  /** Its assignees who can open it, never `actorId`. */
  recipients(taskId: string, actorId?: string): Promise<string[]>;
  notify(n: { userId: string; type: string; title: string; body: string | null; entityType: string; entityId: string }): Promise<unknown>;
  onError?(err: unknown, taskId: string): void;
}

export function createReadyToStart(p: ReadyPorts) {
  return async function blockerFinished(blockerId: string, actorId?: string): Promise<void> {
    for (const taskId of await p.waitingOn(blockerId)) {
      try {
        const s = await p.state(taskId);
        if (!s || !s.notStarted || s.unfinished > 0) continue;
        if (!(await p.claim(taskId))) continue;
        const body = taskNoticeBody({ key: s.key, title: s.title });
        for (const userId of await p.recipients(taskId, actorId)) {
          await p.notify({ userId, type: READY_NOTICE, title: READY_TITLE, body, entityType: 'task', entityId: taskId });
        }
      } catch (err) {
        p.onError?.(err, taskId);
      }
    }
  };
}

export type ReadyToStart = ReturnType<typeof createReadyToStart>;

export interface RearmPorts {
  /** The live tasks that wait on this one. */
  waitingOn(blockerId: string): Promise<string[]>;
  /** It holds others back now (not Done, not archived, not in the Recycle Bin). */
  isUnfinished(taskId: string): Promise<boolean>;
  /** Clear these tasks' told mark. */
  rearm(taskIds: string[]): Promise<unknown>;
  onError?(err: unknown, taskId: string): void;
}

/**
 * Review (18 Dec 2026): Ready to start is once per time a task becomes ready. Held back again — a new unfinished earlier
 * task linked to it, or a finished earlier task open again (left Done, unarchived, restored from the Recycle Bin) — its
 * mark is cleared, so it is told again when it is next ready. Best effort: a failure is reported, never thrown.
 */
export function createReadyRearm(p: RearmPorts) {
  return {
    async blockerReopened(blockerId: string): Promise<void> {
      try {
        if (!(await p.isUnfinished(blockerId))) return;
        const ids = await p.waitingOn(blockerId);
        if (ids.length) await p.rearm(ids);
      } catch (err) {
        p.onError?.(err, blockerId);
      }
    },
    async linked(taskId: string, blockerId: string): Promise<void> {
      try {
        if (await p.isUnfinished(blockerId)) await p.rearm([taskId]);
      } catch (err) {
        p.onError?.(err, taskId);
      }
    },
  };
}

export type ReadyRearm = ReturnType<typeof createReadyRearm>;

/**
 * After a task is archived or unarchived (release test, 18 Dec 2026). Archived: the tasks waiting on it may be ready —
 * but only if it was still unfinished; a task already finished (Done) held nothing back, so archiving it tells no one
 * (bulk clean-ups after an upgrade would otherwise send a burst). The archiver isn't told about their own change.
 * Unarchived: if it is unfinished, it holds them back again.
 */
export function readyAfterArchive(
  d: { blockerFinished: (taskId: string, actorId?: string) => Promise<unknown>; blockerReopened: (taskId: string) => Promise<unknown> },
  t: { id: string; finished?: boolean },
  archived: boolean,
  actorId: string,
): Promise<unknown> {
  if (!archived) return d.blockerReopened(t.id);
  if (t.finished) return Promise.resolve();
  return d.blockerFinished(t.id, actorId);
}
