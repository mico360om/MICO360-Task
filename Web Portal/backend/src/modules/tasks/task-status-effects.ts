import { taskNoticeBody } from '../notifications/task-notice';
import type { TaskRecord } from './task-repository';
import type { ApprovalEvent } from './task-approval';

export interface StatusEffectsDeps {
  /** A column's name and stage, or null when it is gone. */
  column: (columnId: string) => Promise<{ name: string; category: string } | null>;
  /** Make the next copy of a repeating task that was just completed (null: none is due). */
  nextCopy: (task: TaskRecord) => Promise<{ id: string } | null>;
  /** Show a new copy on open boards. */
  announceCopy: (copyId: string, projectId: string) => Promise<void>;
  /**
   * 16 Dec 2026 (owner): a repeating task finished by this change got its next copy — the timeline lines on both,
   * the notices (its people, and whoever finished it) and the copy handed to the answer of the request that did it
   * (next-occurrence). Best effort: a failure is reported (onError); the completion and its copy stand.
   */
  copyMade?: (copyId: string, task: TaskRecord, actorId?: string) => Promise<unknown>;
  /**
   * Meeting action items tracked as the task follow it into (and out of) Done. `actorId`: who moved it —
   * the items those action items were copied from close only where that person may change them (none
   * when no one is named).
   */
  followActionItems: (taskId: string, done: boolean, actorId?: string) => Promise<void>;
  /** Who hears about the task (its assignees and watchers who can open it), never `actorId`. */
  recipients: (taskId: string, actorId?: string) => Promise<string[]>;
  /** Who is told a task waits for approval: the people who run its project (else the admins), never `actorId`. */
  approvers?: (task: TaskRecord, actorId?: string) => Promise<string[]>;
  /** Who is told it was approved or sent back: its assignees and whoever finished it, never `actorId`. */
  approvalAudience?: (task: TaskRecord, actorId?: string, requestedById?: string | null) => Promise<string[]>;
  /** The reason a task was sent back, as the approver's comment on it. */
  sentBackComment?: (task: TaskRecord, actorId: string, reason: string) => Promise<unknown>;
  /** A next copy made when approval was turned off on a waiting task: it still needs approval (that was for this one only). */
  keepApprovalOnCopy?: (copyId: string) => Promise<unknown>;
  /** Task dependencies: it was finished — the tasks waiting on it may be ready to start (ready-to-start.ts). */
  blockerFinished?: (taskId: string, actorId?: string) => Promise<unknown>;
  /** Task dependencies (review, 18 Dec): it left Done — the tasks waiting on it are held back again (their ready mark cleared). */
  blockerReopened?: (taskId: string) => Promise<unknown>;
  /** 1.23.7: the task may now wait for a client's sign-off (the client notices check it is shared and not accepted). */
  clientReady?: (taskId: string) => Promise<unknown>;
  notify: (n: { userId: string; type: string; title: string; body: string | null; entityType: string; entityId: string }) => Promise<unknown>;
  /** Write a line to the task's timeline. */
  record: (entry: { taskId: string; projectId: string; userId: string; action: string; meta: Record<string, unknown>; createdAt?: Date; sentAt?: Date | null }) => Promise<unknown>;
  /** A step that failed after the task changed (logged; the change stands). */
  onError?: (err: unknown, taskId: string) => void;
  /** Review fix #14: the next copy of a completed repeating task couldn't be made (logged; the hourly sweep makes it). Absent: onError. */
  onCopyFailed?: (err: unknown, taskId: string) => void;
}

export interface StatusChangeOptions {
  /** False: no notices (a move to another project sends its own single notice). */
  notify?: boolean;
  /** An approval step that came with (or without) the column change (task-approval). */
  approval?: ApprovalEvent;
  /** SENT_BACK: why. */
  reason?: string;
  /** APPROVED / SENT_BACK: who finished it (asked for approval) — told too. */
  requestedById?: string | null;
  /** Offline app: when the change was made on the phone and when it was sent; the timeline line carries both. */
  madeAt?: Date;
  sentAt?: Date | null;
}

