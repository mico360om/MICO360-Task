import { useId, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { activityApi, type ActivityFilters, type ActivityTaskRow, type ApiActivity } from '../../api/activity';
import { setActivityDayFormat } from '../../lib/activity-feed';
import { buildTaskTimeline } from '../../lib/task-history-extra';
import { ACTION_DOT } from '../../lib/activity-lines';
import { changesText } from '../../lib/activity-calendar';
import { columnName } from '../../lib/column-words';
import { dueTone } from '../../lib/colour-classes';
import { isWaitingForApproval } from '../../lib/approvals';
import { isTaskDone, isTaskLate } from '../../lib/due-display';
import { dateTimeText, dayText, dueDayText } from '../../lib/i18n/day-words-l10n';
import { plural, t } from '../../lib/i18n';
import { relativeTime } from '../../lib/relative-time';
import type { DayRange } from '../../lib/report-range';
import { TOUCH_TALL } from '../../lib/touch';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { ProjectAvatar } from '../ProjectAvatar';
import { TaskKey } from '../TaskKey';
import { ApprovalChip } from '../approvals/ApprovalChip';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { LoadError } from '../ui/LoadError';
import { PriorityBadge } from '../ui/PriorityBadge';
import { StatusPill } from '../ui/StatusPill';

// Days in a change ("moved the due date from … to …") in the reader's language, as in the task panel.
setActivityDayFormat((key) => dayText(key));

/**
 * The Activity page's Tasks view (21 Dec 2026): each task that changed in the period once, the latest change first —
 * what it is now, its latest change in words, and (opened) all its changes in the period. 25 at a time.
 */
export function ActivityTasks({
  range,
  filters,
  onOpenTask,
  onShowAll,
  onWiden,
}: {
  range: DayRange;
  filters: ActivityFilters;
  onOpenTask: (taskId: string) => void;
  /** Take the filters off (offered when they leave nothing). */
  onShowAll: () => void;
  /** Show a longer period (left out when it is the longest already). */
  onWiden?: () => void;
}) {
  const q = useInfiniteQuery({
    queryKey: ['activity', 'tasks', range.from, range.to, filters],
    queryFn: ({ pageParam }) => activityApi(apiClient).tasks(range.from, range.to, { ...filters, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: keepPreviousData,
  });
  const pages = q.data?.pages ?? [];
  // A task changed between two pages moves to the top of the server's list: still shown once.
  const rows = [...new Map(pages.flatMap((p) => p.data).map((r) => [r.task.id, r])).values()];
  const total = Math.max(pages[pages.length - 1]?.total ?? 0, rows.length);

  if (q.isPending) {
    return (
      <div className="flex flex-col gap-2" role="status" aria-label={t('Loading…')}>
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-20 rounded-lg" />)}
      </div>
    );
  }
  if (q.isError && rows.length === 0) return <LoadError what={t('the tasks')} onRetry={() => void q.refetch()} />;
  if (rows.length === 0) {
    return Object.values(filters).some(Boolean) ? (
      <EmptyState
        title={t('No matching tasks in this period')}
        description={t('Choose a longer period, or take the filters off.')}
        action={<Button variant="secondary" size="sm" onClick={onShowAll}>{t('Show all activity')}</Button>}
      />
    ) : (
      <EmptyState
        title={t('No tasks changed in this period')}
        description={t('Tasks that are created, moved, edited or commented on show up here.')}
        action={onWiden ? <Button variant="secondary" size="sm" onClick={onWiden}>{t('Show the last 30 days')}</Button> : undefined}
      />
    );
  }
  return (
    <section aria-label={t('Tasks that changed')} className={`transition-opacity ${q.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={q.isPlaceholderData || undefined}>
      <p className="mb-2 text-xs text-ink-2" data-activity-tasks-total={total}>
        {plural(total, { one: '{count} task changed in this period', other: '{count} tasks changed in this period, the latest change first' })}
      </p>
      <ul className="card divide-y divide-line overflow-hidden">
        {rows.map((r) => <TaskRow key={r.task.id} row={r} range={range} filters={filters} onOpen={() => onOpenTask(r.task.id)} />)}
      </ul>
      {q.hasNextPage ? (
        <div className="mt-3 flex flex-col items-center gap-2">
          <Button variant="secondary" size="sm" className={TOUCH_TALL} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? t('Loading…') : t('Show more')}
          </Button>
          {q.isFetchNextPageError ? <LoadError what={t('more tasks')} /> : <p className="text-xs text-ink-2">{t('Showing {shown} of {total}', { shown: rows.length, total })}</p>}
        </div>
      ) : null}
    </section>
  );
}

/** One task: number and title (they open it), what it is now, its latest change, and its changes when opened. */
function TaskRow({ row, range, filters, onOpen }: { row: ActivityTaskRow; range: DayRange; filters: ActivityFilters; onOpen: () => void }) {
  const { task, latest, changes } = row;
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const timeZone = useCompanyTimeZone();
  const state = { dueDate: task.dueDate, columnCategory: task.status.category, completedAt: task.completedAt, approvalRequestedAt: task.approvalRequestedAt };
  const late = !task.archived && isTaskLate(state, timeZone);
  const due = dueDayText(task.dueDate, timeZone);
  return (
    <li data-activity-task={task.id}>
      <div className="relative flex flex-col gap-1.5 px-3 py-2.5 transition-colors hover:bg-ground/60 sm:px-4">
        <div className="flex min-w-0 flex-col gap-1.5 xl:flex-row xl:items-center xl:gap-3">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <TaskKey value={task.key} dense="compact" />
            {/* The whole row (but its changes button) opens the task, as on the Starred page. */}
            <button
              type="button"
              dir="auto"
              title={task.title}
              aria-label={t('{key}: {title}', { key: task.key, title: task.title })}
              onClick={onOpen}
              className={`min-w-0 flex-1 truncate text-start text-sm font-semibold outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand/60 ${isTaskDone(state) ? 'text-ink-2' : 'text-ink'}`}
            >
              {task.title}
            </button>
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-2 xl:flex-none">
            <span className="flex min-w-0 max-w-full items-center gap-1.5 xl:w-44">
              <ProjectAvatar project={task.project} size="xs" />
              <span dir="auto" title={task.project.name} className="truncate">{task.project.name}</span>
            </span>
            <span className="flex max-w-full flex-wrap items-center gap-1 xl:w-32">
              <StatusPill category={task.status.category} label={columnName(task.status.name)} />
              {isWaitingForApproval(state) ? <ApprovalChip /> : null}
              {task.archived ? <span className="rounded-md bg-ground px-1.5 py-0.5 text-[11px] font-semibold text-ink-2">{t('Archived')}</span> : null}
            </span>
            <span className="whitespace-nowrap xl:w-24"><PriorityBadge priority={task.priority} /></span>
            <span className={`tabular-nums xl:w-40 ${dueTone({ late })}`}>{late ? t('Overdue · {day}', { day: due }) : due ? t('Due {day}', { day: due }) : t('No due date')}</span>
            <Faces people={task.assignees} />
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Avatar name={latest.actor?.name ?? '?'} src={latest.actor?.avatarUrl} size="sm" dense decorative />
          <ChangeWords a={latest} className="line-clamp-2 min-w-0 flex-1 text-xs text-ink-2 sm:line-clamp-1" />
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            aria-label={t('{changes} to {key} in this period', { changes: changesText(changes), key: task.key })}
            onClick={() => setOpen((o) => !o)}
            className={`relative z-10 inline-flex h-8 flex-none items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand transition-colors hover:bg-brand/10 ${TOUCH_TALL}`}
          >
            <span className="tabular-nums">{changesText(changes)}</span>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>
      </div>
      {open ? (
        <div id={panelId} className="border-t border-line bg-ground/50 px-3 py-3 sm:px-4">
          <TaskChanges taskId={task.id} taskKey={task.key} range={range} filters={filters} />
        </div>
      ) : null}
    </li>
  );
}

/** The people on it: three faces, then how many more. */
function Faces({ people }: { people: ActivityTaskRow['task']['assignees'] }) {
  if (people.length === 0) return <span className="xl:w-20">{t('Unassigned')}</span>;
  return (
    <span className="flex items-center -space-x-1.5 rtl:space-x-reverse xl:w-20" title={people.map((p) => p.name).join(t(', ', undefined, 'list'))}>
      {people.slice(0, 3).map((p) => <Avatar key={p.id} name={p.name} src={p.avatarUrl} size="sm" dense />)}
      {people.length > 3 ? <span className="grid h-6 min-w-6 place-items-center rounded-full border border-line bg-surface px-1 text-[10px] font-semibold text-ink-2">+{people.length - 3}</span> : null}
    </span>
  );
}

/** One change in words, as the task's own history says it: "Omar Ahmed moved this task To Do → In Progress · 2h ago". */
function ChangeWords({ a, className = '' }: { a: ApiActivity; className?: string }) {
  const who = a.actor?.name ?? t('Someone');
  const item = buildTaskTimeline([{ id: a.id, action: a.action, actorName: who, createdAt: a.createdAt, meta: a.meta ?? null }])[0];
  const path = item?.path && item.path.length > 1 ? item.path.map(columnName) : null;
  return (
    <p className={className}>
      <bdi className="font-semibold text-ink">{who}</bdi> <span>{item?.text ?? t('updated this task')}</span>
      {path ? (
        <>
          {' '}
          {/* The arrow points the way the page reads. */}
          <span className="font-medium text-ink">
            {path.map((name, i) => (
              <span key={`${i}-${name}`}>
                {i > 0 ? <span aria-hidden="true" className="inline-block rtl:-scale-x-100">&nbsp;→&nbsp;</span> : null}
                {i > 0 ? <span className="sr-only">{t(', then ')}</span> : null}
                <bdi>{name}</bdi>
              </span>
            ))}
          </span>
        </>
      ) : null}{' '}
      <time dateTime={a.createdAt} title={dateTimeText(a.createdAt)} className="whitespace-nowrap">· {relativeTime(a.createdAt)}</time>
    </p>
  );
}

/** All of a task's changes in the period (the same filters), newest first, 50 at a time. */
function TaskChanges({ taskId, taskKey, range, filters }: { taskId: string; taskKey: string; range: DayRange; filters: ActivityFilters }) {
  const q = useInfiniteQuery({
    queryKey: ['activity', 'task-changes', taskId, range.from, range.to, filters],
    queryFn: ({ pageParam }) => activityApi(apiClient).feed({ ...filters, taskId, from: range.from, to: range.to, before: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const lines = (q.data?.pages ?? []).flatMap((p) => p.data);
  if (q.isPending) return <div className="skeleton h-12 rounded-lg" role="status" aria-label={t('Loading…')} />;
  if (q.isError && lines.length === 0) return <LoadError what={t('this task’s changes')} onRetry={() => void q.refetch()} />;
  return (
    <>
      <ol aria-label={t('Changes to {key}', { key: taskKey })} className="ms-1.5 flex flex-col gap-2 border-s border-line ps-4">
        {lines.map((a) => (
          <li key={a.id} className="relative">
            <span aria-hidden="true" className={`absolute -start-[21px] top-1 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${ACTION_DOT[a.action] ?? 'bg-ink-3'}`} />
            <ChangeWords a={a} className="text-[13px] leading-snug text-ink-2" />
          </li>
        ))}
      </ol>
      {q.hasNextPage ? (
        <Button variant="secondary" size="sm" className={`mt-3 ${TOUCH_TALL}`} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {q.isFetchingNextPage ? t('Loading…') : t('Show older')}
        </Button>
      ) : null}
    </>
  );
}
