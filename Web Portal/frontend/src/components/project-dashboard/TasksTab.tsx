import { useId, useMemo, useState, type ReactNode } from 'react';
import type { ApiTask } from '../../api/tasks';
import { PriorityBadge } from '../ui/PriorityBadge';
import { Avatar } from '../ui/Avatar';
import { taskPhase, upcomingDay, type TaskPhase } from '../../lib/project-dashboard';
import { startsText } from '../../lib/scheduled-start';
import { matchesTaskNumber } from '../../lib/task-number';
import { dueDayText } from '../../lib/i18n/day-words-l10n';
import { EmptyNote, FlagIcon } from './parts';
import { ClientEyeIcon } from '../TaskCard';
import { TOUCH_TALL } from '../../lib/touch';
import { EmptyState } from '../ui/EmptyState';
import { ApprovalChip } from '../approvals/ApprovalChip';
import { WaitingBadge } from '../WaitingBadge';
import { GuestsLine } from '../GuestsLine';
import { RowCategoryChips } from '../RowCategoryChips';
import { GuestCategoryFilterBoxes, type GuestCategoryFilterState } from '../GuestCategoryFilters';
import { EMPTY_GUEST_CATEGORY_FILTERS, guestCategoryFiltersActive, guestsMatchWords, matchesGuestCategory } from '../../lib/guest-category-filter';
import { TaskKey } from '../TaskKey';
import { DENSE_FACE, DENSE_STACK, DENSE_TEXT } from '../../lib/density-tokens';
import type { ApiProject } from '../../api/projects';
import type { ApiColumn } from '../../api/columns';
import { READ_ONLY_NOTICE, type ProjectReadOnly } from '../../lib/project-archive';
import { TaskTable } from '../data-table/TaskTable';
import { VIEW_ICONS, ViewSwitch } from '../data-table/ViewSwitch';
import { useViewChoice } from '../data-table/hooks';
import { OVERDUE_CLASS, STATUS_CLASS, dueTone } from '../../lib/colour-classes';
import { StatusPill } from '../ui/StatusPill';
import { useDensity } from '../../lib/density';
import { ChecklistCount, DescriptionLine, PeopleLine, TagChips } from '../DetailLines';
import { taskRef, useBulkSelection } from '../../lib/bulk-selection';
import { BulkTools } from '../bulk/BulkTools';
import { SelectAllBox, TaskSelectBox } from '../bulk/select-boxes';
import { FieldFilters, activeFieldFilters, type FieldFilterState } from '../task-fields/FieldFilters';
import { fieldColumns, matchesFieldFilters } from '../../lib/task-field-columns';
import { useTaskFieldsOf } from '../../lib/useProjectTaskFields';
import { STARRED_ROW, StarButton } from '../stars/StarButton';
import { NO_STARRED_FILTER, StarredEmpty, StarredFilterButton, type StarredFilterState } from '../stars/StarredFilter';
import { useStars } from '../stars/stars-context';
import { msg, t } from '../../lib/i18n';
import { columnName } from '../../lib/column-words';

export type TaskFilter = 'all' | TaskPhase | 'milestones';

const FILTERS: Array<{ v: TaskFilter; label: string }> = [
  { v: 'all', label: msg('All') },
  { v: 'ongoing', label: msg('Ongoing') },
  { v: 'pending', label: msg('Pending') },
  // Tasks scheduled for the future: waiting for a later start day.
  { v: 'upcoming', label: msg('Upcoming') },
  { v: 'overdue', label: msg('Overdue') },
  { v: 'completed', label: msg('Completed') },
  { v: 'milestones', label: msg('Milestones') },
];

export interface TaskGroup {
  id: string;
  name: string;
  color: string;
  tasks: ApiTask[];
}

/** The list's last group: the tasks waiting for a later start day (tasks scheduled for the future). */
const UPCOMING_GROUP = 'upcoming';

