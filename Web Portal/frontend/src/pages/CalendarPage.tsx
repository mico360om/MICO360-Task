import { DepartmentFilter, useDepartmentFilter } from '../components/departments/DepartmentFilter';
import { keepProjectItems } from '../lib/department-filter';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { calendarApi, DEFAULT_CALENDAR_PREFS, type CalBlock, type CalReminder, type CalendarPrefs, type CalendarRange } from '../api/calendar';
import { meetingsApi, type Meeting } from '../api/meetings';
import { schedulingApi } from '../api/scheduling';
import { columnsApi } from '../api/columns';
import { filterCalendarMeetings, groupMeetingsByDay, invitedMeetingIds, meetingItems, meetingRange, type CalMeeting } from '../lib/calendar-meetings';
import { checklistByDay as checklistItemsByDay } from '../lib/calendar-checklist';
import { projectsApi } from '../api/projects';
import { useProjectsWithAll } from '../lib/useProjectsWith';
import { tasksApi, type ApiTask } from '../api/tasks';
import { usersApi } from '../api/users';
import { useAuthStore } from '../stores/auth-store';
import { shiftDayKey, todayKey } from '../lib/due-date';
import { shiftMonth, visibleRange, weekDays, type CalendarView } from '../lib/calendar';
import { applyFilters, buildItems, filtersFromParams, filtersToParams, activeFilterCount, DEFAULT_FILTERS, type CalendarFilters, type CalItem } from '../lib/calendar-model';
import { buildSpanItems, type SpanItem } from '../lib/calendar-span';
import { canReschedule, needsSeriesChoice, type MoveScope } from '../lib/calendar-reschedule';
import { blockMovePlan, blockResizePlan, canDragMeeting, meetingMovePlan, planDateChange, planDatesUndo, planEdge, planShift, waitWords, type DatesPayload } from '../lib/calendar-plan';
import { instantAt, minutesAt, timeLabel } from '../lib/calendar-hours';
import type { DragPayload } from '../lib/calendar-dnd';
import { useDateSettings } from '../lib/useDatePrefs';
import { invalidateTaskQueries } from '../lib/task-cache';
import { PageTitle } from '../components/ui/PageHeader';
import { DownloadPdfButton } from '../components/ui/DownloadPdfButton';
import { pagePdfApi, type CalendarPdfAsk } from '../api/page-pdfs';
import { useFrameOffset } from '../lib/useFrameOffset';
import { useOpenTask } from '../lib/useOpenTask';
import { NewTaskModal } from '../components/NewTaskModal';
import { MeetingFormModal } from '../components/MeetingFormModal';
import { useCurrentProject } from '../components/CurrentProject';
import { useShortcut } from '../components/shortcuts/ShortcutProvider';
import { CalendarFilterBar, CalendarToolbar, ShowMenu } from '../components/calendar/CalendarToolbar';
import { LegendButton, PRIORITY_LABEL, dayLabel, fullDayLabel, listJoin, useMediaQuery } from '../components/calendar/calendar-ui';
import { Button } from '../components/ui/Button';
import { TOUCH_TALL } from '../lib/touch';
import { calendarOrder } from '../lib/calendar-order';
import { AgendaView, MobileMonth, WeekView, type ViewProps } from '../components/calendar/views';
import { MonthGrid } from '../components/calendar/MonthGrid';
import { HourGrid, useNow } from '../components/calendar/HourGrid';
import { DayPanel, type PanelMeeting } from '../components/calendar/DayPanel';
import { BlockChip, BellIcon, reminderName, type KeyMove } from '../components/calendar/schedule-chips';
import { BlockDialog, MeetingMoveDialog, PlanTimeDialog, RemindDialog, SlotMenu, reasonOf, type TaskOption } from '../components/calendar/scheduling-dialogs';
import { MoveChoiceDialog, Shell, TaskPreview } from '../components/calendar/dialogs';
import { projectOption } from '../components/project-option';
import { isProjectArchived } from '../lib/project-archive';
import { useWorkingTime } from '../lib/useWorkingTime';
import { dayOffReason } from '../lib/working-days';
import { approvalNotice } from '../lib/approvals';
import { useDensity } from '../lib/density';
import { moveTaskOnline } from '../lib/offline-replay';
import { runOrQueue, taskMoveAction, taskUpdateAction, wouldQueue } from '../lib/offline/task-actions';
// Offline app (Task 15): the installed app offline reads its synced copy for the range, overdue tasks and meetings.
import { calendarFromCopy, meetingsFromCopy, orFromCopy, overdueFromCopy } from '../lib/offline/offline-copy';
import type { ApiColumn } from '../api/columns';
import { NeedsInternetArea } from '../components/offline/NeedsInternet';
import { NEEDS_INTERNET_NOW, useNeedsInternet } from '../lib/offline/online-only';
import { currentLang, msg, plural, t, t as tx, useLanguage } from '../lib/i18n';
import { CALENDAR_LINKS_KEY, calendarLayersApi, calendarLinksApi, type CalExternal } from '../api/calendar-layers';
import { buildLayerItems, layersByDay, type LayerItem } from '../lib/calendar-layers';
import { useRoomsEnabled } from '../lib/rooms-enabled';
import { LayerChip } from '../components/calendar/LayerChip';
import { EventDialog, ExternalEventDialog, type EventDialogMode } from '../components/calendar/EventDialog';
import { zoneName } from '../lib/time-zone-name';

