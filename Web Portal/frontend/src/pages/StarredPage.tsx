import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { STARRED_KEY, starredApi, type StarKind, type StarredProject, type StarredTask } from '../api/starred';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { Button } from '../components/ui/Button';
import { StatusPill } from '../components/ui/StatusPill';
import { PriorityBadge } from '../components/ui/PriorityBadge';
import { Avatar } from '../components/ui/Avatar';
import { ProjectAvatar } from '../components/ProjectAvatar';
import { TaskKey } from '../components/TaskKey';
import { StarButton, StarIcon, StarredEdge } from '../components/stars/StarButton';
import { useStars } from '../components/stars/stars-context';
import { STATUS_LABEL } from '../lib/management';
import { useOpenTask } from '../lib/useOpenTask';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { isOverdue } from '../lib/due-date';
import { dueDayText } from '../lib/i18n/day-words-l10n';
import { columnName } from '../lib/column-words';
import { dueTone } from '../lib/colour-classes';
import { TOUCH_TALL } from '../lib/touch';
import { msg, plural, t } from '../lib/i18n';
import { CARD_GRID, KEY_COLUMN_WIDE, SEARCH_WIDTH, WIDE_LIST } from '../lib/wide-row';
import { Badge, type BadgeTone } from '../components/ui/Badge';

const api = starredApi(apiClient);
const TABS: { value: StarKind; param: string; label: string }[] = [
  { value: 'project', param: 'projects', label: msg('Projects') },
  { value: 'task', param: 'tasks', label: msg('Tasks') },
];
const PANEL = 'starred-panel';
const tabId = (kind: StarKind) => `starred-tab-${kind}`;

/**
 * Starred items (21 Dec 2026): the projects and tasks this person starred, newest star first — each opened from
 * here, and taken off with its star (Undo for a moment). Only what they can open shows and counts.
 */