function TaskRow({ task, starLocked = false, statusName, phase, dueText, startsOn, onOpen, selected, onToggleSelect }: { task: ApiTask; starLocked?: boolean; statusName: string; phase: TaskPhase; dueText: string; startsOn?: string | null; onOpen: () => void; selected?: boolean; onToggleSelect?: (shift: boolean) => void }) {
  const assignees = task.assignees ?? [];
  // Detailed (1.23.8, lib/density): the title wraps; its description's first line, tags and everyone on it.
  const density = useDensity();
  const detailed = density === 'detailed';
  const overdue = phase === 'overdue';
  const progress = phase === 'completed' ? 100 : Math.max(0, Math.min(100, task.progress ?? 0));
  // Task dependencies (review, 18 Dec): the row is a button, so its "Waiting on" badge is text it is described by.
  const waitingId = useId();
  const waits = !!task.waitingOn && task.columnCategory !== 'DONE';
  const row = (
    // Compact rows (1.23.0, lib/density): a third less padding, the title a step smaller.
    <button type="button" onClick={onOpen} aria-describedby={waits ? `${waitingId} ${waitingId}-list` : undefined} className={`flex w-full min-w-0 flex-col gap-1.5 py-2.5 text-start transition-colors compact:py-1.5 hover:bg-ground/60 sm:flex-row sm:items-center sm:gap-3 ${onToggleSelect ? 'pe-4 ps-1' : 'px-4'}`}>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {/* At least 4rem so the titles line up; a longer number (MICO360-10) widens it, never breaks. */}
        <span className="flex min-w-16 flex-none"><TaskKey value={task.key} dense="compact" /></span>
        {task.isMilestone ? <span className="text-brand" role="img" aria-label={t('Milestone')} title={t('Milestone')}><FlagIcon /></span> : null}
        {task.clientVisible ? <span className="text-info" role="img" aria-label={t('Visible to client')} title={t('Visible to client')}><ClientEyeIcon size={13} /></span> : null}
        <span className="flex min-w-0 flex-1 flex-col">
          {/* 1.24: its categories beside the title (Detailed: every one, on a line under it). */}
          <span className={`flex min-w-0 items-center gap-x-2 gap-y-0.5 ${detailed ? 'flex-wrap' : 'max-sm:flex-wrap'}`}>
            <span dir="auto" className={`min-w-0 ${detailed ? 'break-words' : 'flex-1 truncate'} text-start text-sm font-medium ${DENSE_TEXT} ${phase === 'completed' ? 'text-ink-2' : 'text-ink'}`}>{task.title}</span>
            <RowCategoryChips categories={task.categories} density={density} />
          </span>
          {detailed ? <DescriptionLine description={task.description} as="span" /> : null}
          <GuestsLine guests={task.guests} summary={task.externalSummary} />
          {detailed ? <TagChips tags={task.tags} className="mt-0.5" /> : null}
          {detailed && assignees.length > 0 ? <PeopleLine people={assignees} className="mt-0.5" as="span" /> : null}
          {detailed ? <ChecklistCount counts={task.counts} className="mt-0.5" /> : null}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2 ps-[4.5rem] sm:flex-nowrap sm:ps-0">
        <StatusPill category={task.columnCategory} label={statusName} />
        {startsOn ? <span className="inline-flex flex-none items-center rounded-md bg-info-soft px-1.5 py-0.5 text-[11px] font-semibold text-info">{startsOn}</span> : null}
        {task.approvalRequestedAt ? <ApprovalChip /> : null}
        {waits ? <WaitingBadge taskId={task.id} count={task.waitingOn!} describedId={waitingId} /> : null}
        <PriorityBadge priority={task.priority} />
        <span className="flex w-20 items-center gap-1.5" title={t('{pct}% done', { pct: progress })}>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ground" aria-hidden="true">
            <span className={`block h-full rounded-full ${phase === 'completed' ? STATUS_CLASS.DONE.dot : 'bg-brand'}`} style={{ width: `${progress}%` }} />
          </span>
          <span className="w-8 text-end text-[11px] tabular-nums text-ink-2">{progress}%</span>
        </span>
        {assignees.length ? (
          <span className={`flex items-center -space-x-1.5 rtl:space-x-reverse ${DENSE_STACK}`} title={assignees.map((a) => a.name).join(t(', ', undefined, 'list'))}>
            {assignees.slice(0, 3).map((a) => <Avatar key={a.id} name={a.name} src={a.avatarUrl} size="sm" dense />)}
            {assignees.length > 3 ? <span className={`grid h-6 w-6 place-items-center rounded-full border border-line bg-ground text-[10px] font-semibold text-ink-2 ${DENSE_FACE}`}>+{assignees.length - 3}</span> : null}
          </span>
        ) : (
          <span className="text-xs text-ink-3">{t('Unassigned')}</span>
        )}
        {/* Wide enough for "Overdue · Oct 27, 2026" on one line, so every row is the same height. */}
        <span className={`w-24 flex-none text-xs tabular-nums sm:text-end lg:w-40 lg:whitespace-nowrap ${dueTone({ late: overdue })}`}>
          {overdue ? t('Overdue · {day}', { day: dueText || t('No due date') }) : dueText || t('No due date')}
        </span>
      </span>
    </button>
  );
  const stars = useStars();
  // Bulk changes: the row's box sits beside its button (never inside it) — and so does its star.
  return onToggleSelect || stars ? (
    <div className={`flex items-start sm:items-center ${selected ? 'bg-brand/5' : ''} ${stars?.has('task', task.id) ? STARRED_ROW : ''}`}>
      {onToggleSelect ? <TaskSelectBox task={task} checked={!!selected} onChange={onToggleSelect} className="ms-2 mt-1.5 sm:mt-0" /> : null}
      {stars ? <StarButton kind="task" id={task.id} name={t('{key}: {title}', { key: task.key, title: task.title })} locked={starLocked} className="ms-1.5 mt-1.5 phone:me-1 sm:mt-0" /> : null}
      {row}
    </div>
  ) : (
    row
  );
}