const VIEWS: CalendarView[] = ['month', 'week', 'day', 'agenda'];
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const EMPTY: CalendarRange = { from: '', to: '', timeZone: '', tasks: [], occurrences: [], series: [] };
/** Speed (Dec 2026): the overdue tasks read at first (highest priority first); the rest on "Show all" or a filter. */
const OVERDUE_FIRST = 200;
const PREFS_KEY = ['calendar', 'prefs'] as const;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** The period a view shows, e.g. "October 2026", "4 – 10 Oct 2026" or "Thursday 12 November 2026". */
function periodLabel(view: CalendarView, cursor: string, weekStart: 0 | 1 | 6): string {
  if (view === 'day') return currentLang() === 'en' ? `${dayLabel(cursor, { weekday: 'long', day: 'numeric', month: 'long' })} ${cursor.slice(0, 4)}` : dayLabel(cursor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (view !== 'week') return dayLabel(cursor, { month: 'long', year: 'numeric' });
  const days = weekDays(cursor, weekStart);
  const [a, b] = [days[0]!, days[6]!];
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  const sameMonth = sameYear && a.slice(0, 7) === b.slice(0, 7);
  const start = dayLabel(a, sameMonth ? { day: 'numeric' } : sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return t('{from} – {to}', { from: start, to: dayLabel(b, { day: 'numeric', month: 'short', year: 'numeric' }) });
}

type Toast = { tone: 'moved' | 'error'; text: string; undo?: () => void };

interface PlaceState {
  view: CalendarView;
  /** The day shown ('YYYY-MM-DD'); null = today. */
  date: string | null;
  filters: CalendarFilters;
}

function placeFromParams(p: URLSearchParams): PlaceState {
  const v = p.get('view') as CalendarView | null;
  return { view: v && VIEWS.includes(v) ? v : 'month', date: isDay(p.get('date')) ? p.get('date') : null, filters: filtersFromParams(p) };
}

/** The address for a place (an open task panel's `task` is kept, and the checklist item it was opened at). */
function paramsFor(s: PlaceState, keep: URLSearchParams): URLSearchParams {
  const next = filtersToParams(s.filters);
  if (s.view !== 'month') next.set('view', s.view);
  if (s.date) next.set('date', s.date);
  const task = keep.get('task');
  if (task) next.set('task', task);
  const item = keep.get('item');
  if (task && item) next.set('item', item);
  return next;
}

/** The task as the cached range keeps it, patched with a change being saved (or the saved task). */
const patchTask = (t: ApiTask, patch: DatesPayload | ApiTask): ApiTask => {
  if ('id' in patch) return { ...t, ...patch };
  return {
    ...t,
    ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
    ...(patch.recurrenceRule ? { recurrenceRule: patch.recurrenceRule } : {}),
  };
};

/** A day's stored date ('YYYY-MM-DD' or an instant) as the calendar's day. */
const dayOfValue = (value: string, timeZone: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) || value.endsWith('T00:00:00.000Z') ? value.slice(0, 10) : minutesAt(value, timeZone).day);

/** 1.24.3: a status filter in words, for the PDF's header. */
const PDF_STATUS_WORDS: Record<string, string> = { overdue: msg('Overdue'), todo: msg('To do'), 'in-progress': msg('In progress'), blocked: msg('Blocked'), done: msg('Done') };

export function CalendarPage() {
  const qc = useQueryClient();
  const lang = useLanguage();
  const myId = useAuthStore((s) => s.user?.id ?? '');
  const [params, setParams] = useSearchParams();
  const { timeZone, ownTimeZone, weekStart } = useDateSettings();
  const today = todayKey(timeZone);
  const now = useNow();
  const phone = useMediaQuery('(max-width: 639px)');
  // Below 1024px a month day is too narrow for bars: the month shows day marks and the chosen day's list.
  const compactMonth = useMediaQuery('(max-width: 1023px)');
  // From 1280px the calendar and the chosen day's list sit side by side (the split view, owner).
  const wide = useMediaQuery('(min-width: 1280px)');
  const fit = !compactMonth;
  const pageRef = useRef<HTMLDivElement>(null);
  const pageTop = useFrameOffset(pageRef, fit);
  // Names not cut (owner): a month bar's title takes one line in compact rows, two in comfortable, three in detailed.
  const density = useDensity();
  const lines = density === 'compact' ? 1 : density === 'detailed' ? 3 : 2;

  // View, day and filters change at once here, and are copied to the address (see the calendar memory:
  // reading them back from the router made a ticked box flicker).
  const [place, setPlace] = useState<PlaceState>(() => placeFromParams(params));
  const written = useRef(params.toString());
  useEffect(() => {
    const next = paramsFor(place, params);
    if (next.toString() === params.toString()) return;
    written.current = next.toString();
    setParams(next, { replace: true });
  }, [place]);
  useEffect(() => {
    if (params.toString() === written.current) return;
    written.current = params.toString();
    setPlace(placeFromParams(params));
  }, [params]);
  const { view, filters } = place;
  useCurrentProject(filters.projectId);
  const cursor = place.date ?? today;
  const navigate = useCallback((patch: Partial<PlaceState>) => setPlace((s) => ({ ...s, ...patch })), []);

  // ── The person's own choices (Split | Full, Show, Team), remembered on the server ──
  // Offline app (fix round 1): the installed app offline — the changes that need the server say so.
  const needsInternet = useNeedsInternet();
  const prefsQ = useQuery({ queryKey: PREFS_KEY, queryFn: () => calendarApi(apiClient).prefs(), staleTime: 5 * 60_000 });
  const prefs: CalendarPrefs = prefsQ.data && prefsQ.data.show ? prefsQ.data : DEFAULT_CALENDAR_PREFS;
  const savePrefs = useMutation({
    mutationFn: (patch: Parameters<ReturnType<typeof calendarApi>['savePrefs']>[0]) => calendarApi(apiClient).savePrefs(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: PREFS_KEY });
      const before = qc.getQueryData<CalendarPrefs>(PREFS_KEY);
      const base = before ?? DEFAULT_CALENDAR_PREFS;
      qc.setQueryData<CalendarPrefs>(PREFS_KEY, { ...base, ...patch, show: { ...base.show, ...(patch.show ?? {}) } });
      return { before };
    },
    onError: (_e, _p, ctx) => {
      if (ctx?.before) qc.setQueryData(PREFS_KEY, ctx.before);
    },
    onSuccess: (data) => qc.setQueryData(PREFS_KEY, data),
  });
  const split = wide && prefs.layout === 'split' && view !== 'agenda';

  const { from, to } = visibleRange(view, cursor, weekStart);
  const team = prefs.team;
  const rangeKey = useMemo(() => ['calendar', from, to, team ? 'team' : 'mine'] as const, [from, to, team]);
  // Asked once the person's choices are known (their Team view changes the answer) — or as soon as reading
  // them has failed once: then with the defaults, while they are tried again (no waiting out their retries).
  const rangeQ = useQuery({ queryKey: rangeKey, queryFn: () => orFromCopy(() => calendarApi(apiClient).range(from, to, { team }), (copy) => calendarFromCopy(copy, from, to), qc), placeholderData: keepPreviousData, enabled: !prefsQ.isLoading || prefsQ.failureCount > 0 });
  // Speed (Dec 2026, audit fix 3): the first OVERDUE_FIRST overdue tasks (and how many there are); all of them once the
  // person asks ("Show all") or filters the calendar (its filters run here, on every one).
  const [allLate, setAllLate] = useState(false);
  const fullOverdue = allLate || activeFilterCount(filters) > 0;
  // Review fix: while archived projects are hidden here, the server leaves them out too — the count is then of the rows
  // this page can show (an older server that ignores the ask: the rows read but hidden are taken off, below).
  const lateActiveOnly = !filters.showArchived;
  const overdueQ = useQuery({
    queryKey: ['calendar', 'overdue', fullOverdue ? 'all' : OVERDUE_FIRST, lateActiveOnly ? 'active' : 'any'],
    queryFn: () =>
      orFromCopy(
        () => calendarApi(apiClient).overdue({ ...(fullOverdue ? {} : { limit: OVERDUE_FIRST }), ...(lateActiveOnly ? { activeProjects: true } : {}) }),
        (copy) => {
          const tasks = overdueFromCopy(copy, new Date(), timeZone);
          return tasks ? { tasks, total: tasks.length } : undefined;
        },
        qc,
      ),
    placeholderData: keepPreviousData,
    enabled: view === 'agenda' || split || compactMonth,
  });
  const overdueRows = Array.isArray(overdueQ.data?.tasks) ? overdueQ.data.tasks : null;
  const span = meetingRange(from, to, timeZone);
  const meetingsQ = useQuery({
    queryKey: ['meetings', 'range', span.from, span.to],
    queryFn: () => orFromCopy(() => meetingsApi(apiClient).list({ from: span.from, to: span.to }), (copy) => meetingsFromCopy<Meeting>(copy, span.from, span.to), qc),
    placeholderData: keepPreviousData,
  });
  // Calendar integration (18 Dec 2026): important events, milestones, project dates, my bookings and my other calendars.
  const layersQ = useQuery({ queryKey: ['calendar', 'layers', from, to], queryFn: () => calendarLayersApi(apiClient).layers(from, to), placeholderData: keepPreviousData });
  const linksQ = useQuery({ queryKey: CALENDAR_LINKS_KEY, queryFn: () => calendarLinksApi(apiClient).list(), staleTime: 5 * 60_000 });
  const roomsOn = useRoomsEnabled(false);
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => projectsApi(apiClient).list() });
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  // Working days, hours and days off for the visible days (call 7): the filtered project's company, else the page's scope.
  const working = useWorkingTime({ projectId: filters.projectId || null, from, to });
  const dayOff = useCallback((day: string) => (working.calendar ? dayOffReason(day, working.calendar) : null), [working.calendar]);

  const projects = useMemo(() => (Array.isArray(projectsQ.data) ? projectsQ.data : []), [projectsQ.data]);
  // The project layers' Department filter, remembered on this device.
  const dept = useDepartmentFilter('calendar');
  const range = rangeQ.data ?? EMPTY;
  // Names and colours: an administrator's own tasks show from projects off their "my projects" list too.
  const shownProjectIds = useMemo(
    () => [...range.tasks, ...(range.spanning ?? []), ...(overdueRows ?? [])].map((t) => t.projectId),
    [range, overdueRows],
  );
  const { projects: namedProjects } = useProjectsWithAll(shownProjectIds);
  const projectById = useMemo(() => new Map(namedProjects.map((p) => [p.id, p])), [namedProjects]);
  const colorOf = useCallback((id: string) => projectById.get(id)?.color, [projectById]);
  const projectStatus = useCallback((id: string) => {
    const p = projectById.get(id);
    return p && isProjectArchived(p) ? 'ARCHIVED' : p?.status;
  }, [projectById]);
  const people = useMemo(() => new Map((Array.isArray(dirQ.data) ? dirQ.data : []).map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim() || u.username])), [dirQ.data]);

  // ── What is shown (filters, and the person's Show choices) ──
  const show = prefs.show;
  const items = useMemo(() => buildSpanItems(range, { today, timeZone, projectStatus }), [range, today, timeZone, projectStatus]);
  // Overdue work from before the visible days (today's list shows it): found for opening and dragging too.
  const overdueSpan = useMemo(
    () => (overdueRows ? buildSpanItems({ tasks: overdueRows, occurrences: [], series: [] }, { today, timeZone, projectStatus }) : []),
    [overdueRows, today, timeZone, projectStatus],
  );
  const taskItem = useCallback((id: string) => items.find((i) => i.kind === 'task' && i.task.id === id) ?? overdueSpan.find((i) => i.task.id === id) ?? null, [items, overdueSpan]);
  const shown = useMemo(() => (show.tasks ? applyFilters(items, filters, { myId }) : []), [items, filters, myId, show.tasks]);
  // The lists by day (phone month, agenda, phone week): a task on its due day, and on its start day too.
  const byDay = useMemo(() => {
    const days = new Map<string, CalItem[]>();
    const add = (day: string, item: CalItem) => days.set(day, [...(days.get(day) ?? []), item]);
    for (const i of shown) {
      add(i.date, i);
      if (i.start && i.start !== i.date && (i.mode === 'bar' || i.mode === 'markers')) add(i.start, { ...i, key: `${i.key}:start`, date: i.start });
    }
    // Each day's most urgent first (as groupByDay orders a day): its list, and Previous / Next through it.
    const rank = calendarOrder(shown);
    const rankOf = (i: CalItem) => rank.get(i.key.replace(/:start$/, '')) ?? 0;
    for (const list of days.values()) list.sort((a, b) => rankOf(a) - rankOf(b));
    return days;
  }, [shown]);
  const rawMeetings = useMemo(() => (Array.isArray(meetingsQ.data) ? (meetingsQ.data as PanelMeeting[]) : []), [meetingsQ.data]);
  const meetingById = useMemo(() => new Map(rawMeetings.map((m) => [m.id, m])), [rawMeetings]);
  // 1.23.29: "My tasks" keeps the meetings I'm invited to and haven't declined too (invitedMeetingIds).
  const shownMeetings = useMemo(
    () => (show.meetings ? filterCalendarMeetings(meetingItems(rawMeetings, timeZone), filters, { myId, invitedIds: invitedMeetingIds(rawMeetings) }) : []),
    [rawMeetings, timeZone, filters, myId, show.meetings],
  );
  const meetingsByDay = useMemo(() => groupMeetingsByDay(shownMeetings), [shownMeetings]);
  const meetingEnd = useCallback((id: string) => meetingById.get(id)?.endAt ?? null, [meetingById]);
  const checklistByDay = useMemo(
    () => (show.tasks ? checklistItemsByDay(range.checklistItems, filters, { myId, today, projectStatus }) : new Map<string, never[]>()),
    [range, filters, myId, today, projectStatus, show.tasks],
  );
  const q = filters.q.trim().toLocaleLowerCase('en');
  // Planned time and reminders follow the project filter and the words (they belong to a task).
  const matchesExtra = useCallback(
    (x: { projectId: string; taskKey: string; taskTitle: string }) =>
      (!filters.projectId || x.projectId === filters.projectId) &&
      (filters.showArchived || projectStatus(x.projectId) !== 'ARCHIVED') &&
      (!q || x.taskTitle.toLocaleLowerCase('en').includes(q) || x.taskKey.toLocaleLowerCase('en').includes(q)),
    [filters.projectId, filters.showArchived, projectStatus, q],
  );
  const blocks = useMemo(() => (show.blocks ? (range.workBlocks ?? []).filter(matchesExtra) : []), [range, show.blocks, matchesExtra]);
  const reminders = useMemo(() => (show.reminders ? (range.reminders ?? []).filter(matchesExtra) : []), [range, show.reminders, matchesExtra]);
  const blocksByDay = useMemo(() => {
    const m = new Map<string, CalBlock[]>();
    for (const b of blocks) {
      const day = minutesAt(b.startAt, timeZone).day;
      m.set(day, [...(m.get(day) ?? []), b]);
    }
    return m;
  }, [blocks, timeZone]);
  const remindersByDay = useMemo(() => {
    const m = new Map<string, CalReminder[]>();
    for (const r of reminders) {
      const day = minutesAt(r.fireAt, timeZone).day;
      m.set(day, [...(m.get(day) ?? []), r]);
    }
    return m;
  }, [reminders, timeZone]);
  const shownTaskIds = useMemo(() => new Set(shown.map((i) => i.task.id)), [shown]);
  const layerItems = useMemo(() => {
    const list = buildLayerItems(layersQ.data, { events: show.events !== false, milestones: show.milestones !== false, bookings: show.bookings !== false && roomsOn, external: show.external !== false }, { taskShown: (id) => shownTaskIds.has(id), colorOf, timeZone });
    // The project filter: that project's events and dates (company-wide events, bookings and my calendars stay).
    const byProject = filters.projectId ? list.filter((l) => !l.projectId || l.projectId === filters.projectId) : list;
    // Department Management (design §4): the projects' departments narrow the project layers the same way (only removes).
    return keepProjectItems(byProject, dept.value, projects);
  }, [layersQ.data, show, roomsOn, shownTaskIds, colorOf, filters.projectId, timeZone, dept.value, projects]);
  // Clamped to the days on screen: a long all-day item shows on each visible day, whatever day it began.
  const layerByDay = useMemo(() => layersByDay(layerItems, timeZone, { from, to }), [layerItems, timeZone, from, to]);
  const canAddEvents = layersQ.data?.canAddEvents === true;
  const overdueItems = useMemo(() => {
    if (!overdueRows || !show.tasks) return [];
    const list = buildItems({ tasks: overdueRows, occurrences: [], series: [] }, { today, timeZone, projectStatus }).filter((i) => i.status === 'overdue');
    return applyFilters(list, filters, { myId });
  }, [overdueRows, today, timeZone, projectStatus, filters, myId, show.tasks]);
  // More overdue tasks than were read: the lists say how many in all and read the rest on "Show all". Review fix: the
  // rows read but hidden here (this page's own overdue check) are not counted — the count is what "Show all" can show.
  const lateTotal =
    overdueQ.data && overdueRows && overdueQ.data.total > overdueRows.length ? overdueQ.data.total - (overdueRows.length - overdueItems.length) : undefined;

  const projectOptions = useMemo(() => [{ value: '', label: t('All projects') }, ...projects.map(projectOption)], [projects, lang]);
  const assigneeOptions = useMemo(() => {
    const list = Array.isArray(dirQ.data) ? dirQ.data : [];
    return [{ value: '', label: t('Everyone') }, ...list.map((u) => ({ value: u.id, label: `${u.firstName} ${u.lastName}`.trim() || u.username, hint: `@${u.username}` }))];
  }, [dirQ.data, lang]);

  // ── The chosen day (the split view's list; the list under the calendar on a tablet or phone) ──
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = chosen && chosen >= from && chosen <= to ? chosen : cursor >= from && cursor <= to ? cursor : from;

  // ── Dialogs, panel and notices ──
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [createOn, setCreateOn] = useState<string | null>(null);
  const [meetingAt, setMeetingAt] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ day: string; minutes: number; at: { x: number; y: number } } | null>(null);
  const [plan, setPlan] = useState<{ day: string; minutes: number; task: TaskOption | null } | null>(null);
  const [remind, setRemind] = useState<Pick<ApiTask, 'id' | 'key' | 'title' | 'startDate' | 'dueDate'> | null>(null);
  const [blockOpen, setBlockOpen] = useState<CalBlock | null>(null);
  const [meetingMove, setMeetingMove] = useState<{ m: CalMeeting; startAt: string; endAt: string; hasEnd: boolean } | null>(null);
  const openTask = useOpenTask();
  const goTo = useNavigate();
  const [eventDialog, setEventDialog] = useState<EventDialogMode | null>(null);
  const [externalOpen, setExternalOpen] = useState<CalExternal | null>(null);
  // The calendar feed's link to an event (/calendar?event=…): opened once, if this person may see it.
  const [askedEvent] = useState(() => params.get('event'));
  useEffect(() => {
    if (!askedEvent) return;
    let live = true;
    calendarLayersApi(apiClient)
      .get(askedEvent)
      .then((event) => {
        if (live) setEventDialog({ kind: 'open', event });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [askedEvent]);
  /** A layer item clicked: an event opens its dialog; a milestone its task; a project date its project; a booking My bookings. */
  const openLayer = (item: LayerItem) => {
    if (item.kind === 'event' && item.event) setEventDialog({ kind: 'open', event: item.event });
    else if (item.kind === 'external' && item.external) setExternalOpen(item.external);
    else if (item.kind === 'milestone' && item.taskId) openTask(item.taskId);
    else if ((item.kind === 'start' || item.kind === 'end') && item.projectId) goTo(`/projects/${item.projectId}`);
    else if (item.kind === 'booking') goTo('/rooms?tab=mine');
  };
  const [choice, setChoice] = useState<{ item: SpanItem; to: string; run: (scope: MoveScope) => void } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.tone === 'error' ? 9000 : 8000);
    return () => clearTimeout(t);
  }, [toast]);
  const itemByKey = useCallback((key: string) => {
    const k = key.replace(/:start$/, '');
    return items.find((i) => i.key === k) ?? overdueSpan.find((i) => i.key === k) ?? null;
  }, [items, overdueSpan]);
  const preview = previewKey ? itemByKey(previewKey) : null;
  const fail = (text: string) => setToast({ tone: 'error', text });

  // ── A task's dates: shown at once, saved, undoable — and put back if the save fails ──
  const patchRange = (taskId: string, patch: DatesPayload | ApiTask) =>
    qc.setQueryData<CalendarRange>(rangeKey, (old) =>
      old
        ? {
            ...old,
            tasks: old.tasks.map((t) => (t.id === taskId ? patchTask(t, patch) : t)),
            spanning: (old.spanning ?? []).map((t) => (t.id === taskId ? patchTask(t, patch) : t)),
          }
        : old,
    );
  const refresh = () => {
    void invalidateTaskQueries(qc);
    void qc.invalidateQueries({ queryKey: ['calendar'] });
  };

  async function saveDates(task: ApiTask, payload: DatesPayload, words: { done: string; back: string }, opts: { undoable?: boolean } = {}) {
    // A refetch still running (from the last move) must not paint the old dates back over this one.
    await qc.cancelQueries({ queryKey: rangeKey });
    const snapshot = qc.getQueryData<CalendarRange>(rangeKey);
    patchRange(task.id, payload);
    try {
      const online = () => tasksApi(apiClient).update(task.id, payload);
      // Offline app (installed, no connection): a plain date move waits in the outbox (a repeat's needs the connection).
      const dates: Record<string, unknown> = {};
      if (payload.startDate !== undefined) dates.startDate = payload.startDate;
      if (payload.dueDate !== undefined) dates.dueDate = payload.dueDate;
      const result = payload.recurrenceRule ? await online() : await runOrQueue(taskUpdateAction(task.id, dates, online, task as unknown as Record<string, unknown>));
      if (result === 'queued') {
        setToast({ tone: 'moved', text: words.done });
        return;
      }
      const saved = result;
      patchRange(task.id, saved);
      refresh();
      setToast({
        tone: 'moved',
        text: words.done,
        undo:
          opts.undoable === false
            ? undefined
            : () => {
                setToast(null);
                void saveDates(saved, planDatesUndo(task, saved.version, payload), { done: words.back, back: words.done }, { undoable: false });
              },
      });
    } catch (err) {
      if (snapshot) qc.setQueryData(rangeKey, snapshot);
      fail(opts.undoable === false ? t('Couldn’t undo the move of {key} — {reason}.', { key: task.key, reason: reasonOf(err) }) : t('Couldn’t move {key} — {reason}. It’s back where it was.', { key: task.key, reason: reasonOf(err) }));
    }
  }

  /** "Moved RIG-12 to Fri 20 Nov – Tue 24 Nov." (+ "It will wait until …" for a task nobody has started — call 6). */
  const movedWords = (item: SpanItem, payload: DatesPayload, scope: MoveScope) => {
    const nextStart = payload.startDate !== undefined ? (payload.startDate ? dayOfValue(payload.startDate, timeZone) : null) : item.start;
    // 1.34.1 (review 7 Dec 2026, row 21): a cleared due date is said as cleared.
    if (payload.dueDate === null)
      return nextStart ? t('{key} has no due date now (it starts {day}).', { key: item.task.key, day: dayLabel(nextStart) }) : t('{key} has no due date now.', { key: item.task.key });
    const nextDue = payload.dueDate ? dayOfValue(payload.dueDate, timeZone) : item.due;
    const where =
      nextStart && nextDue && nextStart !== nextDue
        ? t('{from} – {to}', { from: dayLabel(nextStart), to: dayLabel(nextDue) })
        : nextDue
          ? dayLabel(nextDue)
          : nextStart
            ? t('start {day}', { day: dayLabel(nextStart) })
            : '';
    const repeats = item.task.recurrenceRule && payload.recurrenceRule ? scope : null;
    const moved =
      repeats === 'series'
        ? t('Moved {key} to {where} (and the occurrences after it).', { key: item.task.key, where })
        : repeats
          ? t('Moved {key} to {where} (this occurrence only).', { key: item.task.key, where })
          : t('Moved {key} to {where}.', { key: item.task.key, where });
    const wait = payload.startDate !== undefined ? waitWords(item.task, nextStart, today) : null;
    return wait ? `${moved} ${wait}` : moved;
  };
  const backWords = (item: SpanItem) => t('{key} is back where it was.', { key: item.task.key });

  /** A repeating newest copy whose due day moves asks "this occurrence / the series" first. */
  const withScope = (item: SpanItem, toDue: string | null, run: (scope: MoveScope) => void) => {
    if (toDue && toDue !== item.due && needsSeriesChoice(item.task)) setChoice({ item, to: toDue, run });
    else run('occurrence');
  };

  function shiftTask(item: SpanItem, days: number) {
    if (!days || !canReschedule(item)) return;
    withScope(item, item.due ? shiftDayKey(item.due, days) : null, (scope) => {
      const payload = planShift(item.task, days, scope, timeZone);
      void saveDates(item.task, payload, { done: movedWords(item, payload, scope), back: backWords(item) });
    });
  }
  function moveEdge(item: SpanItem, edge: 'start' | 'due', toDay: string) {
    if (!canReschedule(item)) return;
    if ((edge === 'start' ? item.start : item.due) === toDay) return;
    withScope(item, edge === 'due' ? toDay : null, (scope) => {
      const payload = planEdge(item.task, edge, toDay, timeZone, scope);
      if (!payload) return fail(edge === 'start' ? t('The start can’t be after the due date.') : t('The due date can’t be before the start.'));
      void saveDates(item.task, payload, { done: movedWords(item, payload, scope), back: backWords(item) });
    });
  }

  // ── Planned time (work blocks — owner 2) ──
  const sched = schedulingApi(apiClient);
  const taskOf = (id: string) => items.find((i) => i.kind === 'task' && i.task.id === id)?.task ?? null;
  const remindTaskOf = (r: CalReminder) => taskOf(r.taskId) ?? { id: r.taskId, key: r.taskKey, title: r.taskTitle, startDate: null, dueDate: null };
  const blockWords = (b: { startAt: string; endAt: string }) =>
    t('{day}, {from}–{to}', { day: dayLabel(minutesAt(b.startAt, timeZone).day), from: timeLabel(minutesAt(b.startAt, timeZone).minutes), to: timeLabel(minutesAt(b.endAt, timeZone).minutes) });
  const afterBlocks = (taskId: string) => {
    void qc.invalidateQueries({ queryKey: ['calendar'] });
    void qc.invalidateQueries({ queryKey: ['task-blocks', taskId] });
    void qc.invalidateQueries({ queryKey: ['workload'] });
  };
  async function addBlock(taskId: string, body: { userId?: string; startAt: string; endAt: string }, key: string, opts: { quiet?: boolean } = {}): Promise<string | null> {
    try {
      const b = await sched.addBlock(taskId, body);
      afterBlocks(taskId);
      if (opts.quiet) {
        setToast({ tone: 'moved', text: t('The planned time for {key} is back.', { key }) });
        return null;
      }
      setToast({
        tone: 'moved',
        text: b.userId !== myId ? t('Planned {key}: {when} for {name}.', { key, when: blockWords(b), name: b.userName }) : t('Planned {key}: {when}.', { key, when: blockWords(b) }),
        undo: () => {
          setToast(null);
          void sched
            .removeBlock(taskId, b.id)
            .then(() => {
              afterBlocks(taskId);
              setToast({ tone: 'moved', text: t('The planned time for {key} is removed.', { key }) });
            })
            .catch((err) => fail(t('Couldn’t remove the planned time — {reason}.', { reason: reasonOf(err) })));
        },
      });
      return null;
    } catch (err) {
      return t('Couldn’t plan the time — {reason}.', { reason: reasonOf(err) });
    }
  }
  async function moveBlock(b: CalBlock, next: { startAt: string; endAt: string }, opts: { quiet?: boolean } = {}) {
    if (!b.canChange) return;
    await qc.cancelQueries({ queryKey: rangeKey });
    const snapshot = qc.getQueryData<CalendarRange>(rangeKey);
    qc.setQueryData<CalendarRange>(rangeKey, (old) => (old ? { ...old, workBlocks: (old.workBlocks ?? []).map((x) => (x.id === b.id ? { ...x, ...next } : x)) } : old));
    try {
      await sched.moveBlock(b.taskId, b.id, next);
      afterBlocks(b.taskId);
      if (opts.quiet) return setToast({ tone: 'moved', text: t('The planned time for {key} is back where it was.', { key: b.taskKey }) });
      setToast({
        tone: 'moved',
        text: t('Planned time for {key}: {when}.', { key: b.taskKey, when: blockWords(next) }),
        undo: () => {
          setToast(null);
          void moveBlock({ ...b, ...next }, { startAt: b.startAt, endAt: b.endAt }, { quiet: true });
        },
      });
    } catch (err) {
      if (snapshot) qc.setQueryData(rangeKey, snapshot);
      fail(t('Couldn’t move the planned time — {reason}.', { reason: reasonOf(err) }));
    }
  }
  async function removeBlock(b: CalBlock) {
    try {
      await sched.removeBlock(b.taskId, b.id);
      afterBlocks(b.taskId);
      setToast({
        tone: 'moved',
        text: t('Removed the planned time for {key} ({when}).', { key: b.taskKey, when: blockWords(b) }),
        undo: () => {
          setToast(null);
          void addBlock(b.taskId, { userId: b.userId, startAt: b.startAt, endAt: b.endAt }, b.taskKey, { quiet: true }).then((err) => err && fail(err));
        },
      });
    } catch (err) {
      fail(t('Couldn’t remove the planned time — {reason}.', { reason: reasonOf(err) }));
    }
  }
  /** A task dropped into an hour: an hour of my time on it — or, when I'm not on it, ask whom it is for. */
  function planFromDrop(task: ApiTask, day: string, minutes: number) {
    const mine = (task.assignees ?? []).some((a) => a.id === myId);
    if (!mine) return setPlan({ day, minutes, task: { id: task.id, key: task.key, title: task.title } });
    const startAt = instantAt(day, minutes, timeZone);
    void addBlock(task.id, { startAt, endAt: new Date(Date.parse(startAt) + 3600_000).toISOString() }, task.key).then((err) => err && fail(err));
  }

  // ── Meetings (their organizer): a new time, the updated invitation sent by the meeting's own update ──
  async function moveMeeting(m: CalMeeting, next: { startAt: string; endAt: string | null }, opts: { undo?: boolean } = {}) {
    const full = meetingById.get(m.id);
    // A meeting without an end keeps none (it moves by its start alone, and Undo puts back exactly that).
    const hadEnd = !!full?.endAt;
    const before = { startAt: m.startAt, endAt: full?.endAt ?? null };
    try {
      await meetingsApi(apiClient).update(m.id, hadEnd && next.endAt ? next : { startAt: next.startAt });
      void qc.invalidateQueries({ queryKey: ['meetings'] });
      const count = full?.attendeeCount ?? 0;
      const sent = full?.invitesSentAt ? plural(count, { one: 'The updated invitation went to {count} person.', other: 'The updated invitation went to {count} people.' }) : '';
      const when = (x: { startAt: string; endAt: string | null }) => (x.endAt ? blockWords({ startAt: x.startAt, endAt: x.endAt }) : t('{day}, {time}', { day: dayLabel(minutesAt(x.startAt, timeZone).day), time: timeLabel(minutesAt(x.startAt, timeZone).minutes) }));
      const withSent = (s: string) => (sent ? `${s} ${sent}` : s);
      if (opts.undo) return setToast({ tone: 'moved', text: withSent(t('{title} is back at {when}.', { title: m.title, when: when(next) })) });
      setToast({
        tone: 'moved',
        text: withSent(t('Moved {title} to {when}.', { title: m.title, when: when(next) })),
        undo: () => {
          setToast(null);
          void moveMeeting({ ...m, startAt: next.startAt }, hadEnd ? before : { startAt: before.startAt, endAt: null }, { undo: true });
        },
      });
    } catch (err) {
      fail(t('Couldn’t move {title} — {reason}.', { title: m.title, reason: reasonOf(err) }));
    }
  }
  const askMeetingMove = (m: CalMeeting, startAt: string) => {
    if (needsInternet || !canDragMeeting(m, myId, now)) return;
    const end = meetingById.get(m.id)?.endAt ?? null;
    const next = meetingMovePlan({ startAt: m.startAt, endAt: end }, startAt);
    if (Date.parse(next.startAt) <= Date.now()) return fail(t('A meeting moves to a time still to come.'));
    setMeetingMove({ m, startAt: next.startAt, endAt: next.endAt, hasEnd: !!end });
  };

  // ── Drops ──
  function dropOnDay(payload: DragPayload, day: string) {
    if (payload.kind === 'task') {
      const item = taskItem(payload.id);
      if (!item) return;
      if (payload.grip === 'start') return moveEdge(item, 'start', day);
      if (payload.grip === 'due') return moveEdge(item, 'due', day);
      return shiftTask(item, daysBetween(payload.grabDay || item.date, day));
    }
    if (payload.kind === 'block') {
      const b = blocks.find((x) => x.id === payload.id);
      if (!b || payload.grip !== 'body') return;
      const at = minutesAt(b.startAt, timeZone);
      if (at.day !== day) void moveBlock(b, blockMovePlan(b, instantAt(day, at.minutes, timeZone)));
      return;
    }
    const m = shownMeetings.find((x) => x.id === payload.id);
    if (!m) return;
    const at = minutesAt(m.startAt, timeZone);
    if (at.day !== day) askMeetingMove(m, instantAt(day, at.minutes, timeZone));
  }
  function dropOnSlot(payload: DragPayload, day: string, minutes: number) {
    if (payload.kind === 'task') {
      const item = taskItem(payload.id);
      if (!item) return;
      // R12: due dates are days on this site — a ⚑ dropped on an hour sets the due day.
      if (payload.grip === 'due') return moveEdge(item, 'due', day);
      if (payload.grip === 'start') return moveEdge(item, 'start', day);
      if (item.status === 'done' || item.projectArchived) return;
      return planFromDrop(item.task, day, minutes);
    }
    if (payload.kind === 'block') {
      const b = blocks.find((x) => x.id === payload.id);
      if (!b) return;
      if (payload.grip === 'end') {
        const next = blockResizePlan(b, instantAt(day, minutes + 15, timeZone));
        if (next) void moveBlock(b, next);
        else fail(t('Planned time is at least 15 minutes.'));
        return;
      }
      void moveBlock(b, blockMovePlan(b, instantAt(day, minutes, timeZone)));
      return;
    }
    const m = shownMeetings.find((x) => x.id === payload.id);
    if (m) askMeetingMove(m, instantAt(day, minutes, timeZone));
  }

  // ── Keyboard moves (Alt + arrows), with the same Undo ──
  const keyMoveTask = (item: SpanItem, move: KeyMove) => {
    if (!move.days) return;
    if (move.edge === 'due' && item.due) return moveEdge(item, 'due', shiftDayKey(item.due, move.days));
    shiftTask(item, move.days);
  };
  const keyMoveBlock = (b: CalBlock, move: KeyMove) => {
    if (!b.canChange) return;
    if (move.edge === 'end') {
      const next = blockResizePlan(b, new Date(Date.parse(b.endAt) + move.minutes * 60_000).toISOString());
      if (next) void moveBlock(b, next);
      else fail(t('Planned time is at least 15 minutes.'));
      return;
    }
    void moveBlock(b, blockMovePlan(b, new Date(Date.parse(b.startAt) + (move.days * 24 * 60 + move.minutes) * 60_000).toISOString()));
  };
  const keyMoveMeeting = (m: CalMeeting, move: KeyMove) => askMeetingMove(m, new Date(Date.parse(m.startAt) + (move.days * 24 * 60 + move.minutes) * 60_000).toISOString());

  // ── Quick actions ──
  async function complete(item: CalItem) {
    const t = item.task;
    try {
      // Read fresh, as always; only the installed app without a connection uses the copy already read.
      const cached = wouldQueue() ? qc.getQueryData<ApiColumn[]>(['columns', t.projectId]) : undefined;
      const columns = cached ?? (await columnsApi(apiClient).list(t.projectId));
      const done = columns.find((c) => c.category === 'DONE');
      if (!done) return fail(tx('{key}’s project has no Done column.', { key: t.key }));
      // Offline app: mark-done waits in the outbox; a task that needs approval is moved online only.
      const online = () => moveTaskOnline(tasksApi(apiClient), t.id, done.id);
      const result = t.needsApproval ? await online() : await runOrQueue(taskMoveAction(t.id, done.id, online));
      if (result === 'queued') {
        setToast({ tone: 'moved', text: tx('Completed {key}.', { key: t.key }) });
        return;
      }
      const moved = result;
      refresh();
      const waits = approvalNotice(done.id, moved);
      setToast({
        tone: 'moved',
        text: waits ?? tx('Completed {key}.', { key: t.key }),
        undo:
          moved.columnId === t.columnId
            ? undefined
            : () => {
                setToast(null);
                // Offline app (fix round 1): reopening needs the server.
                if (needsInternet) return fail(NEEDS_INTERNET_NOW);
                void moveTaskOnline(tasksApi(apiClient), t.id, t.columnId)
                  .then(() => {
                    refresh();
                    setToast({ tone: 'moved', text: tx('{key} is open again.', { key: t.key }) });
                  })
                  .catch((err) => fail(tx('Couldn’t reopen {key} — {reason}.', { key: t.key, reason: reasonOf(err) })));
              },
      });
    } catch (err) {
      fail(tx('Couldn’t complete {key} — {reason}.', { key: t.key, reason: reasonOf(err) }));
    }
  }
  async function rsvp(m: PanelMeeting, response: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED' | 'PENDING') {
    if (!m.myAttendeeId) return;
    try {
      await meetingsApi(apiClient).updateAttendee(m.id, m.myAttendeeId, { response });
      void qc.invalidateQueries({ queryKey: ['meetings'] });
    } catch (err) {
      fail(t('Couldn’t save your answer — {reason}.', { reason: reasonOf(err) }));
    }
  }

  const canCreate = projects.some((p) => !isProjectArchived(p) && p.status !== 'COMPLETED');
  // N adds a task due on the day the calendar is showing (the chosen day in the split view).
  useShortcut('new', () => setCreateOn(split ? selected : cursor), { enabled: canCreate });
  const canDragTask = (item: CalItem) => canReschedule(item);
  const canAct = (item: CalItem) => item.kind === 'task' && item.status !== 'done' && !item.projectArchived;
  const canDragBlock = (b: CalBlock) => b.canChange;
  // Offline app (fix round 1): a meeting's new time is sent to its people at once — offline it can't be dragged.
  const canDragMeetingNow = (m: CalMeeting) => !needsInternet && canDragMeeting(m, myId, now);
  const taskOptions: TaskOption[] = useMemo(
    () =>
      items
        .filter((i) => i.kind === 'task' && i.status !== 'done' && !i.projectArchived)
        .map((i) => ({ id: i.task.id, key: i.task.key, title: i.task.title })),
    [items],
  );

  /** A day clicked: the split view lists it; otherwise its list opens in a dialog (a tablet or phone lists it below). */
  const selectDay = (day: string) => {
    setChosen(day);
    if (!split && !compactMonth) setOpenDay(day);
  };
  const viewProps: ViewProps = {
    today,
    weekStart,
    byDay,
    colorOf,
    // A task's "Starts" copy in a day list isn't dragged (it would move by the days from its due day).
    canDrag: (item) => !item.key.endsWith(':start') && canReschedule(item),
    onOpen: (item) => setPreviewKey(item.key),
    onOpenDay: selectDay,
    onDrop: (taskId, day) => {
      const item = taskItem(taskId);
      if (item) shiftTask(item, daysBetween(item.date, day));
    },
    meetingsByDay,
    checklistByDay,
    onOpenChecklistItem: (s) => openTask(s.taskId, undefined, { item: s.id }),
    layersByDay: layerByDay,
    layerChip: (l) => <LayerChip item={l} timeZone={timeZone} onOpen={openLayer} tall />,
  };
  const meta = (item: CalItem) => {
    const p = projectById.get(item.task.projectId);
    const who = item.task.assignees?.map((a) => a.name).join(', ');
    return [item.kind === 'task' ? null : t('Not created yet'), item.key.endsWith(':start') ? t('Starts') : null, p?.name, who].filter(Boolean).join(' · ');
  };

  const label = periodLabel(view, cursor, weekStart);
  const filtered = activeFilterCount(filters) > 0;
  const nothingShown = layerItems.length === 0 && shown.length === 0 && shownMeetings.length === 0 && blocks.length === 0 && reminders.length === 0 && [...checklistByDay.values()].every((l) => l.length === 0);
  const nothingText = filtered ? t('No tasks match these filters in {period}.', { period: label }) : t('Nothing is due in {period}.', { period: label });
  const clearButton = (
    <button type="button" onClick={() => navigate({ filters: DEFAULT_FILTERS })} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-brand hover:border-brand">
      {t('Clear filters')}
    </button>
  );
  // 1.23.29: the Agenda's own empty page — its days can't be clicked, so its words say so plainly and it
  // offers New task (the toolbar's "+ Task" is hidden on phones). Month, Week and Day keep their bar below.
  const nothing = (
    <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center">
      <p className="font-semibold text-ink">{filtered ? nothingText : t('Nothing planned in these days.')}</p>
      {filtered ? (
        <div className="mt-3">{clearButton}</div>
      ) : canCreate ? (
        <div className="mt-3">
          <Button onClick={() => setCreateOn(split ? selected : cursor)} className={TOUCH_TALL}>{t('New task')}</Button>
        </div>
      ) : null}
    </div>
  );
  const nothingBar = (
    <div className="flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-dashed border-line bg-surface px-4 py-1.5 text-sm">
      <p className="font-semibold text-ink">
        {nothingText}
        {!filtered && canCreate ? <span className="ms-1.5 font-normal text-ink-2">{t('Click a day to add a task on it.')}</span> : null}
      </p>
      {filtered ? clearButton : null}
    </div>
  );

  const closeDay = () => setOpenDay(null);
  const panelFor = (day: string, bare = false) => (
    <DayPanel
      day={day}
      today={today}
      timeZone={timeZone}
      items={shown}
      overdueBefore={overdueItems}
      lateTotal={show.tasks ? lateTotal : undefined}
      onShowAllLate={() => setAllLate(true)}
      meetings={meetingsByDay.get(day) ?? []}
      meetingOf={(id) => meetingById.get(id)}
      blocks={blocksByDay.get(day) ?? []}
      reminders={remindersByDay.get(day) ?? []}
      steps={checklistByDay.get(day) ?? []}
      dayOff={dayOff(day)}
      colorOf={colorOf}
      canCreate={canCreate}
      canDragTask={canDragTask}
      canAct={canAct}
      onNewTask={(d) => {
        closeDay();
        setCreateOn(d);
      }}
      onPlanTime={(d, item) => {
        closeDay();
        setPlan({ day: d, minutes: 9 * 60, task: item ? { id: item.task.id, key: item.task.key, title: item.task.title } : null });
      }}
      onRemind={(item) => {
        closeDay();
        setRemind(item.task);
      }}
      onOpenItem={(item) => {
        closeDay();
        setPreviewKey(item.key);
      }}
      onOpenTask={(id) => {
        closeDay();
        openTask(id);
      }}
      onComplete={(item) => void complete(item)}
      onOpenBlock={(b) => {
        closeDay();
        setBlockOpen(b);
      }}
      onOpenStep={(s) => {
        closeDay();
        openTask(s.taskId, undefined, { item: s.id });
      }}
      onOpenReminder={(r) => {
        closeDay();
        setRemind(remindTaskOf(r));
      }}
      onRsvp={(m, r) => void rsvp(m, r)}
      filtered={filtered}
      bare={bare}
      layers={layerByDay.get(day) ?? []}
      onOpenLayer={(l) => {
        closeDay();
        openLayer(l);
      }}
      onNewEvent={canAddEvents ? (d) => {
        closeDay();
        setEventDialog({ kind: 'new', day: d, projectId: filters.projectId || null });
      } : undefined}
    />
  );
  // Agenda: planned time and reminders after the day's tasks.
  const extrasFor = (day: string) => (
    <>
      {(blocksByDay.get(day) ?? []).map((b) => (
        <li key={`b:${b.id}`}>
          <BlockChip block={b} timeZone={timeZone} onOpen={setBlockOpen} draggable={false} />
        </li>
      ))}
      {(remindersByDay.get(day) ?? []).map((r) => (
        <li key={`r:${r.id}`}>
          <button
            type="button"
            onClick={() => setRemind(remindTaskOf(r))}
            aria-label={reminderName(r, timeZone)}
            className="flex min-h-6 w-full items-center gap-1 rounded-md border border-line px-1.5 text-start text-[11px] text-ink-2 hover:border-brand/60 touch-wide:min-h-[28px]"
          >
            <span className="text-warning">
              <BellIcon size={11} muted={r.state === 'muted'} />
            </span>
            <span className="tabular-nums font-semibold">{timeLabel(minutesAt(r.fireAt, timeZone).minutes)}</span>
            <span dir="auto" className="min-w-0 truncate">{r.taskTitle}</span>
          </button>
        </li>
      ))}
    </>
  );

  const step = (dir: 1 | -1) => navigate({ date: view === 'day' ? shiftDayKey(cursor, dir) : view === 'week' ? shiftDayKey(cursor, 7 * dir) : shiftMonth(cursor, dir) });
  const hourProps = {
    label,
    today,
    timeZone,
    now,
    items: shown,
    meetingsByDay,
    meetingEnd,
    checklistByDay,
    blocks,
    reminders,
    colorOf,
    projectName: (id: string) => projectById.get(id)?.name,
    dayOff,
    hours: working.data?.hours ?? null,
    selected: split ? selected : null,
    canDragTask,
    canDragBlock,
    canDragMeeting: canDragMeetingNow,
    onOpenItem: (item: SpanItem) => setPreviewKey(item.key),
    onOpenBlock: setBlockOpen,
    onRemoveBlock: (b: CalBlock) => void removeBlock(b),
    onOpenStep: (s: { taskId: string; id: string }) => openTask(s.taskId, undefined, { item: s.id }),
    // A week's day heading: the split view lists it; otherwise that day's hours open.
    onSelectDay: (day: string) => (view === 'week' && !split ? navigate({ view: 'day', date: day }) : setChosen(day)),
    onSlot: (day: string, minutes: number, at: { x: number; y: number }) => setSlot({ day, minutes, at }),
    onDropDay: dropOnDay,
    onDropSlot: dropOnSlot,
    onKeyMoveTask: keyMoveTask,
    onKeyMoveBlock: keyMoveBlock,
    onKeyMoveMeeting: keyMoveMeeting,
    fit,
    layers: layerItems,
    onOpenLayer: openLayer,
  };

  // Pending: loading, or waiting for the person's choices (the Team view changes what is asked).
  const calendar = rangeQ.isPending ? (
    <div role="status" aria-label={t('Loading the calendar')} className={`grid grid-cols-7 gap-1.5 ${fit ? 'min-h-0 flex-1 grid-rows-5' : ''}`}>
      {Array.from({ length: 35 }).map((_, i) => <div key={i} className={`skeleton rounded-lg ${fit ? 'min-h-0' : 'h-24'}`} />)}
    </div>
  ) : rangeQ.isError && !rangeQ.data ? (
    <div role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-6 text-center text-sm text-danger">
      {t('Couldn’t load the calendar.')}{' '}
      <button type="button" onClick={() => void rangeQ.refetch()} className="font-semibold underline">{t('Retry')}</button>
    </div>
  ) : (
    <div className={`flex flex-col gap-2.5 transition-opacity ${fit ? 'min-h-0 flex-1' : ''} ${rangeQ.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={rangeQ.isFetching || undefined}>
      {view !== 'agenda' && nothingShown ? nothingBar : null}
      {view === 'month' ? (
        compactMonth ? (
          <MobileMonth key={cursor.slice(0, 7)} cursor={cursor} p={viewProps} label={label} renderDayList={(day) => panelFor(day)} />
        ) : (
          <div className="min-h-0 flex-1">
            <MonthGrid
              cursor={cursor}
              label={label}
              weekStart={weekStart}
              today={today}
              timeZone={timeZone}
              items={shown}
              meetingsByDay={meetingsByDay}
              checklistByDay={checklistByDay}
              blocksByDay={blocksByDay}
              remindersByDay={remindersByDay}
              colorOf={colorOf}
              dayOff={dayOff}
              selected={split ? selected : null}
              lines={lines}
              canDragTask={canDragTask}
              canDragBlock={canDragBlock}
              onOpenItem={(item) => setPreviewKey(item.key)}
              onOpenBlock={setBlockOpen}
              onOpenStep={(s) => openTask(s.taskId, undefined, { item: s.id })}
              onSelectDay={selectDay}
              // Calendar integration: whoever may add an event gets the day's list (+ Task, + Event) on an empty day.
              onEmptyDay={(day) => (canAddEvents ? selectDay(day) : canCreate ? setCreateOn(day) : selectDay(day))}
              layersByDay={layerByDay}
              onOpenLayer={openLayer}
              onDrop={dropOnDay}
              onKeyMoveTask={keyMoveTask}
              onKeyMoveBlock={keyMoveBlock}
            />
          </div>
        )
      ) : view === 'week' ? (
        phone ? (
          <WeekView cursor={cursor} p={viewProps} phone meta={meta} fit={false} />
        ) : (
          <div className={fit ? 'min-h-0 flex-1' : ''}>
            <HourGrid days={weekDays(cursor, weekStart)} {...hourProps} />
          </div>
        )
      ) : view === 'day' ? (
        <div className={`flex flex-col gap-2.5 ${fit ? 'min-h-0 flex-1' : ''}`}>
          <div className={fit ? 'min-h-0 flex-1' : ''}>
            <HourGrid days={[cursor]} {...hourProps} />
          </div>
          {split ? null : panelFor(cursor)}
        </div>
      ) : (
        <div className={fit ? '-me-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pe-2' : ''}>
          <AgendaView from={from} to={to} p={viewProps} overdue={overdueItems} overdueTotal={show.tasks ? lateTotal : undefined} onShowAllOverdue={() => setAllLate(true)} meta={meta} empty={nothing} extraDays={[...blocksByDay.keys(), ...remindersByDay.keys()]} renderExtras={extrasFor} />
        </div>
      )}
    </div>
  );

  /** 1.24.3 Download PDF: each visible day's meetings and tasks as the page shows them, and the filters in words. */
  const calendarPdfAsk = (): CalendarPdfAsk => {
    const days: CalendarPdfAsk['days'] = [];
    for (let d = from; d <= to; d = shiftDayKey(d, 1)) {
      const items = [
        ...(meetingsByDay.get(d) ?? []).map((m) => ({ kind: 'meeting' as const, id: m.id })),
        ...(byDay.get(d) ?? []).map((i) => ({ kind: 'task' as const, id: i.task.id, status: i.status })),
      ];
      if (items.length) days.push({ day: d, items });
    }
    const word = (list: { value: string; label: string }[], v: string) => list.find((o) => o.value === v)?.label ?? v;
    const filterWords = [
      filters.projectId ? t('Project: {name}', { name: word(projectOptions, filters.projectId) }) : '',
      filters.assigneeId ? t('Assignee: {name}', { name: word(assigneeOptions, filters.assigneeId) }) : '',
      filters.mine ? t('My tasks') : '',
      filters.q.trim() ? t('Search: “{words}”', { words: filters.q.trim() }) : '',
      filters.statuses.length ? t('Status: {list}', { list: listJoin(filters.statuses.map((x) => t(PDF_STATUS_WORDS[x] ?? x))) }) : '',
      filters.priorities.length ? t('Priority: {list}', { list: listJoin(filters.priorities.map((x) => (currentLang() === 'en' ? x.charAt(0) + x.slice(1).toLowerCase() : t(PRIORITY_LABEL[x as keyof typeof PRIORITY_LABEL] ?? x)))) }) : '',
      filters.showCompleted ? '' : t('Completed hidden'),
      filters.showArchived ? t('With archived projects') : '',
      filters.showProjected ? '' : t('Repeats to come hidden'),
      show.tasks ? '' : t('Tasks hidden'),
      show.meetings && filters.showMeetings ? '' : t('Meetings hidden'),
      team && range.team?.available ? t('Team view') : '',
    ].filter(Boolean);
    return { view, from, to, team: !!(team && range.team?.available), filters: filterWords, days };
  };

  return (
    <div
      ref={pageRef}
      className={`flex flex-col gap-2.5 ${fit ? 'page-fill' : ''}`}
      style={fit && pageTop !== null ? ({ '--page-top': `${pageTop}px` } as React.CSSProperties) : undefined}
    >
      {/* The title, the period and its controls on one line; the filters, Show and the legend on the next. */}
      <div className="relative z-20 flex flex-none flex-wrap items-center gap-x-4 gap-y-2 animate-fade-in-up">
        <PageTitle eyebrow={t('Workspace')} title={t('Calendar')} learn="calendar" className="flex-none" />
        <CalendarToolbar
          view={view}
          onView={(v) => navigate({ view: v, ...(v === 'day' && chosen ? { date: selected } : {}) })}
          period={label}
          unit={view === 'week' ? 'week' : view === 'day' ? 'day' : 'month'}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          onToday={() => {
            setChosen(today);
            navigate({ date: null });
          }}
          cursor={cursor}
          onGoTo={(d) => {
            setChosen(d);
            navigate({ date: d });
          }}
          onNew={canCreate ? () => setCreateOn(split ? selected : cursor) : undefined}
          newDayLabel={dayLabel(split ? selected : cursor, { day: 'numeric', month: 'short' })}
          layout={wide && view !== 'agenda' ? prefs.layout : undefined}
          onLayout={(l) => savePrefs.mutate({ layout: l })}
        />
        {/* 1.24.3: the view and its days as shown (filters and Show applied), the filters in words. */}
        {canAddEvents ? (
          <Button variant="secondary" data-new-event onClick={() => setEventDialog({ kind: 'new', day: split ? selected : cursor, projectId: filters.projectId || null })} className={TOUCH_TALL}>
            {t('New event')}
          </Button>
        ) : null}
        <DownloadPdfButton make={() => pagePdfApi(apiClient).calendar(calendarPdfAsk())} fallbackName="Calendar.pdf" disabled={!rangeQ.data} />
      </div>
      <div className="relative z-20 flex-none">
        <CalendarFilterBar
          filters={filters}
          onChange={(f) => navigate({ filters: f })}
          projectOptions={projectOptions}
          assigneeOptions={assigneeOptions}
          compact={phone}
          trailing={
            <div className="flex items-center gap-2">
              {/* Offline app (fix round 1): Show and Team are remembered on the server — they need internet. */}
              <NeedsInternetArea>
              <DepartmentFilter value={dept.value} onChange={dept.change} departments={dept.departments} compact note={t('Narrows project events, milestones and project dates. Tasks and meetings stay.')} />
              <ShowMenu show={show} layers={{ bookings: roomsOn, external: (Array.isArray(linksQ.data) ? linksQ.data.length : 0) > 0 }} onShow={(patch) => savePrefs.mutate({ show: patch })} team={range.team ? { available: range.team.available, on: prefs.team && range.team.available } : undefined} onTeam={(on) => savePrefs.mutate({ team: on })} />
              </NeedsInternetArea>
              <LegendButton timeNote={ownTimeZone ? t('Dates in {zone} (your setting)', { zone: zoneName(ownTimeZone) }) : t('Dates in {zone} (company time)', { zone: zoneName(timeZone) })} />
            </div>
          }
        />
      </div>

      {split ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22rem] gap-3 2xl:grid-cols-[minmax(0,1fr)_25rem]">
          <div className="flex min-h-0 flex-col">{calendar}</div>
          <aside aria-label={t('The chosen day')} className="-me-1 min-h-0 overflow-y-auto overscroll-contain pe-1">
            {panelFor(selected)}
          </aside>
        </div>
      ) : (
        calendar
      )}

      {openDay ? (
        <Shell label={fullDayLabel(openDay)} onClose={closeDay} wide>
          <div className="flex flex-none items-center justify-end border-b border-line px-3 py-2">
            <button type="button" onClick={closeDay} aria-label={t('Close')} className="grid h-9 w-9 place-items-center rounded-lg text-ink-2 hover:bg-ground hover:text-ink">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{panelFor(openDay, true)}</div>
        </Shell>
      ) : null}
      {preview ? (
        <TaskPreview
          item={preview}
          today={today}
          timeZone={timeZone}
          project={projectById.get(preview.task.projectId) ?? null}
          movable={canReschedule(preview)}
          onMove={(toDay, scope) => {
            setPreviewKey(null);
            const payload = planEdge(preview.task, 'due', toDay, timeZone, scope);
            if (!payload) return fail(t('The due date can’t be before the start.'));
            void saveDates(preview.task, payload, { done: movedWords(preview, payload, scope), back: backWords(preview) });
          }}
          onMoveDates={(startDay, dueDay, scope) => {
            setPreviewKey(null);
            // 1.34.1 (review 7 Dec 2026, rows 21 + 25): one planner, tested in calendar-plan.test.ts.
            const payload = planDateChange(preview, startDay, dueDay, timeZone, scope);
            if (!payload) return fail(t('The start can’t be after the due date.'));
            void saveDates(preview.task, payload, { done: movedWords(preview, payload, scope), back: backWords(preview) });
          }}
          waitNote={(startDay) => waitWords(preview.task, startDay, today)}
          onPlanTime={
            canAct(preview)
              ? () => {
                  setPreviewKey(null);
                  setPlan({ day: preview.due ?? preview.start ?? today, minutes: 9 * 60, task: { id: preview.task.id, key: preview.task.key, title: preview.task.title } });
                }
              : undefined
          }
          onRemind={
            preview.kind === 'task' && preview.status !== 'done'
              ? () => {
                  setPreviewKey(null);
                  setRemind(preview.task);
                }
              : undefined
          }
          onOpenTask={(id) => {
            setPreviewKey(null);
            openTask(id, (byDay.get(preview.date) ?? []).map((i) => i.task.id));
          }}
          onClose={() => setPreviewKey(null)}
        />
      ) : null}
      {choice ? (
        <MoveChoiceDialog
          item={choice.item}
          to={choice.to}
          onMove={(scope) => {
            const c = choice;
            setChoice(null);
            c.run(scope);
          }}
          onClose={() => setChoice(null)}
        />
      ) : null}
      {eventDialog ? <EventDialog mode={eventDialog} timeZone={timeZone} onClose={() => setEventDialog(null)} onChanged={() => void qc.invalidateQueries({ queryKey: ['calendar', 'layers'] })} /> : null}
      {externalOpen ? <ExternalEventDialog event={externalOpen} timeZone={timeZone} onClose={() => setExternalOpen(null)} /> : null}
      {createOn ? <NewTaskModal defaultDueDate={createOn} onClose={() => setCreateOn(null)} onCreated={() => refresh()} /> : null}
      {meetingAt ? (
        <MeetingFormModal defaultStart={meetingAt} defaultProjectId={filters.projectId || undefined} onClose={() => setMeetingAt(null)} onSaved={() => void qc.invalidateQueries({ queryKey: ['meetings'] })} />
      ) : null}
      {slot ? (
        <SlotMenu
          at={slot.at}
          day={slot.day}
          minutes={slot.minutes}
          onClose={() => setSlot(null)}
          onMeeting={() => {
            setMeetingAt(instantAt(slot.day, slot.minutes, timeZone));
            setSlot(null);
          }}
          onPlan={() => {
            setPlan({ day: slot.day, minutes: slot.minutes, task: null });
            setSlot(null);
          }}
          onEvent={canAddEvents ? () => {
            setEventDialog({ kind: 'new', day: slot.day, projectId: filters.projectId || null });
            setSlot(null);
          } : undefined}
        />
      ) : null}
      {plan ? (
        <PlanTimeDialog
          task={plan.task}
          options={taskOptions}
          day={plan.day}
          minutes={plan.minutes}
          timeZone={timeZone}
          people={people}
          onClose={() => setPlan(null)}
          onSave={async (taskId, body) => {
            const key = taskOptions.find((o) => o.id === taskId)?.key ?? plan.task?.key ?? '';
            const err = await addBlock(taskId, body, key);
            if (!err) setPlan(null);
            return err;
          }}
        />
      ) : null}
      {remind ? <RemindDialog task={remind} timeZone={timeZone} people={people} onClose={() => setRemind(null)} onChanged={(text) => setToast({ tone: 'moved', text })} /> : null}
      {blockOpen ? (
        <BlockDialog
          block={blockOpen}
          timeZone={timeZone}
          onClose={() => setBlockOpen(null)}
          onMove={(startAt, endAt) => {
            const b = blockOpen;
            setBlockOpen(null);
            void moveBlock(b, { startAt, endAt });
          }}
          onRemove={() => {
            const b = blockOpen;
            setBlockOpen(null);
            void removeBlock(b);
          }}
          onOpenTask={() => {
            const b = blockOpen;
            setBlockOpen(null);
            openTask(b.taskId);
          }}
        />
      ) : null}
      {meetingMove ? (
        <MeetingMoveDialog
          title={meetingMove.m.title}
          startAt={meetingMove.startAt}
          endAt={meetingMove.endAt}
          invitesSent={!!meetingById.get(meetingMove.m.id)?.invitesSentAt}
          people={meetingById.get(meetingMove.m.id)?.attendeeCount ?? 0}
          timeZone={timeZone}
          onClose={() => setMeetingMove(null)}
          series={meetingMove.m.recurring}
          onConfirm={(startAt, endAt) => {
            const { m, hasEnd } = meetingMove;
            setMeetingMove(null);
            void moveMeeting(m, { startAt, endAt: hasEnd ? endAt : null });
          }}
        />
      ) : null}

      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div
            role={toast.tone === 'error' ? 'alert' : 'status'}
            aria-labelledby="calendar-toast-text"
            className={`pointer-events-auto flex max-w-lg items-center gap-3 rounded-xl border bg-surface px-4 py-2.5 text-sm text-ink shadow-lift ${toast.tone === 'error' ? 'border-danger/40' : 'border-line'}`}
          >
            <span id="calendar-toast-text" className="min-w-0 flex-1">{toast.text}</span>
            {toast.undo ? (
              <button type="button" onClick={toast.undo} className="rounded-lg px-2 py-1 font-semibold text-brand hover:bg-brand/10">{t('Undo')}</button>
            ) : null}
            <button type="button" onClick={() => setToast(null)} aria-label={t('Dismiss')} className="text-ink-2 hover:text-ink">✕</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
