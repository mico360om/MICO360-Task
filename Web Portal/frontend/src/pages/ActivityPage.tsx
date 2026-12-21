import { clockText, dateTimeText } from '../lib/i18n/day-words-l10n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { activityApi, type ActivityFilters, type ActivityKind, type ActivityStatusFilter, type ApiActivity } from '../api/activity';
import { projectsApi } from '../api/projects';
import { PageHeader } from '../components/ui/PageHeader';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { Button } from '../components/ui/Button';
import { TaskDrawerContainer } from '../components/TaskDrawerContainer';
import { TaskKeyButton } from '../components/TaskKey';
import { relativeTime } from '../lib/relative-time';
import { FirstStepsActions, FirstStepsIcon, useNoProjectsYet } from '../components/FirstSteps';
import { ActivityBreakdowns } from '../components/activity/ActivityBreakdowns';
import { ActivityCalendar } from '../components/activity/ActivityCalendar';
import { ActivityFigures, FIGURES_GRID } from '../components/activity/ActivityFigures';
import { ActivityFilterBar, KIND_LABELS, type ActivityFilterValues } from '../components/activity/ActivityFilterBar';
import { ActivityTasks } from '../components/activity/ActivityTasks';
import { useDepartmentList } from '../components/departments/DepartmentFilter';
import { projectOption } from '../components/project-option';
import { useMediaQuery } from '../lib/useMediaQuery';
import { periodFromParams } from '../lib/activity-period';
import { departmentQuery, keepKnown, NO_DEPARTMENT } from '../lib/department-filter';
import { todayKey } from '../lib/due-date';
import { rangeDays } from '../lib/report-range';
import { STATUS_ORDER } from '../lib/taskStatus';
import { TOUCH_TALL } from '../lib/touch';
import { ACTIVITY_CHARTS_PREF, ACTIVITY_VIEW_PREF } from '../lib/activity-calendar';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { readUserValue, writeUserValue } from '../lib/user-storage';
import { useAuthStore } from '../stores/auth-store';
import { DENSE_TEXT } from '../lib/density-tokens';
import { ACTION_DOT, ACTION_TONE, ACTION_VERB, PROJECT_LINES, activityDayHeader, detailOf, titleOf } from '../lib/activity-lines';
import { msg, t } from '../lib/i18n';

/** "No created activity" — with only a kind picked, its own empty title. */
const NO_KIND_ACTIVITY: Record<ActivityKind, string> = {
  CREATED: msg('No created activity'),
  MOVED: msg('No moved activity'),
  COMPLETED: msg('No completed activity'),
  ASSIGNED: msg('No assigned activity'),
};
const NO_MATCH = msg('No matching activity');
/** List (every change, newest first), Tasks (each task that changed in the period, 21 Dec 2026) or Calendar (1.22). */
type View = 'list' | 'tasks' | 'calendar';
const VIEWS: { value: View; label: string }[] = [
  { value: 'list', label: msg('List') },
  { value: 'tasks', label: msg('Tasks') },
  { value: 'calendar', label: msg('Calendar') },
];
const viewOf = (saved: string | null): View => VIEWS.find((v) => v.value === saved)?.value ?? 'list';
const STATUSES: ActivityStatusFilter[] = [...STATUS_ORDER, 'OVERDUE'];
/** An id in the address that isn't on its list (another company was picked since) is no filter. */
const listed = (id: string | null, options: { id: string }[] | null) => (id && (!options || options.some((o) => o.id === id)) ? id : '');