/** The notice type of every approval step (one row in Settings → notifications). */
export const APPROVAL_NOTICE = 'TASK_APPROVAL';
const TITLE_MAX = 140;
const cut = (s: string) => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1).trimEnd()}…` : s);

/** The timeline line of a status change: its action, and what it adds to the columns it went between. */
function lineOf(approval: ApprovalEvent | undefined, done: boolean, wasDone: boolean, reason?: string): { action: string; meta: Record<string, unknown> } {
  switch (approval) {
    case 'REQUESTED':
      return { action: 'APPROVAL_REQUESTED', meta: {} };
    case 'APPROVED':
      return { action: 'APPROVED', meta: {} };
    case 'APPROVED_ON_FINISH':
      return { action: 'COMPLETED', meta: { approved: true } };
    case 'WITHDRAWN':
      return { action: 'APPROVAL_WITHDRAWN', meta: {} };
    case 'SENT_BACK':
      return { action: 'SENT_BACK', meta: { reason: reason ?? '' } };
    default:
      return { action: done ? 'COMPLETED' : wasDone ? 'REOPENED' : 'MOVED', meta: {} };
  }
}

/**
 * What a task changing column does, wherever it changes: a card moved on the board, an edit, a
 * move to another project. Completing a repeating task makes its next copy (shown on open boards);
 * meeting action items follow it into and out of Done; the people following it are told "Task moved
 * to …"; and the timeline gets COMPLETED, REOPENED or MOVED with the columns it went between.
 * `notify: false` leaves out the notice — a move to another project sends its own single notice.
 *
 * Approval steps (task-approval) have their own lines and notices: a task starting to wait tells the
 * people who can approve it (not "moved to Review"); approved and sent back tell its assignees and
 * whoever finished it (a send-back's reason also becomes the approver's comment). They can happen
 * without a column change (a task waits where it is when its project has no Review column).
 */
export function createStatusChangeEffects(deps: StatusEffectsDeps) {
  return async function statusChanged(task: TaskRecord, prevColumnId: string, actorId?: string, opts: StatusChangeOptions = {}): Promise<void> {
    const { approval } = opts;
    if (prevColumnId === task.columnId && !approval) return; // a reorder within a column: no status change
    const [toCol, fromCol] = await Promise.all([deps.column(task.columnId), deps.column(prevColumnId)]);
    const done = toCol?.category === 'DONE';
    const wasDone = fromCol?.category === 'DONE';

    // The timeline line first: the change has happened, so a later step that fails can't lose it.
    if (actorId) {
      const line = lineOf(approval, done, wasDone, opts.reason);
      await deps.record({ taskId: task.id, projectId: task.projectId, userId: actorId, action: line.action, meta: { from: fromCol?.name ?? null, to: toCol?.name ?? null, ...line.meta }, ...(opts.madeAt ? { createdAt: opts.madeAt } : {}), ...(opts.sentAt ? { sentAt: opts.sentAt } : {}) });
    }

    // Finished by this change: into Done from an open column, or approved there (approval turned off on a waiting
    // task finishes it too). Moved between Done columns, it was finished already — no second copy is asked for.
    const finished = done && approval !== 'REQUESTED' && approval !== 'SENT_BACK' && (!wasDone || approval === 'APPROVED' || approval === 'SWITCHED_OFF');
    if (task.recurrenceRule && finished) {
      // Review fix #14: best effort — the completion is saved; a copy that fails now is made by the hourly
      // sweep (recurrence-service repairMissedCopies), so the move answers as saved instead of an error.
      const next = await deps.nextCopy(task).catch((err: unknown) => {
        (deps.onCopyFailed ?? deps.onError)?.(err, task.id);
        return null;
      });
      // Approval turned off on this waiting task only: the series' next copy still needs it.
      if (next && approval === 'SWITCHED_OFF') await deps.keepApprovalOnCopy?.(next.id);
      if (next) {
        await deps.announceCopy(next.id, task.projectId);
        if (deps.copyMade) await Promise.resolve(deps.copyMade(next.id, task, actorId)).catch((err) => deps.onError?.(err, task.id));
      }
    }
    // Best effort: the change has happened, so a failure here is reported rather than undoing it.
    if (done !== wasDone) await deps.followActionItems(task.id, done, actorId).catch((err) => deps.onError?.(err, task.id));
    if (approval === 'SENT_BACK' && actorId && opts.reason) {
      await Promise.resolve(deps.sentBackComment?.(task, actorId, opts.reason)).catch((err) => deps.onError?.(err, task.id));
    }
    // 1.23.7: finished (into Done without waiting for approval, or approved there): maybe ready for a client's sign-off.
    if (finished && deps.clientReady) await Promise.resolve(deps.clientReady(task.id)).catch((err) => deps.onError?.(err, task.id));
    // Task dependencies: the tasks waiting on it whose last earlier task this was are ready to start (once only).
    if (finished && deps.blockerFinished) await Promise.resolve(deps.blockerFinished(task.id, actorId)).catch((err) => deps.onError?.(err, task.id));
    // …and out of Done again: they wait on it again, and can be told again once it is finished.
    if (wasDone && !done && deps.blockerReopened) await Promise.resolve(deps.blockerReopened(task.id)).catch((err) => deps.onError?.(err, task.id));

    if (opts.notify === false) return;
    const tell = async (userIds: string[], type: string, title: string) => {
      for (const userId of userIds) await deps.notify({ userId, type, title, body: taskNoticeBody(task), entityType: 'task', entityId: task.id });
    };
    switch (approval) {
      case 'REQUESTED':
        return tell((await deps.approvers?.(task, actorId)) ?? [], APPROVAL_NOTICE, 'Waiting for your approval');
      case 'APPROVED':
        return tell((await deps.approvalAudience?.(task, actorId, opts.requestedById)) ?? [], APPROVAL_NOTICE, 'Your task was approved');
      case 'SENT_BACK':
        return tell((await deps.approvalAudience?.(task, actorId, opts.requestedById)) ?? [], APPROVAL_NOTICE, cut(`Sent back: ${opts.reason ?? ''}`));
      default:
        if (prevColumnId === task.columnId) return;
        return tell(await deps.recipients(task.id, actorId), 'TASK_STATUS', `Task moved to ${toCol?.name ?? 'a new stage'}`);
    }
  };
}

export type StatusChangeEffects = ReturnType<typeof createStatusChangeEffects>;
