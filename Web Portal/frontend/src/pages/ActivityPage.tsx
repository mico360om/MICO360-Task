import { clockText, dateTimeText } from '../lib/i18n/day-words-l10n';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { activityApi, type ActivityKind, type ApiActivity } from '../api/activity';
import { PageHeader } from '../components/ui/PageHeader';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { Button } from '../components/ui/Button';
import { TaskDrawerContainer } from '../components/TaskDrawerContainer';
import { TaskKeyButton } from '../components/TaskKey';
import { relativeTime } from '../lib/relative-time';
import { FirstStepsActions, FirstStepsIcon, useNoProjectsYet } from '../components/FirstSteps';
import { ActivityCalendar } from '../components/activity/ActivityCalendar';
import { ACTIVITY_VIEW_PREF } from '../lib/activity-calendar';
import { readUserValue, writeUserValue } from '../lib/user-storage';
import { useAuthStore } from '../stores/auth-store';
import { DENSE_TEXT } from '../lib/density-tokens';
import { ACTION_DOT, ACTION_TONE, ACTION_VERB, PROJECT_LINES, activityDayHeader, detailOf, titleOf } from '../lib/activity-lines';
import { msg, t } from '../lib/i18n';

const FILTERS: { value: ActivityKind | ''; label: string }[] = [
  { value: '', label: msg('All') },
  { value: 'CREATED', label: msg('Created') },
  { value: 'MOVED', label: msg('Moved') },
  { value: 'COMPLETED', label: msg('Completed') },
  { value: 'ASSIGNED', label: msg('Assigned') },
];
/** "No created activity" — each filter's own empty title (its label, lower case, as before). */
const NO_KIND_ACTIVITY: Partial<Record<string, string>> = {
  CREATED: msg('No created activity'),
  MOVED: msg('No moved activity'),
  COMPLETED: msg('No completed activity'),
  ASSIGNED: msg('No assigned activity'),
};
/** List (the newest 50) or Calendar (1.22). */
type View = 'list' | 'calendar';
const VIEWS: { value: View; label: string }[] = [
  { value: 'list', label: msg('List') },
  { value: 'calendar', label: msg('Calendar') },
];


export function ActivityPage() {
  // List (the newest 50, as ever) or Calendar (1.22): remembered for this person on this browser.
  const userId = useAuthStore((s) => s.user?.id);
  const [view, setViewState] = useState<View>(() => (readUserValue(useAuthStore.getState().user?.id, ACTIVITY_VIEW_PREF) === 'calendar' ? 'calendar' : 'list'));
  const setView = (next: View) => {
    setViewState(next);
    writeUserValue(userId, ACTIVITY_VIEW_PREF, next);
  };
  const q = useQuery({ queryKey: ['activity'], queryFn: () => activityApi(apiClient).recent(), enabled: view === 'list' });
  const [filter, setFilter] = useState<ActivityKind | ''>('');
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  // 1.34.1 (review 7 Dec 2026, row 67 item 1): the list's days are the company's, as the Activity calendar's.
  const timeZone = useCompanyTimeZone();

  const rows = (q.data ?? []).filter(
    (a) => !filter || a.action === filter || (filter === 'COMPLETED' && (a.action === 'REOPENED' || a.action === 'APPROVED')),
  );

  const groups = useMemo(() => {
    const m = new Map<string, ApiActivity[]>();
    for (const a of rows) {
      const h = activityDayHeader(a.createdAt, timeZone);
      (m.get(h) ?? m.set(h, []).get(h)!).push(a);
    }
    return [...m.entries()];
  }, [rows, timeZone]);

  const nothingYet = view === 'list' && q.isSuccess && (q.data ?? []).length === 0 && !filter;
  const noProjectsYet = useNoProjectsYet();

  const chip = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-medium transition-colors touch-wide:!min-h-11 touch-wide:!min-w-11 ${active ? 'bg-brand text-white shadow-brand' : 'border border-line text-ink-2 hover:bg-ground'}`;

  return (
    // The full content width, like the other list pages (owner, 19 Nov: "increase width"); the
    // page frame already caps it at 1680px, and the calendar view gets room for its days.
    <div>
      <PageHeader eyebrow={t('Workspace')} title={t('Activity')} subtitle={t('Who did what, across your tasks and projects.')} />

      {/* Nothing to filter yet (the feed came back empty): no filters over an empty page. */}
      {nothingYet ? null : (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button key={f.value} type="button" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)} className={chip(filter === f.value)}>{t(f.label)}</button>
            ))}
          </div>
          <div role="group" aria-label={t('View')} className="ms-auto inline-flex rounded-xl border border-line bg-surface p-0.5">
            {VIEWS.map((v) => (
              <button
                key={v.value}
                type="button"
                aria-pressed={view === v.value}
                onClick={() => setView(v.value)}
                className={`h-8 rounded-lg px-3 text-sm font-medium transition-colors touch-wide:h-11 ${view === v.value ? 'bg-brand text-white' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
              >
                {t(v.label)}
              </button>
            ))}
          </div>
        </div>
      )}

      {view === 'calendar' ? (
        <ActivityCalendar
          kind={filter}
          kindLabel={FILTERS.find((f) => f.value === filter)?.label}
          renderRow={(a, timeZone) => <ActivityRow key={a.id} a={a} onOpenTask={setOpenTaskId} clockIn={timeZone} />}
        />
      ) : q.isLoading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-14 rounded-lg" />)}
        </div>
      ) : q.isError ? (
        <LoadError what={t('activity')} onRetry={() => void q.refetch()} />
      ) : rows.length === 0 && filter ? (
        // The feed has entries, just none of this kind: say that, not "no activity yet".
        <EmptyState
          title={t(NO_KIND_ACTIVITY[filter] ?? 'No matching activity')}
          action={<Button variant="secondary" size="sm" onClick={() => setFilter('')}>{t('Show all activity')}</Button>}
        />
      ) : rows.length === 0 ? (
        noProjectsYet ? (
          // A company's first day: point to the first steps.
          <EmptyState
            icon={FirstStepsIcon}
            title={t('No activity yet')}
            description={t('Who created, moved, finished or assigned which task will show up here. It all starts with a project.')}
            action={<FirstStepsActions />}
          />
        ) : (
          <EmptyState title={t('No activity yet')} description={t('Task creations, moves, completions and assignments will show up here.')} />
        )
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map(([header, items]) => (
            <section key={header}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">{header}</h2>
              <ol className="ms-2 flex flex-col gap-1.5 border-s border-line ps-5 compact:gap-1">
                {items.map((a) => <ActivityRow key={a.id} a={a} onOpenTask={setOpenTaskId} />)}
              </ol>
            </section>
          ))}
        </div>
      )}

      {openTaskId ? <TaskDrawerContainer taskId={openTaskId} onClose={() => setOpenTaskId(null)} /> : null}
    </div>
  );
}