export function ActivityPage() {
  // The view, and whether the charts show, are remembered for this person on this browser.
  const userId = useAuthStore((s) => s.user?.id);
  const [view, setViewState] = useState<View>(() => viewOf(readUserValue(useAuthStore.getState().user?.id, ACTIVITY_VIEW_PREF)));
  const setView = (next: View) => {
    setViewState(next);
    writeUserValue(userId, ACTIVITY_VIEW_PREF, next);
  };
  const wide = useMediaQuery('(min-width: 48em)', true);
  const [savedCharts, setSavedCharts] = useState<string | null>(() => readUserValue(useAuthStore.getState().user?.id, ACTIVITY_CHARTS_PREF));
  // On a phone they start folded away: the figures, then the list.
  const charts = savedCharts ? savedCharts === 'shown' : wide;
  const setCharts = (on: boolean) => {
    const next = on ? 'shown' : 'hidden';
    setSavedCharts(next);
    writeUserValue(userId, ACTIVITY_CHARTS_PREF, next);
  };
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  // 1.34.1 (review 7 Dec 2026, row 67 item 1): the list's days are the company's, as the Activity calendar's.
  const timeZone = useCompanyTimeZone();
  const today = todayKey(timeZone);

  // The period and the filters are in the address: a reload or a shared link keeps them.
  const [params, setParams] = useSearchParams();
  // Two changes close together (a chip taken off, then the search's short pause ending) build on each other.
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const setParam = (changes: Record<string, string>) => {
    const next = new URLSearchParams(latest.current);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    latest.current = next;
    setParams(next, { replace: true });
  };
  const { period, range } = periodFromParams(params, today);

  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });
  const peopleQ = useQuery({ queryKey: ['activity', 'people'], queryFn: () => activityApi(apiClient).people() });
  const departmentsQ = useDepartmentList();
  const projects = Array.isArray(projectsQ.data) ? projectsQ.data : null;
  const people = Array.isArray(peopleQ.data) ? peopleQ.data : null;
  const departments = Array.isArray(departmentsQ.data) ? departmentsQ.data : null;
  const asked = (params.get('department') ?? '').split(',').filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)).slice(0, 50);
  const chosen = { ids: asked.filter((id) => id !== NO_DEPARTMENT), none: asked.includes(NO_DEPARTMENT) };
  const kind = (Object.keys(KIND_LABELS) as ActivityKind[]).find((k) => k === params.get('kind')) ?? '';
  const status = STATUSES.find((s) => s === params.get('status')) ?? '';
  const on: ActivityFilterValues = {
    q: (params.get('q') ?? '').trim().slice(0, 200),
    projectId: listed(params.get('project'), projects),
    personId: listed(params.get('person'), people),
    departments: departments ? keepKnown(chosen, new Set(departments.map((d) => d.id))) : chosen,
    kind,
    status,
  };
  const others: Omit<ActivityFilters, 'kind'> = { q: on.q, projectId: on.projectId, userId: on.personId, departmentIds: departmentQuery(on.departments), status };
  const filters: ActivityFilters = { ...others, kind };
  const narrowed = Object.values(others).some(Boolean);
  const filtered = narrowed || !!kind;
  const showAll = () => setParam({ q: '', project: '', person: '', department: '', kind: '', status: '' });
  const widen = rangeDays(range) < 30 ? () => setParam({ period: 'last30', from: '', to: '' }) : undefined;
  /** A figure that is tasks: its filter, in the Tasks view. */
  const showTasks = (changes: Record<string, string> = {}) => {
    if (Object.keys(changes).length) setParam(changes);
    setView('tasks');
  };

  const overviewQ = useQuery({
    queryKey: ['activity', 'summary', range.from, range.to, filters],
    queryFn: () => activityApi(apiClient).summary(range.from, range.to, filters),
    placeholderData: keepPreviousData,
  });
  const overview = overviewQ.data?.figures ? overviewQ.data : null;

  // The list, 50 at a time ("Show older"), over the same days and filters.
  const q = useInfiniteQuery({
    queryKey: ['activity', 'feed', range.from, range.to, filters],
    queryFn: ({ pageParam }) => activityApi(apiClient).feed({ from: range.from, to: range.to, ...filters, before: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: keepPreviousData,
    enabled: view === 'list',
  });
  const groups = useMemo(() => {
    const m = new Map<string, ApiActivity[]>();
    for (const a of (q.data?.pages ?? []).flatMap((p) => p.data)) {
      const h = activityDayHeader(a.createdAt, timeZone);
      (m.get(h) ?? m.set(h, []).get(h)!).push(a);
    }
    return [...m.entries()];
  }, [q.data, timeZone]);

  // Nobody has changed anything (the last year): no figures or filters over an empty page.
  const nothingYet = people?.length === 0 && !filtered && groups.length === 0 && !q.isPending;
  const noProjectsYet = useNoProjectsYet();

  return (
    // The full content width, like the other list pages (owner, 19 Nov: "increase width"); the
    // page frame already caps it at 1680px, and the calendar view gets room for its days.
    <div>
      <PageHeader eyebrow={t('Communication')} title={t('Activity')} subtitle={t('Who did what, across your tasks and projects.')} />

      {nothingYet ? null : (
        <>
          <ActivityFilterBar
            period={period}
            range={range}
            today={today}
            filters={on}
            projects={[...(projects ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'en')).map(projectOption)}
            people={(people ?? []).map((p) => ({ value: p.id, label: p.name }))}
            departments={departments ?? []}
            onChange={setParam}
          />
          <section aria-label={t('Figures for the period')} className={`mb-5 flex flex-col gap-3 transition-opacity ${overviewQ.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={overviewQ.isPlaceholderData || undefined}>
            {overview ? (
              <>
                <ActivityFigures
                  data={overview}
                  range={range}
                  kind={kind}
                  overdueOn={status === 'OVERDUE'}
                  onKind={(k) => setParam({ kind: k })}
                  onTasks={() => showTasks()}
                  onOverdue={() => (status === 'OVERDUE' ? setParam({ status: '' }) : showTasks({ status: 'OVERDUE' }))}
                />
                <button type="button" aria-expanded={charts} onClick={() => setCharts(!charts)} className={`inline-flex min-h-8 items-center gap-1.5 self-start rounded-lg px-1 text-sm font-semibold text-brand hover:underline ${TOUCH_TALL}`}>
                  {charts ? t('Hide trends and breakdowns') : t('Show trends and breakdowns')}
                </button>
                {charts ? (
                  <ActivityBreakdowns
                    data={overview}
                    range={range}
                    kind={kind}
                    status={status}
                    projectId={on.projectId}
                    onKind={(k) => setParam({ kind: k })}
                    onStatus={(s) => (s ? showTasks({ status: s }) : setParam({ status: '' }))}
                    onProject={(id) => setParam({ project: id })}
                  />
                ) : null}
              </>
            ) : overviewQ.isError ? (
              <LoadError what={t('the figures')} onRetry={() => void overviewQ.refetch()} />
            ) : (
              <div className={FIGURES_GRID} aria-hidden="true">
                {Array.from({ length: 7 }).map((_, i) => <div key={i} className="skeleton h-28 rounded-2xl" />)}
              </div>
            )}
          </section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div role="group" aria-label={t('View')} className="inline-flex rounded-xl border border-line bg-surface p-0.5">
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
            {view === 'calendar' ? <p className="text-xs text-ink-2">{t('The calendar has its own dates; the period above is for the figures.')}</p> : null}
          </div>
        </>
      )}

      {nothingYet ? (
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
      ) : view === 'calendar' ? (
        <ActivityCalendar kind={kind} filters={others} renderRow={(a, zone) => <ActivityRow key={a.id} a={a} onOpenTask={setOpenTaskId} clockIn={zone} />} />
      ) : view === 'tasks' ? (
        <ActivityTasks range={range} filters={filters} onOpenTask={setOpenTaskId} onShowAll={showAll} onWiden={widen} />
      ) : q.isPending || (q.isPlaceholderData && groups.length === 0) ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-14 rounded-lg" />)}
        </div>
      ) : q.isError && groups.length === 0 ? (
        <LoadError what={t('activity')} onRetry={() => void q.refetch()} />
      ) : groups.length === 0 && filtered ? (
        // There is activity, just none of these: say that, not "no activity yet".
        <EmptyState
          title={t(kind && !narrowed ? NO_KIND_ACTIVITY[kind] : NO_MATCH)}
          description={t('Choose a longer period, or take the filters off.')}
          action={<Button variant="secondary" size="sm" onClick={showAll}>{t('Show all activity')}</Button>}
        />
      ) : groups.length === 0 ? (
        <EmptyState title={t('No activity in this period')} action={widen ? <Button variant="secondary" size="sm" onClick={widen}>{t('Show the last 30 days')}</Button> : undefined} />
      ) : (
        <div className={`flex flex-col gap-5 transition-opacity ${q.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={q.isPlaceholderData || undefined}>
          {groups.map(([header, items]) => (
            <section key={header}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">{header}</h2>
              <ol className="ms-2 flex flex-col gap-1.5 border-s border-line ps-5 compact:gap-1">
                {items.map((a) => <ActivityRow key={a.id} a={a} onOpenTask={setOpenTaskId} />)}
              </ol>
            </section>
          ))}
          {q.hasNextPage ? (
            <div className="flex flex-col items-center gap-2">
              <Button variant="secondary" size="sm" className={TOUCH_TALL} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                {q.isFetchingNextPage ? t('Loading…') : t('Show older')}
              </Button>
              {q.isFetchNextPageError ? <LoadError what={t('older activity')} /> : null}
            </div>
          ) : null}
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
