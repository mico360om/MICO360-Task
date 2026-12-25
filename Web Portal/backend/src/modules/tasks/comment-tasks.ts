import { HttpError } from '../../lib/http-errors';

/**
 * Comment to task (owner, 25 Dec 2026): "Make a task" under a comment opens the New task form filled in from it, and
 * the new task remembers the comment (`tasks.sourceCommentId`). The comment then shows "Task: MICO-40" and the task
 * "From a comment on MICO-12" — each only to someone who may open the other task.
 */

/** A task named by its number. */
export interface TaskRef {
  id: string;
  key: string;
}

/** Where a task came from: the task whose comment it was made from (`commentId` null: that comment is deleted now). */
export interface CommentOrigin extends TaskRef {
  commentId: string | null;
}

export interface CommentTaskLinks {
  /** A comment a task may be made from: not deleted, on a live task. */
  source(commentId: string): Promise<{ id: string; taskId: string; taskKey: string; projectId: string } | null>;
  /** The live task whose comment this task was made from. */
  origin(taskId: string): Promise<CommentOrigin | null>;
  /** The live tasks made from this task's comments, oldest first. */
  made(taskId: string): Promise<(TaskRef & { commentId: string })[]>;
}

/** Why a task can't be tied to the comment named with it (the form then offers to save it without the link). */
export class SourceCommentError extends HttpError {
  constructor(message: string) {
    super(message, 'SOURCE_COMMENT', 400);
  }
}

/** The same words whether it is deleted or on a task the person can't open: neither is told apart. */
export const SOURCE_COMMENT_GONE = 'The comment was deleted, or you can’t open it any more.';
export const SOURCE_COMMENT_ELSEWHERE = 'The comment is in another project, so the new task can’t be linked to it.';

/** The comment a new task is made from, checked: it exists, the person may see it, and it is in the task's project. */
export async function checkSourceComment(
  links: Pick<CommentTaskLinks, 'source'>,
  canOpen: (taskId: string) => Promise<boolean>,
  commentId: string,
  projectId: string,
): Promise<{ id: string; taskId: string; taskKey: string }> {
  const found = await links.source(commentId);
  if (!found || !(await canOpen(found.taskId))) throw new SourceCommentError(SOURCE_COMMENT_GONE);
  if (found.projectId !== projectId) throw new SourceCommentError(SOURCE_COMMENT_ELSEWHERE);
  return { id: found.id, taskId: found.taskId, taskKey: found.taskKey };
}

/** The tasks made from each comment, only those the reader may open (each is asked about once). */
export async function madeTasksFor(rows: (TaskRef & { commentId: string })[], canOpen: (taskId: string) => Promise<boolean>): Promise<Map<string, TaskRef[]>> {
  const ids = [...new Set(rows.map((r) => r.id))];
  const seen = await Promise.all(ids.map((id) => canOpen(id).catch(() => false)));
  const open = new Set(ids.filter((_, i) => seen[i]));
  const out = new Map<string, TaskRef[]>();
  for (const r of rows) if (open.has(r.id)) out.set(r.commentId, [...(out.get(r.commentId) ?? []), { id: r.id, key: r.key }]);
  return out;
}