const VIEWS = [
  { value: 'list' as const, label: msg('List'), icon: VIEW_ICONS.list },
  { value: 'table' as const, label: msg('Table'), icon: VIEW_ICONS.table },
];

/**
 * Every task of the project by status column, narrowed to ongoing, pending, overdue, completed
 * or milestone tasks, or by words (its title, key or a guest's name or company) — with priority,
 * people, categories, guests, progress and due date on each. 1.23.0: shown as that list or as a table
 * (List | Table, remembered for the person), the table changed in place. 1.24: and by guest, guest
 * company or category.
 */
export function TasksTab({
  groups,
  today,
  timeZone,
  loading,
  filter,
  onFilter,
  onOpen,
  canAdd = false,
  project,
  columns,
  readOnly = null,
  starred = NO_STARRED_FILTER,
}: {
  groups: TaskGroup[];
  today: string;
  timeZone: string;
  loading: boolean;
  filter: TaskFilter;
  onFilter: (f: TaskFilter) => void;
  /** Open a task; `ids`: the tasks shown, in order — J and K step through them (keyboard shortcuts, Dec 2026). */
  onOpen: (taskId: string, ids: string[]) => void;
  /** s137: the project takes new work: the empty tab points to the top bar's New task (it has no button of its own). */
  canAdd?: boolean;
  /** The project and its columns, for the Table view (without them there is only the list). */
  project?: ApiProject;
  columns?: ApiColumn[];
  /** Archived or completed: the table is to look at. */
  readOnly?: ProjectReadOnly | null;
  /** The page's "Starred" filter (useStarredFilter); none: no filter button. */
  starred?: StarredFilterState;
}) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<GuestCategoryFilterState>(EMPTY_GUEST_CATEGORY_FILTERS);
  const [chosenView, setView] = useViewChoice('project-tasks.view', ['list', 'table'] as const, 'list');
  const view = project && columns ? chosenView : 'list';
  const all = useMemo(() => groups.flatMap((g) => g.tasks), [groups]);
  // Custom task fields (15 Dec 2026): a filter per field of the project.
  const [fieldFilter, setFieldFilter] = useState<FieldFilterState>({});
  const fieldsByProject = useTaskFieldsOf(useMemo(() => [...new Set(all.map((t) => t.projectId))], [all]));
  const fieldCols = useMemo(() => fieldColumns(fieldsByProject), [fieldsByProject]);
  const fieldAsk = activeFieldFilters(fieldFilter);
  // Starred items: only the tasks this person starred (the page keeps it in its address), under every other filter (the chips count them too).
  const { ids: starredIds } = starred;
  const counted = useMemo(() => (starredIds ? all.filter((t) => starredIds.has(t.id)) : all), [all, starredIds]);
  const counts = useMemo(() => {
    const c: Record<TaskFilter, number> = { all: counted.length, ongoing: 0, pending: 0, upcoming: 0, overdue: 0, completed: 0, milestones: 0 };
    for (const t of counted) {
      c[taskPhase(t, today, timeZone)] += 1;
      if (t.isMilestone) c.milestones += 1;
    }
    return c;
  }, [counted, today, timeZone]);
  const words = q.trim().toLocaleLowerCase('en');
  const matches = (t: ApiTask) =>
    (filter === 'all' || (filter === 'milestones' ? !!t.isMilestone : taskPhase(t, today, timeZone) === filter)) &&
    (!words || t.title.toLocaleLowerCase('en').includes(words) || t.key.toLocaleLowerCase('en').includes(words) || guestsMatchWords(t, words) || matchesTaskNumber(words, t.key, t.formerKeys)) &&
    matchesGuestCategory(t, picked) &&
    matchesFieldFilters(t, fieldCols, fieldAsk);
  const keep = (t: ApiTask) => starred.passes(t.id) && matches(t);
  // Tasks scheduled for the future: the waiting ones leave their columns for a last "Upcoming" group,
  // soonest start first (each row keeps its column's name).
  const columnOf = new Map(groups.flatMap((g) => g.tasks.map((t) => [t.id, g.name] as const)));
  const waiting = (t: ApiTask) => upcomingDay(t, today) !== null;
  const upcoming = all.filter((t) => waiting(t) && keep(t)).sort((a, b) => upcomingDay(a, today)!.localeCompare(upcomingDay(b, today)!, 'en'));
  const shown = [
    ...groups.map((g) => ({ ...g, tasks: g.tasks.filter((t) => !waiting(t) && keep(t)) })),
    { id: UPCOMING_GROUP, name: t('Upcoming'), color: '', tasks: upcoming },
  ].filter((g) => g.tasks.length > 0);
  // Bulk changes (owner, 10 Nov): ticked tasks stay ticked through the chips, words and filters.
  // A project that takes no changes (archived or completed) has no boxes.
  const sel = useBulkSelection(project?.id);
  const selecting = Boolean(project) && !readOnly;
  const shownTasks = shown.flatMap((g) => g.tasks);
  const shownIds = shownTasks.map((t) => t.id);
  const shownRefs = shownTasks.map(taskRef);
  const allState = sel.allState(shownIds);
  /** Nothing is left because none of the tasks the other filters keep is starred. */
  const noneStarred = starred.on && shownTasks.length === 0 && (starred.waiting || starred.failed || all.some(matches));
  const narrowed = starred.on || filter !== 'all' || Boolean(words) || guestCategoryFiltersActive(picked) > 0 || Object.keys(fieldAsk).length > 0;

  // The bulk bar and a change's summary stay put whatever the tab shows: a change that empties the
  // project (all of it moved, archived or deleted) keeps its summary and Undo.
  const tools = selecting && project ? <BulkTools selection={sel} visibleIds={shownIds} projects={[project]} assignedOf={(id) => all.find((t) => t.id === id)?.assignees} merge /> : null;
  let body: ReactNode;
  if (loading) body = <div className="skeleton h-40 rounded-xl" role="status" aria-label={t('Loading tasks')} />;
  else if (all.length === 0) {
    body = (
      <EmptyState
        title={t('No tasks in this project yet')}
        description={
          canAdd
            ? t('Tasks are the work to be done: each has its people, a due date and a place on the board. Add one with New task at the top of the page.')
            : t('Tasks are the work to be done: each has its people, a due date and a place on the board.')
        }
      />
    );
  } else body = (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label={t('Show tasks')} className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-ground p-1">
          {FILTERS.map((f) => (
            <button
              key={f.v}
              type="button"
              aria-pressed={filter === f.v}
              onClick={() => onFilter(f.v)}
              // flex-none: on a phone the chips keep their words whole and the group scrolls sideways
              // (shrunk to their 44px touch minimum, the words ran into each other).
              className={`flex-none whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${TOUCH_TALL} touch-wide:!min-w-11 ${filter === f.v ? 'bg-surface text-ink shadow-soft' : 'text-ink-2 hover:text-ink'} ${f.v === 'overdue' && counts.overdue ? OVERDUE_CLASS.text : ''}`}
            >
              {t(f.label)} <span className="tabular-nums text-ink-3">{counts[f.v]}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label className="relative min-w-0 flex-1 sm:w-60 sm:flex-none">
            <span className="sr-only">{t('Find a task')}</span>
            <input type="search" data-page-search dir="auto" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Find a task…')} className="h-9 touch-wide:h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
          </label>
          {project && columns ? <ViewSwitch label={t('Show tasks as')} value={view} onChange={setView} options={VIEWS.map((o) => ({ ...o, label: t(o.label) }))} /> : null}
        </div>
      </div>
      {/* 1.24: Guest, Guest company and Category — each only when the project's tasks give it a choice. */}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {starred === NO_STARRED_FILTER ? null : <StarredFilterButton filter={starred} />}
        <GuestCategoryFilterBoxes rows={all} value={picked} onChange={setPicked} box="min-w-0 max-sm:flex-[1_1_calc(50%-0.25rem)] sm:w-48" />
        <FieldFilters columns={fieldCols} value={fieldFilter} onChange={setFieldFilter} />
        {guestCategoryFiltersActive(picked) > 0 || starred.on ? (
          <button
            type="button"
            onClick={() => {
              setPicked(EMPTY_GUEST_CATEGORY_FILTERS);
              if (starred.on) starred.setOn(false);
            }}
            className={`rounded-lg px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-ground hover:text-ink ${TOUCH_TALL}`}>
            {t('Clear')}
          </button>
        ) : null}
      </div>
      {selecting && shownTasks.length > 0 ? (
        <label className={`flex w-fit items-center gap-1.5 text-xs font-medium text-ink-2 ${TOUCH_TALL}`}>
          <SelectAllBox state={allState} onChange={() => (allState === 'all' ? sel.deselect(shownIds) : sel.selectAll(shownRefs))} />
          {narrowed ? t('Select all {count} matching', { count: shownTasks.length }) : t('Select all {count}', { count: shownTasks.length })}
        </label>
      ) : null}
      {view === 'table' && project && columns && readOnly ? (
        // An archived or completed project's table is there to look at, and says why (the board's notice).
        <p role="status" data-read-only={readOnly} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-2">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-ink-3">
            <rect x="3" y="4" width="18" height="5" rx="1" />
            <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
          </svg>
          <span>{READ_ONLY_NOTICE[readOnly]}</span>
        </p>
      ) : null}
      {noneStarred ? (
        <StarredEmpty kind="task" filter={starred} />
      ) : view === 'table' && project && columns ? (
        // The tab's phase chips and words apply; the rows as the list has them, column by column.
        <TaskTable
          page="project-tasks"
          label={t('Tasks of {name}', { name: project.name })}
          tasks={shown.flatMap((g) => g.tasks)}
          projects={[project]}
          columns={columns}
          readOnly={readOnly}
          onOpen={(id, ids) => onOpen(id, ids)}
          empty={<EmptyNote>{t('No tasks match.')}</EmptyNote>}
          // (Its "Select all" is the tab's own, above.)
          selection={selecting ? { selected: sel.selected, onToggle: (t, { shift, order }) => sel.toggle(taskRef(t), { shift, order: order.map(taskRef) }) } : undefined}
        />
      ) : shown.length === 0 ? (
        <EmptyNote>{t('No tasks match.')}</EmptyNote>
      ) : (
        shown.map((g) => (
          <section key={g.id} aria-label={t('{name}, {count}', { name: g.name, count: g.tasks.length })}>
            <div className="mb-2 flex flex-wrap items-center gap-2 px-1">
              {g.id === UPCOMING_GROUP ? (
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-info">
                  <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
                </svg>
              ) : (
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} aria-hidden />
              )}
              <h2 dir="auto" className="text-sm font-bold text-ink">{g.name}</h2>
              <span className="rounded-full bg-ground px-2 text-xs font-semibold text-ink-2">{g.tasks.length}</span>
              {g.id === UPCOMING_GROUP ? <span className="text-xs text-ink-2">{t('Scheduled to start later — each joins the list on its start day.')}</span> : null}
            </div>
            <div className="card divide-y divide-line overflow-hidden">
              {g.tasks.map((t) => {
                const startsOn = upcomingDay(t, today);
                return (
                  <TaskRow
                    key={t.id}
                    task={t}
                    starLocked={readOnly === 'archived'}
                    statusName={columnName(columnOf.get(t.id) ?? g.name)}
                    phase={taskPhase(t, today, timeZone)}
                    dueText={dueDayText(t.dueDate, timeZone)}
                    startsOn={startsOn ? startsText(startsOn, today) : null}
                    onOpen={() => onOpen(t.id, shownIds)}
                    selected={sel.has(t.id)}
                    onToggleSelect={selecting ? (shift) => sel.toggle(taskRef(t), { shift, order: shownRefs }) : undefined}
                  />
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
  return (
    <>
      {body}
      {tools}
    </>
  );
}
