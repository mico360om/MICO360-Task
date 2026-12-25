import { t } from '../../lib/i18n';
import { tParts } from '../i18n/fill';
import { CHIP, TaskLink } from './duplicate-links';

/**
 * Comment to task (25 Dec 2026): "Task: MICO-40" under a comment a task was made from, and "From a comment on MICO-12"
 * under that task's title. Each number opens the task in the panel (the second one at the comment). The server names
 * only tasks the reader may open.
 */

/** A page with a tick and a plus: a task made from this. */
export const MakeTaskIcon = ({ size = 13 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block flex-none">
    <path d="M20 12.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7" />
    <path d="m8.5 12 2.5 2.5 3.5-3.5" />
    <path d="M19 3v6M16 6h6" />
  </svg>
);

/** Under a comment: every task made from it. */
export function CommentTaskLinks({ tasks }: { tasks: { id: string; key: string }[] }) {
  const keys = tasks.map((task, i) => (
    <span key={task.id}>
      {i > 0 ? t(', ', undefined, 'list') : null}
      <TaskLink id={task.id} label={t('Open {key}, a task made from this comment', { key: task.key })}>
        {task.key}
      </TaskLink>
    </span>
  ));
  return (
    <p data-comment-tasks className="mt-1.5">
      <span className={CHIP}>
        <span className="me-1 align-[-2px]">
          <MakeTaskIcon />
        </span>
        {tParts(tasks.length === 1 ? t('Task: {keys}') : t('Tasks: {keys}'), { keys })}
      </span>
    </p>
  );
}

/** Under the title of a task made from a comment. */
export function FromCommentLink({ from }: { from: { id: string; key: string; commentId: string | null } }) {
  return (
    <span className={CHIP}>
      <span className="me-1 align-[-2px]">
        <MakeTaskIcon />
      </span>
      {tParts(t('From a comment on {key}'), {
        key: (
          <TaskLink id={from.id} comment={from.commentId} label={t('Open {key}, the task with the comment this was made from', { key: from.key })}>
            {from.key}
          </TaskLink>
        ),
      })}
    </span>
  );
}
