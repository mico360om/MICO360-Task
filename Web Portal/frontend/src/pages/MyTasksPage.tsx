import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { tasksApi, type ApiTask, type Priority } from '../api/tasks';
import { readRemembered, writeRemembered } from '../lib/remembered-list';
import { useProjectsWithAll } from '../lib/useProjectsWith';
import { useOpenTask } from '../lib/useOpenTask';
import { SavedViewsBar } from '../components/SavedViewsBar';
import { BulkTools } from '../components/bulk/BulkTools';
import { PageHeader } from '../components/ui/PageHeader';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { pagePdfApi } from '../api/page-pdfs';
import { chosenWords, guestCategoryWords } from '../lib/page-pdf-words';
import { EmptyState } from '../components/ui/EmptyState';
import { Button, buttonClass } from '../components/ui/Button';
import { Link } from 'react-router-dom';
import { FirstStepsActions, FirstStepsIcon, useNoProjectsYet } from '../components/FirstSteps';
import { Avatar } from '../components/ui/Avatar';
import { PriorityBadge } from '../components/ui/PriorityBadge';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { GuestsLine } from '../components/GuestsLine';
import { CategoryChips } from '../components/CategoryChip';
import { RowCategoryChips } from '../components/RowCategoryChips';
import { GuestCategoryFilterBoxes, type GuestCategoryFilterState } from '../components/GuestCategoryFilters';
import { EMPTY_GUEST_CATEGORY_FILTERS, guestCategoryFiltersActive, matchesGuestCategory } from '../lib/guest-category-filter';
import { statusMeta, STATUS_ORDER } from '../lib/taskStatus';
import { taskRef, useBulkSelection, type SelRef } from '../lib/bulk-selection';
import { SelectAllBox, TaskSelectBox } from '../components/bulk/select-boxes';
import { OPEN_STATUS, URGENT_AND_UP, type TaskFilters } from '../lib/savedViews';
import { dueDayKey, shiftDayKey, todayKey as companyTodayKey } from '../lib/due-date';
import { isTaskDone } from '../lib/due-display';
import { formatDueDay } from '../lib/i18n/day-words-l10n';
import { startsText, waitingDay } from '../lib/scheduled-start';
import { useCompanyTimeZone } from '../lib/company-clock';
import { readUserValue, writeUserValue } from '../lib/user-storage';
import { useAuthStore } from '../stores/auth-store';
import { LoadError } from '../components/ui/LoadError';
import { InspectionChip } from '../components/inspections/inspection-ui';
import { ApprovalChip } from '../components/approvals/ApprovalChip';
import { WaitingBadge } from '../components/WaitingBadge';
import { ToApproveSection, useApprovals } from '../components/approvals/ToApproveSection';
import { MyChecklistItems, useMyChecklistItems } from '../components/checklists/MyChecklistItems';
import { useRememberedHeight } from '../lib/useRememberedHeight';
import { ProjectAvatar, type ProjectLook } from '../components/ProjectAvatar';
import { TaskKey } from '../components/TaskKey';
import { projectOption } from '../components/project-option';
import { useCurrentProject } from '../components/CurrentProject';
import { TOUCH_TALL } from '../lib/touch';
import { DENSE_FACE, DENSE_STACK, DENSE_TEXT } from '../lib/density-tokens';
import { DensityButton } from '../components/DensityButton';
import { useMediaQuery } from '../lib/useMediaQuery';
import { TaskTable } from '../components/data-table/TaskTable';
import { useTableMemory } from '../components/data-table/hooks';
import { sortRows, type SortValue } from '../lib/data-table';
import { firstGuestLabel, myTasksSort, myTasksSortLabel, myTasksSortValue } from '../lib/task-table';
import { StatusPill as SchemeStatusPill } from '../components/ui/StatusPill';
import { OVERDUE_CLASS, STATUS_CLASS, dueTone } from '../lib/colour-classes';
import { useDensity } from '../lib/density';
import { ChecklistCount, DescriptionLine, PeopleLine, TagChips } from '../components/DetailLines';
import { FieldFilters, activeFieldFilters, type FieldFilterState } from '../components/task-fields/FieldFilters';
import { fieldColumns, matchesFieldFilters } from '../lib/task-field-columns';
import { useTaskFieldsOf } from '../lib/useProjectTaskFields';
import { isPhone } from '../lib/phone';
import { isProjectArchived } from '../lib/project-archive';
import { STARRED_ROW, StarButton, StarredEdge } from '../components/stars/StarButton';
import { StarredEmpty, StarredFilterButton, useStarredFilter } from '../components/stars/StarredFilter';
import { useIsStarred } from '../components/stars/stars-context';
import { msg, plural, t as tx } from '../lib/i18n';

const CheckIcon = (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
  </svg>
);

/** Where My Tasks' status choice is kept for the person (Open on a first visit). */
const STATUS_PREF = 'mytasks.status';
/** Speed check (18 Dec 2026, item 7): rows drawn at a time ("Show more" adds as many). */
const PAGE = 50;