export function StarredPage() {
  const [params, setParams] = useSearchParams();
  const stars = useStars();
  const asked = TABS.find((x) => x.param === params.get('tab'))?.value ?? null;
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  // Opened from the menu with only tasks starred: the Tasks tab, not an empty Projects one.
  const [first, setFirst] = useState<StarKind>('project');
  const kind = asked ?? first;
  const listQ = useInfiniteQuery({
    queryKey: [...STARRED_KEY, 'list', kind, q],
    queryFn: ({ pageParam }) => api.list({ type: kind, ...(q ? { q } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const page = listQ.data?.pages[0];
  const counts = page?.counts ?? null;
  const settled = useRef(false);
  useEffect(() => {
    if (!counts || settled.current) return;
    settled.current = true;
    if (!asked && counts.projects === 0 && counts.tasks > 0) setFirst('task');
  }, [counts, asked]);

  // A star just taken off leaves at once (and comes back if that couldn't be saved).
  const items = (listQ.data?.pages.flatMap((p) => p.items) ?? []).filter((x) => !stars?.ready || stars.has(x.kind, x.id));
  const [undo, setUndo] = useState<{ kind: StarKind; id: string; name: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(timer);
  }, [undo]);

  const choose = (next: StarKind) => {
    setUndo(null);
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.set('tab', TABS.find((x) => x.value === next)!.param);
        return p;
      },
      { replace: true },
    );
  };
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next: StarKind = e.key === 'Home' ? 'project' : e.key === 'End' ? 'task' : kind === 'project' ? 'task' : 'project';
    choose(next);
    document.getElementById(tabId(next))?.focus();
  }

  const otherCompanies = page?.otherCompanies ?? 0;
  const taskIds = items.filter((x) => x.kind === 'task').map((x) => x.id);

  return (
    <div data-starred-page className="flex w-full flex-col">
      <PageHeader eyebrow={t('Workspace')} title={t('Starred')} subtitle={t('The projects and tasks you starred, the newest star first. Only you see them.')} />

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="tablist" aria-label={t('Starred')} onKeyDown={onTabKey} className="flex gap-2">
          {TABS.map((tab) => {
            const selected = tab.value === kind;
            return (
              <button
                key={tab.value}
                id={tabId(tab.value)}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={PANEL}
                tabIndex={selected ? 0 : -1}
                onClick={() => choose(tab.value)}
                className={`inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition-colors touch-wide:h-11 ${
                  selected ? 'border-transparent bg-brand-gradient text-white shadow-sm' : 'border-line bg-surface text-ink-2 hover:border-brand/30 hover:text-ink'
                }`}
              >
                {t(tab.label)}{' '}
                <span data-testid={`starred-count-${tab.param}`} className={`min-w-[1.5rem] rounded-full px-1.5 text-center text-xs tabular-nums ${selected ? 'bg-black/20 text-white' : 'bg-ground text-ink-2'}`}>
                  {counts ? (tab.value === 'project' ? counts.projects : counts.tasks) : '–'}
                </span>
              </button>
            );
          })}
        </div>
        <input
          type="search"
          data-page-search
          aria-label={t('Search what you starred')}
          dir="auto"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={kind === 'task' ? t('Search by task number, title or project') : t('Search by project name or code')}
          className={`${SEARCH_WIDTH} h-10 rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:h-11`}
        />
      </div>

      {/* (Not when the star is back: it couldn't be taken off, and the page says why.) */}
      {undo && !stars?.has(undo.kind, undo.id) ? (
        <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-soft">
          <span className="min-w-0">
            {t('Star removed:')} <bdi className="font-medium [overflow-wrap:anywhere]">{undo.name}</bdi>
          </span>
          <button
            type="button"
            onClick={() => {
              stars?.set(undo.kind, undo.id, true);
              setUndo(null);
            }}
            className={`flex-none font-semibold text-brand underline ${TOUCH_TALL}`}
          >
            {t('Undo')}
          </button>
        </div>
      ) : null}

      <div id={PANEL} role="tabpanel" aria-labelledby={tabId(kind)}>
        {listQ.isError && !listQ.data ? (
          <LoadError what={t('your stars')} onRetry={() => void listQ.refetch()} />
        ) : listQ.isPending ? (
          <div className="flex flex-col gap-3" aria-busy="true" aria-label={t('Loading your stars…')}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          q ? (
            <EmptyState title={t('Nothing you starred matches')} description={t('Try other words, or clear the search.')} action={<Button variant="secondary" onClick={() => setText('')}>{t('Clear the search')}</Button>} />
          ) : kind === 'project' ? (
            <EmptyState icon={<StarIcon size={24} />} title={t('No starred projects yet')} description={t('Press the star on a project to keep it here. Only you see your stars.')} action={<Link to="/projects" className={`inline-flex items-center font-semibold text-brand underline ${TOUCH_TALL}`}>{t('Open Projects')}</Link>} />
          ) : (
            <EmptyState icon={<StarIcon size={24} />} title={t('No starred tasks yet')} description={t('Press the star on a task to keep it here, whoever it is assigned to. Only you see your stars.')} action={<Link to="/my-tasks" className={`inline-flex items-center font-semibold text-brand underline ${TOUCH_TALL}`}>{t('Open My Tasks')}</Link>} />
          )
        ) : kind === 'project' ? (
          <ul className={CARD_GRID}>
            {items.map((x) => (x.kind === 'project' ? <ProjectItem key={x.id} p={x} onRemoved={() => setUndo({ kind: 'project', id: x.id, name: x.name })} /> : null))}
          </ul>
        ) : (
          <ul className={`card divide-y divide-line overflow-hidden ${WIDE_LIST}`}>
            {items.map((x) => (x.kind === 'task' ? <TaskItem key={x.id} task={x} ids={taskIds} onRemoved={() => setUndo({ kind: 'task', id: x.id, name: `${x.key} ${x.title}` })} /> : null))}
          </ul>
        )}
        {listQ.hasNextPage ? (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" size="sm" className={TOUCH_TALL} disabled={listQ.isFetchingNextPage} onClick={() => void listQ.fetchNextPage()}>
              {listQ.isFetchingNextPage ? t('Loading…') : t('Load more')}
            </Button>
          </div>
        ) : null}
        {otherCompanies > 0 ? <p className="mt-3 text-xs text-ink-2">{plural(otherCompanies, { one: '{count} more in other companies', other: '{count} more in other companies' })}</p> : null}
      </div>
    </div>
  );
}

/** A project's status as a pill: running in green, paused in amber, planned in blue, the rest quiet. */
const PROJECT_TONE: Record<string, BadgeTone> = { ACTIVE: 'success', ON_HOLD: 'warning', PLANNING: 'info' };

/**
 * A starred project: its picture and name (a link over the card), its status and open tasks, and its star. Redesign
 * (24 Dec 2026): the cards share the width of the page, and a card that got wide puts its facts beside the name.
 */
function ProjectItem({ p, onRemoved }: { p: StarredProject; onRemoved: () => void }) {
  return (
    <li data-starred-item={p.id} className={`relative rounded-2xl border border-line bg-surface shadow-card transition-shadow hover:shadow-lift ${WIDE_LIST}`}>
      <StarredEdge kind="project" id={p.id} className="rounded-2xl" />
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 p-4 [@container(min-width:44rem)]:grid-cols-[auto_minmax(0,1fr)_auto_auto] [@container(min-width:44rem)]:gap-x-4">
        <ProjectAvatar project={p} size="lg" />
        <div className="min-w-0">
          <Link to={`/projects/${p.id}`} className="line-clamp-2 text-start font-display text-base font-bold text-ink outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl after:content-[''] hover:text-brand focus-visible:after:ring-2 focus-visible:after:ring-brand/60">
            <bdi>{p.name}</bdi>
          </Link>
          <p className="mt-0.5 font-mono text-xs text-ink-2">{p.code}</p>
        </div>
        <p className="col-span-full row-start-2 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-sm text-ink-2 [@container(min-width:44rem)]:col-span-1 [@container(min-width:44rem)]:col-start-3 [@container(min-width:44rem)]:row-start-1 [@container(min-width:44rem)]:mt-0 [@container(min-width:44rem)]:border-t-0 [@container(min-width:44rem)]:pt-0">
          <Badge tone={PROJECT_TONE[p.status] ?? 'neutral'}>{t(STATUS_LABEL[p.status as keyof typeof STATUS_LABEL] ?? p.status)}</Badge>
          <span className="tabular-nums">{plural(p.openTasks, { one: '{count} open task', other: '{count} open tasks' })}</span>
        </p>
        <StarButton kind="project" id={p.id} name={p.name} locked={p.locked} onChange={(on) => (on ? undefined : onRemoved())} className="relative z-10 col-start-3 row-start-1 [@container(min-width:44rem)]:col-start-4" />
      </div>
    </li>
  );
}

/** A starred task: its star, number and title (opens it in the task panel), project, status, priority, due and people. */
function TaskItem({ task, ids, onRemoved }: { task: StarredTask; ids: string[]; onRemoved: () => void }) {
  const openTask = useOpenTask();
  const timeZone = useCompanyTimeZone();
  const late = !task.done && isOverdue(task.dueDate, timeZone);
  const due = dueDayText(task.dueDate, timeZone);
  return (
    <li data-starred-item={task.id} className="relative flex items-start gap-2 px-3 py-2.5 transition-colors hover:bg-ground/60 [@container(min-width:60rem)]:items-center">
      <StarButton kind="task" id={task.id} name={t('{key}: {title}', { key: task.key, title: task.title })} locked={task.locked} onChange={(on) => (on ? undefined : onRemoved())} className="relative z-10 phone:me-1" />
      {/* Wide: the number, the title, then its facts in columns that share the width (lib/wide-row). */}
      <div className="flex min-w-0 flex-1 flex-col gap-1 [@container(min-width:60rem)]:flex-row [@container(min-width:60rem)]:items-center [@container(min-width:60rem)]:gap-4">
        <span className="flex min-w-0 items-center gap-2 [@container(min-width:60rem)]:flex-[4_1_0]">
          <span className={KEY_COLUMN_WIDE}><TaskKey value={task.key} dense="compact" /></span>
          <button type="button" dir="auto" title={task.title} onClick={() => openTask(task.id, ids)} className={`min-w-0 truncate text-start text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand/60 ${task.done ? 'text-ink-2' : 'text-ink'}`}>
            {task.title}
          </button>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2 [@container(min-width:60rem)]:grid [@container(min-width:60rem)]:flex-[5_1_0] [@container(min-width:60rem)]:grid-cols-[minmax(0,1fr)_7.5rem_7rem_8.5rem_5rem]">
          <span className="flex min-w-0 max-w-full items-center gap-1.5">
            <ProjectAvatar project={task.project} size="xs" />
            <span dir="auto" title={task.project.name} className="truncate">{task.project.name}</span>
          </span>
          <span className="min-w-0 max-w-full"><StatusPill category={task.status.category} label={columnName(task.status.name)} /></span>
          <span className="whitespace-nowrap"><PriorityBadge priority={task.priority} /></span>
          <span className={`whitespace-nowrap tabular-nums ${dueTone({ late })}`}>{late ? t('Overdue · {day}', { day: due }) : due || t('No due date')}</span>
          {task.assignees.length ? (
            <span className="flex items-center -space-x-1.5 rtl:space-x-reverse" title={task.assignees.map((a) => a.name).join(t(', ', undefined, 'list'))}>
              {task.assignees.slice(0, 3).map((a) => <Avatar key={a.id} name={a.name} src={a.avatarUrl} size="sm" dense />)}
              {task.assignees.length > 3 ? <span className="grid h-6 min-w-6 place-items-center rounded-full border border-line bg-ground px-1 text-[10px] font-semibold text-ink-2">+{task.assignees.length - 3}</span> : null}
            </span>
          ) : <span className="text-ink-3">{t('Unassigned')}</span>}
        </span>
      </div>
    </li>
  );
}
