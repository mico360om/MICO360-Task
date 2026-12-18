import { taskNoticeBody } from '../notifications/task-notice';

/**
 * Task dependencies (owner, 18 Dec 2026): when a task's last unfinished earlier task is finished (Done or archived),
 * the people assigned to the waiting task are told "Ready to start" — once only (the task keeps when it was sent),
 * and not when it has already started. A notice kind of its own: each person's notification settings decide its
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