const P_RANK: Record<Priority, number> = { SUPER_URGENT: -1, URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

type View = 'grid' | 'list' | 'table';
const VIEWS: readonly View[] = ['grid', 'list', 'table'];
/** 'due', 'priority', 'progress', 'title' — and (1.23.0) a table header's: 'title:desc', 'status'… (lib/task-table). */
type Sort = string;
const SORT_OPTIONS = [
  { value: 'due', label: msg('Due date') },
  { value: 'priority', label: msg('Priority') },
  { value: 'progress', label: msg('Progress') },
  { value: 'title', label: msg('Title (A–Z)') },
];
const DUE_OPTIONS = [
  { value: '', label: msg('Any due date') },
  { value: 'overdue', label: msg('Overdue') },
  { value: 'today', label: msg('Due today') },
  { value: 'week', label: msg('Next 7 days') },
  { value: 'none', label: msg('No due date') },
  // Tasks scheduled for the future: waiting for a later start day.
  { value: 'upcoming', label: msg('Upcoming (starts later)') },
];
/**
 * Arabic version: a menu's fixed words in the language in force, for the screen. The lists themselves stay English
 * (the PDF's filter words are made from them — PDFs are translated in their own stage). `fixed`: how many options
 * from the start are fixed words (the rest are names people typed, never translated).
 */
const shownOptions = (options: { value: string; label: string }[], fixed = options.length) => options.map((o, i) => (i < fixed ? { ...o, label: tx(o.label) } : o));

interface Enriched {
  task: ApiTask;
  cat: string;
  done: boolean;
  overdue: boolean;
  dueToday: boolean;
  /** 1.23.8: due tomorrow (amber with today, in words). */
  dueTomorrow: boolean;
  dueKey: string | null;
  /** The due date's calendar day, formatted (e.g. "Sep 30"). */
  dueLabel: string;
  projectName: string | null;
  project: ProjectLook | null;
  /** Tasks scheduled for the future: the day it waits for (on a later day's board), else null — under "Upcoming". */
  waits: string | null;
  /** Starred items: its star can be seen, not changed (an archived project). */
  starLocked: boolean;
}

/** A remembered My Tasks list: a list of tasks (each with an id, key and title) — anything else is not used. */
const isTaskList = (x: unknown): x is ApiTask[] =>
  Array.isArray(x) && x.every((t) => !!t && typeof t === 'object' && typeof (t as ApiTask).id === 'string' && typeof (t as ApiTask).title === 'string' && typeof (t as ApiTask).key === 'string');

/** Stop a key/click on a row's checkbox from also opening the task (Space must select the row). */

export function MyTasksPage() {
  // 1.26.1 (owner, 2 Dec: "Remember and update"): the person's last list from this device shows at once;
  // the fresh one replaces it (the live Error log had My Tasks waiting ~4 s for the whole list).
  const meId = useAuthStore((s) => s.user?.id);
  const remembered = useMemo(() => readRemembered(meId, 'my-tasks', isTaskList), [meId]);
  const tasksQ = useQuery({ queryKey: ['my-tasks'], queryFn: () => tasksApi(apiClient).mine(), ...(remembered ? { placeholderData: remembered } : {}) });
  const updating = tasksQ.isPlaceholderData;
  useEffect(() => {
    if (tasksQ.isSuccess && !tasksQ.isPlaceholderData && Array.isArray(tasksQ.data)) writeRemembered(meId, 'my-tasks', tasksQ.data);
  }, [meId, tasksQ.data, tasksQ.isSuccess, tasksQ.isPlaceholderData]);
  const tasks = useMemo(() => (Array.isArray(tasksQ.data) ? tasksQ.data : []), [tasksQ.data]);
  // 15 Dec 2026: the room the boxes above the list (To approve, Checklist items for me) took last time, kept while they load.
  const approvalsQ = useApprovals();
  const myItemsQ = useMyChecklistItems();
  const topReady = !approvalsQ.isLoading && !myItemsQ.isLoading;
  const topRoom = useRememberedHeight(meId ? `mico360.h.my-tasks-top.${meId}` : null, topReady, { emptyForgets: true });
  // A first visit on this device (that room not known yet): the list waits for those boxes too — never over two seconds.
  const [topWaitOver, setTopWaitOver] = useState(false);
  useEffect(() => {
    if (topReady || topRoom.known) return;
    const t = setTimeout(() => setTopWaitOver(true), 2000);
    return () => clearTimeout(t);
  }, [topReady, topRoom.known]);
  const topSettled = topReady || topRoom.known || topWaitOver;
  // Names and colours for every task's project — an administrator's own tasks show from projects
  // off their "Show my projects only" list too (owner, 4 Nov).
  const { projects } = useProjectsWithAll(useMemo(() => tasks.map((t) => t.projectId), [tasks]));
  const noProjectsYet = useNoProjectsYet();

  // A task opens in the app's task panel (?task=, so Back closes it), with the list as shown —
  // its sort and filters — for the panel's Previous / Next.
  const openTask = useOpenTask();
  // "Today" / "overdue" are company calendar days (a task due today is never overdue; finished work never is).
  const timeZone = useCompanyTimeZone();
  const userId = useAuthStore((s) => s.user?.id);
  const [project, setProject] = useState('');
  // Filtered to one project: New task starts in it.
  useCurrentProject(project);
  // Speed and ease-of-use check (18 Dec 2026, item 6): a first visit opens on Open — what is still to do, the
  // overdue first (the due-date sort) — not on everything with finished work at the top. The person's own choice
  // (All, Completed, a status) is kept on this device and shown next time.
  const [status, setStatus] = useState(() => readUserValue(useAuthStore.getState().user?.id, STATUS_PREF) ?? OPEN_STATUS);
  useEffect(() => { writeUserValue(userId, STATUS_PREF, status); }, [status, userId]);
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  // 1.24 Guest, Guest company and Category (in place of "External company"; like it, not part of saved views).
  const [picked, setPicked] = useState<GuestCategoryFilterState>(EMPTY_GUEST_CATEGORY_FILTERS);
  // Custom task fields (15 Dec 2026): one filter per field of the projects these tasks are in.
  const [fieldFilter, setFieldFilter] = useState<FieldFilterState>({});
  const fieldsByProject = useTaskFieldsOf(useMemo(() => [...new Set(tasks.map((t) => t.projectId))], [tasks]));
  const fieldCols = useMemo(() => fieldColumns(fieldsByProject), [fieldsByProject]);
  const fieldAsk = useMemo(() => activeFieldFilters(fieldFilter), [fieldFilter]);
  const [sort, setSort] = useState<Sort>('due');
  const [view, setView] = useState<View>(() => {
    const saved = readUserValue(useAuthStore.getState().user?.id, 'mytasks.view') as View | null;
    // Phone app (15 Dec 2026): a phone starts on List — compact rows, several tasks to a screen — until the person picks.
    return saved && VIEWS.includes(saved) ? saved : isPhone() ? 'list' : 'grid';
  });
  // 1.23.0: the Table view's optional columns, remembered for the person (and kept with saved views).
  const tableMemory = useTableMemory('mytasks', { shown: [] });
  // A phone (below the sm width): the filters wait behind one button.
  const phone = useMediaQuery('(max-width: 39.9375em)');
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => { writeUserValue(userId, 'mytasks.view', view); }, [view, userId]);

  // Bulk selection (owner, 10 Nov): it survives filter changes — a task filtered out stays selected and counts.
  const sel = useBulkSelection();

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const enriched = useMemo<Enriched[]>(() => {
    const tKey = companyTodayKey(timeZone);
    return tasks.map((task) => {
      const cat = task.columnCategory ?? 'TODO';
      const done = isTaskDone(task);
      const dueKey = dueDayKey(task.dueDate, timeZone);
      // Waiting for its start day (tasks scheduled for the future): not today's work yet.
      const waits = waitingDay(task, timeZone);
      // Never overdue while it waits for approval: its badge says so instead (owner, 30 Oct).
      const overdue = !!dueKey && dueKey < tKey && !done && !task.approvalRequestedAt && !waits;
      const dueToday = !!dueKey && dueKey === tKey;
      const dueTomorrow = !!dueKey && dueKey === shiftDayKey(tKey, 1);
      const dueLabel = formatDueDay(task.dueDate, timeZone, { month: 'short', day: 'numeric' });
      const at = projectById.get(task.projectId);
      return { task, cat, done, overdue, dueToday, dueTomorrow, dueKey, dueLabel, projectName: at?.name ?? null, project: at ?? null, waits, starLocked: at ? isProjectArchived(at) : false };
    });
  }, [tasks, projectById, timeZone]);

  // Filter option sources.
  const projectOptions = useMemo(() => {
    const ids = [...new Set(tasks.map((t) => t.projectId))];
    return [
      { value: '', label: msg('All projects') },
      ...ids.map((id) => {
        const p = projectById.get(id);
        return p ? projectOption(p) : { value: id, label: 'Project' };
      }),
    ];
  }, [tasks, projectById]);
  const statusOptions = useMemo(() => {
    const present = new Set(enriched.map((e) => e.cat));
    return [
      { value: '', label: msg('All statuses') },
      { value: OPEN_STATUS, label: msg('Open (not completed)') },
      ...STATUS_ORDER.filter((c) => present.has(c)).map((c) => ({ value: c, label: statusMeta(c).label })),
    ];
  }, [enriched]);
  const priorityOptions = [
    { value: '', label: msg('All priorities') },
    { value: URGENT_AND_UP, label: msg('Urgent and Super Urgent') },
    { value: 'SUPER_URGENT', label: msg('Super Urgent') },
    { value: 'URGENT', label: msg('Urgent') },
    { value: 'HIGH', label: msg('High') },
    { value: 'NORMAL', label: msg('Normal') },
    { value: 'LOW', label: msg('Low') },
  ];
  // The Category filter's choices are each project's own: named by project.
  const projectNameOf = useMemo(() => (id: string) => projectById.get(id)?.name, [projectById]);
  const assigneeOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of tasks) for (const a of t.assignees ?? []) m.set(a.id, a.name);
    return [{ value: '', label: msg('Anyone') }, ...[...m].map(([value, label]) => ({ value, label }))];
  }, [tasks]);

  // Starred items: only the tasks this person starred, on top of every other filter (kept in the address).
  const starred = useStarredFilter('task');
  const { ids: starredIds } = starred;
  const matching = useMemo(() => {
    const tK = companyTodayKey(timeZone);
    const wK = shiftDayKey(tK, 7);
    return enriched.filter((e) => {
      if (project && e.task.projectId !== project) return false;
      if (status === OPEN_STATUS ? e.done : status && e.cat !== status) return false;
      if (priority && !priority.split(',').includes(e.task.priority)) return false;
      if (assignee && !(e.task.assignees ?? []).some((a) => a.id === assignee)) return false;
      if (due === 'overdue' && !e.overdue) return false;
      if (due === 'today' && !e.dueToday) return false;
      if (due === 'week' && !(e.dueKey && e.dueKey >= tK && e.dueKey <= wK)) return false;
      if (due === 'none' && e.task.dueDate) return false;
      if (due === 'upcoming' && !e.waits) return false;
      if (!matchesGuestCategory(e.task, picked)) return false;
      if (!matchesFieldFilters(e.task, fieldCols, fieldAsk)) return false;
      return true;
    });
  }, [enriched, project, status, priority, assignee, due, picked, timeZone, fieldCols, fieldAsk]);
  const filtered = useMemo(() => (starredIds ? matching.filter((e) => starredIds.has(e.task.id)) : matching), [matching, starredIds]);

  // The Sort menu's choice — or a table header's (the same sort): due date with undated last, priority
  // most urgent first, progress most done first, title A–Z, and each the other way round.
  const sorted = useMemo(() => {
    const valueOf = (e: Enriched, column: string): SortValue => {
      switch (column) {
        case 'due': return e.dueKey;
        case 'priority': return P_RANK[e.task.priority];
        case 'progress': return e.task.progress;
        case 'title': return e.task.title;
        case 'key': return e.task.key;
        case 'status': return STATUS_ORDER.indexOf(e.cat as (typeof STATUS_ORDER)[number]);
        case 'project': return e.projectName ?? '';
        case 'assignee': return e.task.assignees?.[0]?.name ?? '';
        case 'start': return dueDayKey(e.task.startDate, timeZone);
        // 1.24: the first guest and the first category (the table's headers).
        case 'guests': return firstGuestLabel(e.task);
        case 'categories': return e.task.categories?.[0]?.name ?? '';
        default: return null;
      }
    };
    return sortRows(filtered, myTasksSort(sort), valueOf);
  }, [filtered, sort, timeZone]);
  // Tasks scheduled for the future: today's list, then "Upcoming" — the ones waiting for a later start
  // day, soonest first (the chosen sort within a day).
  const todayRows = useMemo(() => sorted.filter((e) => !e.waits), [sorted]);
  const upcomingRows = useMemo(() => sorted.filter((e) => e.waits).sort((a, b) => a.waits!.localeCompare(b.waits!, 'en')), [sorted]);
  const today = companyTodayKey(timeZone);

  const counts = useMemo(() => {
    let open = 0, overdue = 0, done = 0, upcoming = 0, dueToday = 0;
    for (const e of enriched) {
      if (e.done) done += 1;
      else if (e.waits) upcoming += 1;
      else open += 1;
      if (e.overdue) overdue += 1;
      if (e.dueToday && !e.done) dueToday += 1;
    }
    return { total: enriched.length, open, overdue, upcoming, done, dueToday };
  }, [enriched]);

  // The chips: finished work is never overdue, due today or upcoming, so Completed and a due chip replace each other
  // (together they always showed an empty list).
  const pickDue = (d: string) => {
    setDue(due === d ? '' : d);
    if (due !== d && status === 'DONE') setStatus('');
  };
  const pickDone = () => {
    setStatus(status === 'DONE' ? '' : 'DONE');
    if (status !== 'DONE') setDue('');
  };
  const filtersActive = starred.on || !!(project || status || priority || assignee || due) || guestCategoryFiltersActive(picked) > 0 || Object.keys(fieldAsk).length > 0;
  const clearFilters = () => { setProject(''); setStatus(''); setPriority(''); setAssignee(''); setDue(''); setPicked(EMPTY_GUEST_CATEGORY_FILTERS); setFieldFilter({}); if (starred.on) starred.setOn(false); };

  // Saved views: snapshot the filter state and apply a preset back onto it — 1.23.0: with the table's
  // columns (a view saved before keeps the columns as they are).
  const currentFilters: TaskFilters = { project, status, priority, assignee, due, sort, columns: tableMemory.shown.join(',') };
  const applyView = (f: TaskFilters) => {
    setProject(f.project); setStatus(f.status); setPriority(f.priority); setAssignee(f.assignee); setDue(f.due);
    setSort((f.sort as Sort) || 'due');
    if (f.columns !== undefined) tableMemory.setShown(f.columns.split(',').filter(Boolean));
  };
  // A header's sort not in the menu (Status, Title Z–A…) is shown there as the choice in force.
  const sortOptions = SORT_OPTIONS.some((o) => o.value === sort) ? SORT_OPTIONS : [...SORT_OPTIONS, { value: sort, label: myTasksSortLabel(sort) }];

  // As shown: today's, then Upcoming (the task panel's Previous / Next and a Shift-click's range follow it).
  const shownRows = useMemo(() => [...todayRows, ...upcomingRows], [todayRows, upcomingRows]);
  // Speed check (18 Dec 2026, item 7): 50 rows drawn at a time (an administrator's list drew 81,000 screen elements);
  // the count, Select all, the PDF and the panel's Previous / Next still use every task. A new filter or sort starts over.
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [project, status, priority, assignee, due, picked, fieldFilter, sort, starred.on]);
  const todayDrawn = useMemo(() => todayRows.slice(0, limit), [todayRows, limit]);
  const upcomingDrawn = useMemo(() => upcomingRows.slice(0, Math.max(0, limit - todayRows.length)), [upcomingRows, limit, todayRows.length]);
  const notDrawn = shownRows.length - todayDrawn.length - upcomingDrawn.length;
  const sortedIds = useMemo(() => shownRows.map((e) => e.task.id), [shownRows]);
  const shownRefs = useMemo<SelRef[]>(() => shownRows.map((e) => taskRef(e.task)), [shownRows]);
  const toggleSelect = (t: ApiTask, shift: boolean) => sel.toggle(taskRef(t), { shift, order: shownRefs });
  // 1.24.7 (Error log: "Slow to answer a click", 1.1 s on My Tasks): opening a task changes the address, which
  // drew every row again before the panel could show. The rows get callbacks that never change (the latest
  // ones kept in a ref) and are memoised: only a row whose task, day or tick changed is drawn again.
  const latest = useRef({ openTask, sortedIds, toggleSelect });
  latest.current = { openTask, sortedIds, toggleSelect };
  const openById = useCallback((id: string) => latest.current.openTask(id, latest.current.sortedIds), []);
  const toggleTask = useCallback((t: ApiTask, shift: boolean) => latest.current.toggleSelect(t, shift), []);
  // "Select all N matching": every task the filters leave (the selection keeps the ones filtered out).
  const allState = sel.allState(sortedIds);
  const toggleSelectAll = () => (allState === 'all' ? sel.deselect(sortedIds) : sel.selectAll(shownRefs));
  const tasksById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  // The toolbar's parts: laid out in a row (tablet and up), or behind "Filters" on a phone.
  const activeFilters = [project, status, priority, assignee, due].filter(Boolean).length + guestCategoryFiltersActive(picked) + Object.keys(fieldAsk).length;
  const filterBoxes = (box: string) => (
    <>
      <div className={box}><SearchableSelect ariaLabel={tx('Filter by project')} value={project} onChange={setProject} options={shownOptions(projectOptions, 1)} /></div>
      <div className={box}><SearchableSelect ariaLabel={tx('Filter by status')} value={status} onChange={setStatus} options={shownOptions(statusOptions)} /></div>
      <div className={box}><SearchableSelect ariaLabel={tx('Filter by priority')} value={priority} onChange={setPriority} options={shownOptions(priorityOptions)} /></div>
      <div className={box}><SearchableSelect ariaLabel={tx('Filter by assignee')} value={assignee} onChange={setAssignee} options={shownOptions(assigneeOptions, 1)} /></div>
      <div className={box}><SearchableSelect ariaLabel={tx('Filter by due date')} value={due} onChange={setDue} options={shownOptions(DUE_OPTIONS)} /></div>
      {/* 1.24: each only when the tasks give it a choice; categories named by project (they are each project's own). */}
      <GuestCategoryFilterBoxes rows={tasks} value={picked} onChange={setPicked} projectName={projectNameOf} box={box} />
      <FieldFilters columns={fieldCols} value={fieldFilter} onChange={setFieldFilter} />
    </>
  );
  const clearButton = filtersActive ? (
    <button onClick={clearFilters} className={`rounded-lg px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-ground hover:text-ink ${TOUCH_TALL}`}>{tx('Clear')}</button>
  ) : null;
  const sortSelect = <SearchableSelect ariaLabel={tx('Sort tasks')} value={sort} onChange={(v) => setSort(v as Sort)} options={shownOptions(sortOptions)} />;
  const viewSwitch = (
    <div className="inline-flex items-center rounded-xl border border-line bg-surface p-0.5 touch-wide:p-0">
      <ViewButton active={view === 'grid'} onClick={() => setView('grid')} label={tx('Grid view')}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
      </ViewButton>
      <ViewButton active={view === 'list'} onClick={() => setView('list')} label={tx('List view')}>
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </ViewButton>
      {/* 1.23.0: the table — changed in place, sorted by its headers (the Sort menu's sort). */}
      <ViewButton active={view === 'table'} onClick={() => setView('table')} label={tx('Table view')}>
        <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 10v10" />
      </ViewButton>
    </div>
  );

  /** One list of tasks in the chosen view (today's, or Upcoming). */
  const rowsView = (rows: Enriched[], label: string) =>
    view === 'grid' ? (
      <div className="grid gap-3 compact:gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {rows.map((e) => <MyTaskItem key={e.task.id} as="card" e={e} today={today} openById={openById} toggleTask={toggleTask} selected={sel.has(e.task.id)} />)}
      </div>
    ) : view === 'list' ? (
      <div className="card divide-y divide-line overflow-hidden">
        {rows.map((e) => <MyTaskItem key={e.task.id} as="row" e={e} today={today} openById={openById} toggleTask={toggleTask} selected={sel.has(e.task.id)} />)}
      </div>
    ) : (
      // The page's filters, Sort menu, saved views and selection apply; a header click sets the sort.
      <TaskTable
        page="mytasks"
        label={tx(label)}
        tasks={rows.map((e) => e.task)}
        projects={projects}
        showProject
        presorted
        // Every task, as Grid and List draw them: "Select all" then acts only on what is on screen.
        paged={false}
        sort={myTasksSort(sort)}
        onSortChange={(next) => setSort(myTasksSortValue(next))}
        shown={tableMemory.shown}
        onShownChange={tableMemory.setShown}
        selection={{
          selected: sel.selected,
          // A Shift-click's range follows the page's list as shown (today's, then Upcoming).
          // (Its "Select all" is the page's own, above both lists.)
          onToggle: (t, { shift }) => toggleSelect(t, shift),
        }}
        onOpen={(id) => openTask(id, sortedIds)}
      />
    );

  return (
    <div>
      <PageHeader
        eyebrow={tx('Workspace')}
        title={tx('My Tasks')}
        learn="tasks"
        subtitle={tx('Everything assigned to you, across every project.')}
        // 1.24.3: the groups and rows shown, in their order, with the filters and sort in words.
        actions={
          <>
          {/* Inline beside the button, so the list doesn't move when it goes. */}
          {updating ? (
            <span role="status" aria-label={tx('Updating your tasks')} className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-3">
              <span className="h-2 w-2 animate-pulse rounded-full bg-brand motion-reduce:animate-none" aria-hidden="true" />
              {tx('Updating…')}</span>
          ) : null}
          <DownloadPdfButton
            make={() =>
              pagePdfApi(apiClient).myTasks({
                groups: [
                  { label: 'Your tasks', ids: todayRows.map((e) => e.task.id) },
                  { label: 'Upcoming', ids: upcomingRows.map((e) => e.task.id) },
                ].filter((g) => g.ids.length > 0),
                filters: [
                  chosenWords('Project', project, projectOptions),
                  chosenWords('Status', status, statusOptions),
                  chosenWords('Priority', priority, priorityOptions),
                  chosenWords('Assignee', assignee, assigneeOptions),
                  chosenWords('Due', due, DUE_OPTIONS),
                  ...guestCategoryWords(tasks, picked, projectNameOf),
                  `Sort: ${sortOptions.find((o) => o.value === sort)?.label ?? myTasksSortLabel(sort)}`,
                ].filter(Boolean),
              })
            }
            fallbackName="My Tasks.pdf"
            disabled={!tasksQ.isSuccess || updating}
          />
          </>
        }
      />

      {/* 15 Dec 2026 (live Error log: "The page jumped around"): the boxes above the list come with their own answers —
          while they load they keep the room they took last time on this device, so the list below doesn't jump. */}
      <div ref={topRoom.ref} style={topRoom.style} className="flow-root" data-testid="my-tasks-top">
        {/* Tasks waiting for my approval (people who run a project, and admins). */}
        <ToApproveSection onOpen={(id) => openTask(id)} />

        {/* 1.23.3: checklist items of other tasks given to me (each opens its task at the item). */}
        <MyChecklistItems />
      </div>

      {/* Saved filter presets */}
      {counts.total > 0 && topSettled ? <SavedViewsBar current={currentFilters} onApply={applyView} /> : null}

      {/* Quick stat chips */}
      {counts.total > 0 && topSettled ? (
        <div className="phone-scroll-row mb-3 flex flex-wrap items-center gap-2">
          <Chip active={!filtersActive} onClick={clearFilters} label={tx('All')} value={counts.total} />
          <Chip active={status === OPEN_STATUS} onClick={() => setStatus(status === OPEN_STATUS ? '' : OPEN_STATUS)} label={tx('Open')} value={counts.open} tone="info" />
          <Chip active={due === 'overdue'} onClick={() => pickDue('overdue')} label={tx('Overdue')} value={counts.overdue} tone="overdue" />
          <Chip active={due === 'today'} onClick={() => pickDue('today')} label={tx('Due today')} value={counts.dueToday} tone="info" />
          {counts.upcoming > 0 || due === 'upcoming' ? (
            <Chip active={due === 'upcoming'} onClick={() => pickDue('upcoming')} label={tx('Upcoming')} value={counts.upcoming} tone="info" />
          ) : null}
          <Chip active={status === 'DONE'} onClick={pickDone} label={tx('Completed')} value={counts.done} tone="done" />
        </div>
      ) : null}

      {/* Toolbar: filters + sort + view toggle. On a phone the filters and the sort wait behind one
          "Filters" button (with how many are in use), as on the Calendar: five boxes took a screenful. */}
      {counts.total > 0 && topSettled ? (
        phone ? (
          <div className="card mb-3 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFiltersOpen((o) => !o)}
                aria-expanded={filtersOpen}
                aria-controls="my-tasks-filters"
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border bg-surface px-3 text-sm font-semibold transition-colors hover:border-brand touch-wide:h-11 ${filtersOpen || activeFilters ? 'border-brand/60 text-brand' : 'border-line text-ink'}`}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg>
                {tx('Filters')}{activeFilters ? ` (${activeFilters})` : ''}
              </button>
              <StarredFilterButton filter={starred} />
              {clearButton}
              <div className="ms-auto">{viewSwitch}</div>
            </div>
            {filtersOpen ? (
              <div id="my-tasks-filters" className="mt-2.5 grid grid-cols-2 gap-2 border-t border-line pt-2.5">
                {filterBoxes('min-w-0')}
                <div className="flex min-w-0 items-center gap-1.5 text-xs text-ink-2">
                  <span aria-hidden>{tx('Sort')}</span>
                  <div className="min-w-0 flex-1">{sortSelect}</div>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="card mb-4 flex flex-wrap items-center gap-2 p-2.5">
            {filterBoxes('min-w-0 flex-[1_1_9rem] sm:max-w-[13rem]')}
            <StarredFilterButton filter={starred} />
            {clearButton}

            <div className="ms-auto flex items-center gap-2">
              <div className="flex items-center gap-1.5 text-xs text-ink-2">
                <span aria-hidden>{tx('Sort')}</span>
                <div className="w-32">{sortSelect}</div>
              </div>
              {viewSwitch}
              {/* 1.23.0: Compact rows for all three views (from 768px with a mouse; Settings otherwise). */}
              <DensityButton />
            </div>
          </div>
        )
      ) : null}

      {/* Results */}
      {tasksQ.isLoading || !topSettled ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton h-32 rounded-2xl" />)}
        </div>
      ) : tasksQ.isError ? (
        <LoadError what={tx('your tasks')} onRetry={() => void tasksQ.refetch()} />
      ) : counts.total === 0 ? (
        noProjectsYet ? (
          // A company's first day: tasks live in projects, so the first step is a project.
          <EmptyState
            icon={FirstStepsIcon}
            title={tx('No tasks yet')}
            description={tx('Tasks live in projects. Create your first project, then add tasks and assign them — yours will show up here.')}
            action={<FirstStepsActions />}
          />
        ) : (
          <EmptyState
            icon={CheckIcon}
            title={tx('No tasks assigned to you')}
            description={tx('When a task is assigned to you it shows up here — across every project. Everyone’s work is on the board.')}
            action={<Link to="/board" className={buttonClass('secondary', 'md', TOUCH_TALL)}>{tx('Open the board')}</Link>}
          />
        )
      ) : starred.on && sorted.length === 0 && (starred.waiting || starred.failed || matching.length > 0) ? (
        <StarredEmpty kind="task" filter={starred} />
      ) : sorted.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 p-10 text-center">
          <p className="text-sm font-semibold text-ink">{tx('No tasks match these filters')}</p>
          <p className="max-w-sm text-sm text-ink-2">{tx('Try widening your filters to see more of your work.')}</p>
          <Button variant="secondary" size="sm" onClick={clearFilters}>{tx('Clear filters')}</Button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs font-medium text-ink-2 touch-wide:min-h-11">
              <SelectAllBox state={allState} onChange={toggleSelectAll} />
              {selectAllWords(sorted.length, filtersActive)}
            </label>
            <p className="text-xs text-ink-2">
              {fill(
                filtersActive
                  ? plural(sorted.length, { one: 'Showing {count} of {total} task', other: 'Showing {count} of {total} tasks' }, { count: '\u0000', total: counts.total })
                  : plural(sorted.length, { one: 'Showing {count} task', other: 'Showing {count} tasks' }, { count: '\u0000' }),
                sorted.length,
              )}
            </p>
          </div>
          {todayDrawn.length ? <section aria-label={tx('Your tasks')}>{rowsView(todayDrawn, msg('My tasks'))}</section> : null}
          {/* Tasks scheduled for the future: the ones waiting for a later start day. */}
          {upcomingDrawn.length ? (
            <section aria-label={tx('Upcoming')} className={todayRows.length ? 'mt-6' : ''}>
              <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h2 className="text-sm font-semibold text-ink">{tx('Upcoming')}</h2>
                <span className="text-xs font-semibold tabular-nums text-ink-2">{upcomingRows.length}</span>
                <p className="basis-full text-xs text-ink-2 sm:basis-auto">{tx('Scheduled to start later — each joins your list on its start day.')}</p>
              </div>
              {rowsView(upcomingDrawn, msg('Upcoming tasks'))}
            </section>
          ) : null}
          {notDrawn > 0 ? (
            <div className="mt-4 flex justify-center">
              <Button variant="secondary" size="sm" className={TOUCH_TALL} onClick={() => setLimit((l) => l + PAGE)}>
                {tx('Show {count} more', { count: Math.min(notDrawn, PAGE) })}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {/* The bulk bar, each change's confirmation, the summary with Undo, Project (move) and Merge. */}
      <BulkTools selection={sel} visibleIds={sortedIds} projects={projects} assignedOf={(id) => tasksById.get(id)?.assignees} merge />
    </div>
  );
}

function Chip({ label, value, onClick, active, tone = 'neutral', plain = false }: { label: string; value: number; onClick: () => void; active?: boolean; tone?: 'neutral' | 'info' | 'overdue' | 'done'; plain?: boolean }) {
  // 1.23.8: Overdue and Completed wear the scheme's overdue red and Done green.
  const dot = { neutral: 'bg-ink-3', info: 'bg-info', overdue: OVERDUE_CLASS.dot, done: STATUS_CLASS.DONE.dot }[tone];
  return (
    <button
      onClick={onClick}
      aria-pressed={!!active}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${TOUCH_TALL} ${
        active ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30 hover:text-ink'
      }`}
    >
      {!plain ? <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden /> : null}
      {label}
      <span className={`tabular-nums ${active ? 'text-brand' : 'text-ink'}`}>{value}</span>
    </button>
  );
}

function ViewButton({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      className={`grid h-8 w-8 place-items-center rounded-lg transition-colors touch-wide:h-11 touch-wide:w-11 ${active ? 'bg-brand text-white shadow-sm' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

/** "Showing 12 tasks": the count bold, in the one translated sentence (its place marked with \u0000 by the caller). */
function fill(text: string, count: number) {
  const at = text.indexOf('\u0000');
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="font-semibold text-ink">{count}</span>
      {text.slice(at + 1)}
    </>
  );
}

/** Its status in the one colour scheme (1.23.8, components/ui/StatusPill). */
function StatusPill({ category }: { category: string }) {
  return <SchemeStatusPill category={category} />;
}

function DueLabel({ e, className = '' }: { e: Enriched; className?: string }) {
  if (!e.task.dueDate) return <span className={`text-ink-3 ${className}`}>{tx('No due date')}</span>;
  const soon = !e.done && !e.task.approvalRequestedAt && (e.dueToday || e.dueTomorrow);
  const text = e.overdue ? tx('Overdue · {day}', { day: e.dueLabel }) : e.dueToday ? tx('Due today') : soon ? tx('Due tomorrow · {day}', { day: e.dueLabel }) : e.dueLabel;
  const tone = dueTone({ late: e.overdue, soon });
  return <span className={`${tone} ${className}`}>{text}</span>;
}

function Assignees({ list, all = false }: { list: { id: string; name: string; avatarUrl?: string | null }[]; /** Detailed: every face (their names are on the line below). */ all?: boolean }) {
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 3);
  const extra = list.length - shown.length;
  return (
    <div className={`flex flex-none -space-x-1.5 ${all ? 'flex-wrap justify-end' : ''} ${DENSE_STACK}`}>
      {shown.map((a) => <Avatar key={a.id} name={a.name} src={a.avatarUrl} size="sm" dense />)}
      {extra > 0 ? <span className={`grid h-6 w-6 place-items-center rounded-full border border-line bg-ground text-[10px] font-semibold text-ink-2 ${DENSE_FACE}`}>+{extra}</span> : null}
    </div>
  );
}

/** "Select all 12" — "Select all 12 matching" while filters narrow the list. */
const selectAllWords = (n: number, filtered: boolean) => (filtered ? tx('Select all {count} matching', { count: n }) : tx('Select all {count}', { count: n }));

/** "Starts 20 Nov" on a task waiting for its start day (tasks scheduled for the future). */
function StartsChip({ day, today }: { day: string; today: string }) {
  return <span className="inline-flex flex-none items-center rounded-md bg-info-soft px-1.5 py-0.5 text-[11px] font-semibold text-info">{startsText(day, today)}</span>;
}

/** 1.24.7: one task in Grid or List, drawn again only when its own props change (see openById above). */
export const MyTaskItem = memo(function MyTaskItem({ as, e, today, openById, toggleTask, selected }: { as: 'card' | 'row'; e: Enriched; today: string; openById: (id: string) => void; toggleTask: (t: ApiTask, shift: boolean) => void; selected: boolean }) {
  const Item = as === 'card' ? MyTaskCard : MyTaskRow;
  return <Item e={e} today={today} onOpen={() => openById(e.task.id)} selected={selected} onToggleSelect={(shift) => toggleTask(e.task, shift)} />;
});

function MyTaskCard({ e, today, onOpen, selected, onToggleSelect }: { e: Enriched; today: string; onOpen: () => void; selected?: boolean; onToggleSelect?: (shift: boolean) => void }) {
  const t = e.task;
  // Detailed (1.23.8, lib/density): the whole title, the description's first line, tags and everyone on it.
  const density = useDensity();
  const detailed = density === 'detailed';
  return (
    // The title button opens the task; its ::after covers the card, so a click anywhere works, while
    // the select checkbox sits above it as a separate control (never one control inside another).
    <div
      data-task-key={t.key}
      // Compact rows (1.23.0, lib/density): a third less padding and room inside, the title a step smaller.
      className={`card card-hover group relative flex flex-col gap-2.5 p-3.5 compact:gap-1.5 compact:p-2.5 focus-within:border-brand/40 ${selected ? 'ring-2 ring-brand/50' : ''} ${e.task.priority === 'SUPER_URGENT' ? 'border-s-[3px] border-s-prio-super' : e.overdue ? 'border-s-2 border-s-overdue' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {onToggleSelect ? <TaskSelectBox task={t} checked={!!selected} onChange={onToggleSelect} className="-m-1.5 touch-wide:-m-2.5" /> : null}
          {e.project ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <ProjectAvatar project={e.project} size="xs" />
              <span dir="auto" title={e.project.name} className="truncate text-[11px] font-semibold uppercase tracking-wide text-ink-3">{e.project.name}</span>
            </span>
          ) : <span />}
        </div>
        <span className="flex flex-none items-center gap-1">
          <PriorityBadge priority={t.priority} />
          <StarButton kind="task" id={t.id} name={tx('{key}: {title}', { key: t.key, title: t.title })} locked={e.starLocked} className="relative z-10 -my-1 -me-1.5 touch-wide:-my-2.5" />
        </span>
      </div>
      <StarredEdge kind="task" id={t.id} className="rounded-2xl" />
      <div className="flex items-center gap-2">
        <TaskKey value={t.key} dense="compact" />
        <StatusPill category={e.cat} />
        {e.waits ? <StartsChip day={e.waits} today={today} /> : null}
        {t.approvalRequestedAt ? <ApprovalChip /> : null}
        {t.inspectionFormId ? <InspectionChip /> : null}
        {t.waitingOn && !e.done ? <WaitingBadge taskId={t.id} count={t.waitingOn} /> : null}
      </div>
      <button
        type="button"
        onClick={onOpen}
        dir="auto"
        className={`${detailed ? 'break-words' : 'line-clamp-2'} cursor-pointer text-start text-sm font-medium leading-snug text-ink outline-none transition-colors ${DENSE_TEXT} after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-brand/60 group-hover:text-brand ${e.done ? 'line-through opacity-70' : ''}`}
      >
        {t.title}
      </button>
      {detailed ? <DescriptionLine description={t.description} className="-mt-1" /> : null}
      {/* 1.24: its categories (Compact 1, Comfortable 2, Detailed all) and its guests. */}
      <CategoryChips categories={t.categories} density={density} />
      <GuestsLine guests={t.guests} summary={t.externalSummary} />
      {detailed ? <TagChips tags={t.tags} /> : null}

      <div className="mt-auto flex flex-col gap-2 pt-1 compact:gap-1.5 compact:pt-0">
        <div className="flex items-center gap-1.5 text-[11px]">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-ink-3"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
          <DueLabel e={e} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-1 items-center gap-1.5">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ground"><div className="h-full rounded-full bg-brand-sheen transition-[width] duration-500" style={{ width: `${t.progress}%` }} /></div>
            <span className="w-9 flex-none text-end text-[11px] tabular-nums text-ink-3">{t.progress}%</span>
          </div>
          <Assignees list={t.assignees ?? []} all={detailed} />
        </div>
        {detailed && (t.assignees?.length ?? 0) > 1 ? <PeopleLine people={t.assignees} /> : null}
        {detailed ? <ChecklistCount counts={t.counts} /> : null}
      </div>
    </div>
  );
}

function MyTaskRow({ e, today, onOpen, selected, onToggleSelect }: { e: Enriched; today: string; onOpen: () => void; selected?: boolean; onToggleSelect?: (shift: boolean) => void }) {
  const t = e.task;
  const m = statusMeta(e.cat);
  const isStarred = useIsStarred('task', t.id);
  // Detailed (1.23.8): the title wraps, and the description's first line, tags and everyone on it go under it.
  const density = useDensity();
  const detailed = density === 'detailed';
  return (
    <div
      data-task-key={t.key}
      // Compact rows (1.23.0, lib/density): a third less padding, the title a step smaller.
      className={`relative flex items-center gap-3 px-4 py-2.5 transition-colors compact:py-1.5 hover:bg-ground/60 ${selected ? 'bg-brand/5' : ''} ${isStarred ? STARRED_ROW : ''} ${e.task.priority === 'SUPER_URGENT' ? 'border-s-[3px] border-s-prio-super' : e.overdue ? 'border-s-2 border-s-overdue' : 'border-s-2 border-s-transparent'}`}
    >
      {onToggleSelect ? <TaskSelectBox task={t} checked={!!selected} onChange={onToggleSelect} className="-m-1.5 touch-wide:-m-2.5" /> : null}
      <StarButton kind="task" id={t.id} name={tx('{key}: {title}', { key: t.key, title: t.title })} locked={e.starLocked} className="relative z-10 -mx-1.5 -my-1.5 phone:mx-0.5 touch-wide:-my-2.5" />
      {/* The status: a named dot (its word on the phone line below, and in a column on a wide screen). */}
      <span role="img" aria-label={tx(m.label)} title={tx(m.label)} className="hidden h-2.5 w-2.5 flex-none rounded-full sm:block 2xl:hidden" style={{ background: m.color }} />
      {/* At least the usual width, so the titles line up; a longer number widens its row's column, never cut. */}
      <span className="hidden min-w-[5.5rem] flex-none sm:block"><TaskKey value={t.key} dense="compact" /></span>
      {/* The title takes the room left; a check's Inspection chip sits at its end, so the columns
          after it line up from row to row. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        <button
          type="button"
          onClick={onOpen}
          dir="auto"
          title={detailed ? undefined : t.title}
          className={`min-w-0 flex-1 basis-0 cursor-pointer ${detailed ? 'break-words' : 'truncate'} text-start text-sm font-medium text-ink outline-none ${DENSE_TEXT} after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand/60 ${e.done ? 'line-through opacity-70' : ''}`}
        >
          {t.title}
        </button>
        {e.waits ? (
          <span className="hidden flex-none sm:inline-flex">
            <StartsChip day={e.waits} today={today} />
          </span>
        ) : null}
        {t.approvalRequestedAt ? (
          <span className="hidden flex-none sm:inline-flex">
            <ApprovalChip />
          </span>
        ) : null}
        {t.inspectionFormId ? (
          <span className="hidden flex-none sm:inline-flex">
            <InspectionChip />
          </span>
        ) : null}
        {t.waitingOn && !e.done ? <WaitingBadge taskId={t.id} count={t.waitingOn} /> : null}
        {/* 1.24: its categories beside the title (the title gives way; Detailed: all, wrapping). */}
        <RowCategoryChips categories={t.categories} density={density} />
        {detailed ? <DescriptionLine description={t.description} className="basis-full" /> : null}
        <GuestsLine guests={t.guests} summary={t.externalSummary} className="basis-full" />
        {detailed ? <TagChips tags={t.tags} className="mt-1 basis-full" /> : null}
        {detailed && (t.assignees?.length ?? 0) > 0 ? <PeopleLine people={t.assignees} className="mt-1 basis-full" /> : null}
        {detailed ? <ChecklistCount counts={t.counts} className="mt-1" /> : null}
        {/* Phones have no room for the columns: the same facts go on a second line. */}
        <div data-phone-meta className="mt-1 flex basis-full flex-wrap items-center gap-x-2 gap-y-1 sm:hidden">
          <TaskKey value={t.key} />
          <StatusPill category={e.cat} />
          {e.waits ? <StartsChip day={e.waits} today={today} /> : null}
          {t.approvalRequestedAt ? <ApprovalChip /> : null}
          {t.inspectionFormId ? <InspectionChip /> : null}
          <PriorityBadge priority={t.priority} />
          <DueLabel e={e} className="text-xs tabular-nums" />
        </div>
      </div>
      {e.project ? (
        <span className="hidden w-36 flex-none items-center gap-1.5 xl:flex">
          <ProjectAvatar project={e.project} size="xs" />
          <span dir="auto" title={e.project.name} className="truncate text-xs text-ink-2">{e.project.name}</span>
        </span>
      ) : <span className="hidden w-36 flex-none xl:block" />}
      <span className="hidden w-28 flex-none 2xl:block"><StatusPill category={e.cat} /></span>
      <span className="hidden w-[4.5rem] flex-none sm:block"><PriorityBadge priority={t.priority} /></span>
      <DueLabel e={e} className="hidden w-24 flex-none text-end text-xs tabular-nums sm:block" />
      <div className="hidden w-20 flex-none items-center gap-1.5 lg:flex">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ground"><div className="h-full rounded-full bg-brand-sheen" style={{ width: `${t.progress}%` }} /></div>
        <span className="w-8 text-end text-[11px] tabular-nums text-ink-3">{t.progress}%</span>
      </div>
      <span className="hidden w-[4.5rem] flex-none justify-end lg:flex"><Assignees list={t.assignees ?? []} /></span>
    </div>
  );
}