/**
 * One line of the feed — who did what, to which task, with the change — in the list and in a calendar
 * day's list. `clockIn`: the time of day in that zone (a day's list) instead of "2 hours ago".
 */
function ActivityRow({ a, onOpenTask, clockIn }: { a: ApiActivity; onOpenTask: (taskId: string) => void; clockIn?: string }) {
  return (
    <li className="relative">
      <span
        className={`absolute -start-[26px] top-3 h-2.5 w-2.5 rounded-full ring-4 ring-ground compact:top-2.5 ${ACTION_DOT[a.action] ?? 'bg-ink-3'}`}
        aria-hidden="true"
      />
      {/* Compact rows (1.23.0, lib/density): less padding, the face and the words a step smaller. */}
      <div className="flex items-start gap-2.5 rounded-lg border border-line bg-surface p-2.5 compact:gap-2 compact:p-2">
        <Avatar name={a.actor?.name ?? '?'} src={a.actor?.avatarUrl} size="sm" dense decorative />
        <div className="min-w-0 flex-1">
          <p className={`text-sm leading-snug text-ink ${DENSE_TEXT}`}>
            <bdi className="font-semibold">{a.actor?.name ?? t('Someone')}</bdi>{' '}
            <span className={ACTION_TONE[a.action] ?? 'text-ink-2'}>{ACTION_VERB[a.action] ? t(ACTION_VERB[a.action]!) : a.action.toLowerCase().replace(/_/g, ' ')}</span>{' '}
            {a.task ? (
              <TaskKeyButton value={a.task.key} onClick={() => onOpenTask(a.task!.id)} className="align-middle" />
            ) : PROJECT_LINES.has(a.action) && a.project ? (
              <bdi className="font-medium text-ink">{a.project.name}</bdi>
            ) : (
              <span className="text-ink-2">{t('a task')}</span>
            )}
            {/* A change the person confirmed in MICO AI says so, as in the task's own history. */}
            {a.meta?.via === 'mico-ai' ? (
              <>
                {' '}
                <span className="text-xs text-ink-2">{t('via MICO AI')}</span>
              </>
            ) : null}
          </p>
          {/* bdi: an Arabic task title reads right-to-left inside the line without flipping the whole line. */}
          <p title={[titleOf(a), detailOf(a), a.project?.name].filter(Boolean).join(' · ')} className="line-clamp-2 text-xs text-ink-2 sm:line-clamp-1">
            {titleOf(a) ? <bdi>{titleOf(a)}</bdi> : null}
            {detailOf(a) ? <span className="text-ink-3">{titleOf(a) ? ' · ' : ''}{detailOf(a)}</span> : null}
            {a.project ? <span className="text-ink-3">{titleOf(a) || detailOf(a) ? ' · ' : ''}<bdi>{a.project.name}</bdi></span> : null}
          </p>
        </div>
        <time className="flex-none text-xs tabular-nums text-ink-3" title={dateTimeText(a.createdAt, clockIn)} dateTime={a.createdAt}>
          {clockIn ? clockText(a.createdAt, clockIn) : relativeTime(a.createdAt)}
        </time>
      </div>
    </li>
  );
}
