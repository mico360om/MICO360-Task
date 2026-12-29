import { useEffectiveAdmin } from '../../lib/manager-view';
import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { pagePdfApi } from '../../api/page-pdfs';
import { BoardExcelMenu } from '../board-excel/BoardExcelMenu';
import { DownloadPdfButton } from '../ui/DownloadPdfButton';
import { guestCategoryWords } from '../../lib/page-pdf-words';
import { columnsApi, type ApiColumn } from '../../api/columns';
import { isStartCancelled, tasksApi, type ApiTask } from '../../api/tasks';
import type { ApiProject } from '../../api/projects';
import { shiftKey, formatKeyLabel, relativeKeyHint } from '../../lib/board-date';
import { todayKey as companyTodayKey } from '../../lib/due-date';
import { useCompanyTimeZone } from '../../lib/company-clock';
import { useOpenTask } from '../../lib/useOpenTask';
import { ApiError } from '../../lib/api-client';
import { enqueueOffline, forgetQueuedMoves } from '../../lib/offline-replay';
import { runOrQueue, taskMoveAction } from '../../lib/offline/task-actions';
import { allBoardFromCopy, boardFromCopy, failedWithoutCopy, orFromCopy } from '../../lib/offline/offline-copy';
import { useAuthStore } from '../../stores/auth-store';
import { invalidateTaskQueries } from '../../lib/task-cache';
import { approvalNotice } from '../../lib/approvals';
import { ALL_PROJECTS, BOARD_FIT_QUERY, boardFilterRows, boardProjects, composeAllProjectsBoard, composeBoard, filterBoard, fullColumnIndex, markCardFields, markNeedsCategory, moveTaskInBoard, reorderColumnInBoard, statusOfBoardColumn, targetColumnFor } from '../../lib/board';
import { useTaskFieldsOf } from '../../lib/useProjectTaskFields';
import { STATUS_META, type TaskCategory } from '../../lib/taskStatus';
import { BoardPeople } from './BoardPeople';
import type { KanbanColumnData } from '../KanbanColumn';
import { KanbanBoard } from '../KanbanBoard';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useIsPhone } from '../../lib/phone';
import { useFrameOffset } from '../../lib/useFrameOffset';
import { ColumnManager } from '../ColumnManager';
import { ColumnWidthButton } from './ColumnWidthButton';
import { TaskFormDialog } from '../task-form/TaskFormDialog';
import { loadWithRecovery } from '../../lib/update-recovery';
import { cardMayRemind } from '../../lib/task-remind';

import { Button } from '../ui/Button';
import { GuestCategoryFilterBoxes, type GuestCategoryFilterState } from '../GuestCategoryFilters';
import { FieldFilters, activeFieldFilters, type FieldFilterState } from '../task-fields/FieldFilters';
import { fieldColumns, matchesFieldFilters } from '../../lib/task-field-columns';
import { EMPTY_GUEST_CATEGORY_FILTERS, projectCategoryChoices } from '../../lib/guest-category-filter';
import { useProjectCategories } from '../../lib/useProjectCategories';
import { useBoardRealtime, type BoardEvent } from '../../lib/useBoardRealtime';
import { LoadError } from '../ui/LoadError';
import { MoveTaskDialog, useMoveTargets, type MoveTaskRef } from '../MoveTaskDialog';
import { EmptyState } from '../ui/EmptyState';
import { TOUCH_SQUARE, TOUCH_TALL } from '../../lib/touch';
import type { CardMenuItem } from './CardMenu';
import { moveAvailability, movedText } from '../../lib/task-move';
import { useMyProjectsOnly } from '../../lib/useMyProjectsOnly';
import { MyProjectsLine } from '../projects/MyProjectsLine';
import { isArchivedRefusal } from '../../stores/archived-notice-store';
import { READ_ONLY_NOTICE, type ProjectReadOnly } from '../../lib/project-archive';
import { TaskTable } from '../data-table/TaskTable';
import { VIEW_ICONS, ViewSwitch } from '../data-table/ViewSwitch';
import { useViewChoice } from '../data-table/hooks';
import { MonthBar, PERIODS } from './MonthBar';
import { useBoardPeriod } from './useBoardPeriod';
import { nearestMonth, type MonthClock } from '../../lib/board-month';
import { countCards, currentMonth, emptyMonthText, hideCards, monthCards, monthTitle, monthWord, undatedKeys, withMonthDates } from '../../lib/month-view';
import { StarredEmpty, StarredFilterButton, useStarredFilter } from '../stars/StarredFilter';
import { useStars } from '../stars/stars-context';
import { taskRef, useBulkSelection } from '../../lib/bulk-selection';
import { taskIdsOfLiveEvent } from '../../lib/bulk-words';
import type { BoardSelect } from '../KanbanColumn';
import { BulkTools } from '../bulk/BulkTools';
import { boardSearchDocs, matchesBoardSearch, readBoardSearch, searchBoard } from '../../lib/board-search';
import { everythingAddress } from '../../lib/search-everything';
import { BoardSearchBox } from './BoardSearchBox';
import { ORDER_NOT_SAVED, canReorderCards, moveThenOrder } from './board-move';
import { useBoardSearchWords, useLeavingCards } from './useBoardSearch';
import { ProjectStrip } from './ProjectStrip';
import { projectHealthKey } from '../../api/project-health';
import { NEEDS_INTERNET, NeedsInternetError, useNeedsInternet } from '../../lib/offline/online-only';
import { NeedsInternet } from '../offline/NeedsInternet';
import { announceNeedsInternet } from '../offline/NeedsInternetNotice';
// `tx`: this file names its tasks `t` (lib/i18n's t()).
import { msg, t as tx } from '../../lib/i18n';

// Send reminder (20 Dec 2026): its own chunk, loaded when the dialog opens.
const SendReminderDialog = lazy(loadWithRecovery(() => import('../task-remind/SendReminderDialog')));
/** Fix round 1: the offline board's words. */
const OFFLINE_BOARD_NOTE = msg('Offline — showing every synced task');
const ORDER_NEEDS_INTERNET = msg('Order changes need internet.');

/** The board's columns and cards — and (1.23.0, for its Table view) the project's columns and tasks as the server sent them. */
type BoardData = { columns: KanbanColumnData[]; idByKey: Record<string, string>; apiColumns?: ApiColumn[]; tasks?: ApiTask[] };
type MoveVars = { id: string; toColumnId: string; taskKey: string; toIndex: number; orderedIds: string[] };

/** Offline (the installed app keeps the move to send later; a tab queues it in the old queue): what the board says. */
const OFFLINE_MOVE = msg('You’re offline — the move was saved and will sync when you reconnect.');

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);
// Admin-triggered carry-forward runs at most once per app session (the server sweep handles the rest).
let carriedThisSession = false;
const NO_PROJECTS: ReadonlySet<string> = new Set();
/** No search: no card's text is read. */
const NO_DOCS: ReadonlyMap<string, string> = new Map();
const VIEWS = [
  { value: 'board' as const, label: msg('Board'), icon: VIEW_ICONS.board },
  { value: 'table' as const, label: msg('Table'), icon: VIEW_ICONS.table },
];

export interface BoardProps {
  /** The project whose board this is, or ALL_PROJECTS (every project's, under six statuses); undefined: none (yet). */
  projectId: string | undefined;
  /** The projects the board knows: the shown project among them, and All projects shows these (less `hiddenProjects`). */
  projects: ApiProject[];
  /** The page's list of projects (the Board page's): still loading, failed. Absent: the project is already there. */
  list?: { loading: boolean; failed: boolean; retry: () => void };
  /** The page is still fetching the project its link named: no other board flashes up meanwhile. */
  linking?: boolean;
  /** All projects: the projects the person left out. */
  hiddenProjects?: ReadonlySet<string>;
  /** All projects: the projects the page's Department filter leaves out, and its words for the PDF (Department Management). */
  departmentLeftOut?: { ids: ReadonlySet<string>; words: string };
  /**
   * The page's own header (the Board page: its title and project picker), given the board's buttons
   * (Manage columns; s137: New task is the top bar's) to place among its actions. Without one — a project page's Board tab,
   * under the project's own header — the buttons sit at the end of the board's day row.
   */
  header?: (actions: ReactNode) => ReactNode;
  /** This person was taken off the board's project (after the board has said so). */
  onRemoved?: () => void;
  /**
   * 1.22.3 review: the project takes no changes — archived (or all its companies), or completed; the
   * same rule as the project page's New task (lib/project-archive projectReadOnly). Its board is there
   * to look at: no New task, column "+", Manage columns, card menu or dragging, and it says why.
   */
  readOnly?: ProjectReadOnly | null;
  /**
   * 1.23.0: where Board | Table is remembered for the person — the Board page's own (the default), or a
   * project page's Board tab's ('project-board'); its table remembers its sort, filters and columns there too.
   */
  viewPlace?: 'board' | 'project-board';
  /**
   * The Kanban Board page (owner, 10 Nov): a slim line of the chosen project's basics above the columns
   * (components/board/ProjectStrip). Not on All projects; a project page's Board tab has the project's own header.
   */
  projectStrip?: boolean;
}

/**
 * The Kanban board (1.22.3: one board for the Board page and a project page's Board tab): a project's
 * columns for a day — cards dragged between them, a task added to a column, a card opening in the
 * task panel (Previous / Next follow the columns), the people strip, column management, live
 * updates and the N shortcut — or, on the Board page, All projects under six shared statuses.
 */
export function Board({ projectId, projects, list, linking = false, hiddenProjects = NO_PROJECTS, departmentLeftOut, header, onRemoved, readOnly = null, viewPlace = 'board', projectStrip = false }: BoardProps) {
  const qc = useQueryClient();
  // Manager View (owner, 10 Nov): the board's settings (columns, team) only for a project they run, and no
  // carry-forward run from here (the server refuses it then; the nightly one still runs).
  const settingsAdmin = useEffectiveAdmin();
  // A card's task opens in the app shell's task panel, through ?task= in the address (reload, Back, a shared link).
  const openTask = useOpenTask();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const [manageColumns, setManageColumns] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [newTaskColumn, setNewTaskColumn] = useState('');
  const [newTaskStatus, setNewTaskStatus] = useState<TaskCategory | undefined>(undefined);
  const [moveError, setMoveError] = useState(false);
  // 1.23.0: the board, or its day's tasks as a table (changed in place).
  const [view, setView] = useViewChoice(`${viewPlace}.view`, ['board', 'table'] as const, 'board');
  const [columnError, setColumnError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A card's "Move to another project…": the task being moved, then what happened.
  const [movingTask, setMovingTask] = useState<MoveTaskRef | null>(null);
  // Send reminder (20 Dec 2026): the card whose assignees are being reminded.
  const [remindingTask, setRemindingTask] = useState<MoveTaskRef | null>(null);
  const myUserId = useAuthStore((s) => s.user?.id);
  const isClientUser = useAuthStore((s) => s.isClient());
  const isAdminUser = useAuthStore((s) => s.isAdmin());
  const [movedToast, setMovedToast] = useState<string | null>(null);
  // Duplicate Task: a card's "Duplicate…" — the New task form, filled in from that task.
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  useEffect(() => {
    if (!movedToast) return;
    const t = setTimeout(() => setMovedToast(null), 6000);
    return () => clearTimeout(t);
  }, [movedToast]);
  const myOnly = useMyProjectsOnly();
  const isAll = projectId === ALL_PROJECTS;
  const project = isAll ? undefined : projects.find((p) => p.id === projectId);
  // A read-only project's board (never All projects, whose projects are all open ones).
  const locked = !isAll && Boolean(projectId) && readOnly !== null;
  const shownProjects = useMemo(() => boardProjects(projects), [projects]);
  const listLoading = list?.loading ?? false;
  const removed = useRef(onRemoved);
  removed.current = onRemoved;

  // Per-date boards: view one calendar day at a time (default today, in the company time zone).
  const timeZone = useCompanyTimeZone();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const todayKey = companyTodayKey(timeZone);
  const boardDate = selectedDate ?? todayKey;
  // Month view: Day (the board's day, as above) or Month — start, due and completion dates only (lib/board-month).
  const thisMonth = currentMonth(timeZone);
  const { period, month, choosePeriod, chooseMonth } = useBoardPeriod(viewPlace, thisMonth);
  const isMonth = period === 'month';
  const monthClock = useMemo<MonthClock>(() => ({ timeZone, today: todayKey }), [timeZone, todayKey]);
  const [showUndated, setShowUndated] = useState(false);
  // A task saved or moved out of the month shown: where it went, and a way there.
  const [elsewhere, setElsewhere] = useState<{ text: string; month: string; from: string; projectId: string | undefined } | null>(null);
  const boardKey = isMonth ? ['board', projectId, 'month', month] : ['board', projectId, boardDate];
  /** In the month view, a task that left the month says where it is now ("Saved — it’s in Dec."). */
  const tellWhere = (t: ApiTask | undefined, said: (word: string) => string) => {
    const there = isMonth && t ? nearestMonth(t, month, monthClock) : null;
    if (there) setElsewhere({ text: said(monthWord(there, month)), month: there, from: month, projectId });
  };

  // Auto carry-forward: when an admin opens today's board, run the sweep once so any still-open tasks
  // from previous days appear immediately (the server also sweeps on start-up + hourly for everyone).
  useEffect(() => {
    if (!settingsAdmin || boardDate !== todayKey || carriedThisSession) return;
    carriedThisSession = true;
    tasksApi(apiClient)
      .runCarryForward()
      .then((res) => { if (res.carried > 0) qc.invalidateQueries({ queryKey: ['board'] }); })
      .catch(() => { carriedThisSession = false; });
  }, [settingsAdmin, boardDate, todayKey, qc]);

  const columnsQ = useQuery({
    queryKey: ['columns', projectId, 'counts'], // s137: its own entry (the plain list is cached elsewhere); invalidating ['columns', id] refreshes it too
    enabled: Boolean(projectId) && !isAll && manageColumns,
    // s137: with each column's task count (the Tasks column, and why Delete waits).
    queryFn: () => columnsApi(apiClient).listCounted(projectId as string),
  });

  const refreshBoard = () => {
    qc.invalidateQueries({ queryKey: ['columns', projectId] });
    qc.invalidateQueries({ queryKey: ['board', projectId] });
  };
  /** Run a column change; a rejection (e.g. deleting a column that still has tasks) is shown, never swallowed. */
  async function columnAction(fn: () => Promise<unknown>) {
    setColumnError(null);
    try {
      await fn();
    } catch (e) {
      setColumnError(errorText(e, tx('Couldn’t save that column change. Check your connection and try again.')));
    } finally {
      refreshBoard();
    }
  }
  async function reorderColumn(id: string, dir: 'up' | 'down') {
    const cols = [...(columnsQ.data ?? [])].sort((a, b) => a.position - b.position);
    const idx = cols.findIndex((c) => c.id === id);
    const j = dir === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || j < 0 || j >= cols.length) return;
    const ids = cols.map((c) => c.id);
    [ids[idx], ids[j]] = [ids[j]!, ids[idx]!];
    await reorderColumnsTo(ids);
  }
  /** Review fix #26: save a new column order (an arrow or a drag) in one request — the server applies it all
      at once, so an interrupted save never leaves the board half-reordered. */
  async function reorderColumnsTo(orderedIds: string[]) {
    if (!projectId) return;
    await columnsApi(apiClient).reorder(projectId, orderedIds);
  }

  const boardQ = useQuery({
    queryKey: boardKey,
    enabled: Boolean(projectId) && !isAll,
    // Offline app (Task 15): the installed app offline shows the project's synced tasks (else a spinner never ends).
    queryFn: () =>
      orFromCopy<BoardData>(
        async () => {
          const [columns, tasks] = await Promise.all([
            columnsApi(apiClient).list(projectId as string),
            isMonth ? tasksApi(apiClient).listMonth(projectId, month) : tasksApi(apiClient).list(projectId, boardDate),
          ]);
          return { columns: composeBoard(columns, tasks), idByKey: Object.fromEntries(tasks.map((t) => [t.key, t.id])), apiColumns: columns, tasks };
        },
        (copy) => boardFromCopy(copy, projectId as string, isMonth ? { month, clock: monthClock } : null),
        qc,
      ),
  });

  // s137: whenever the board's tasks are read again (a card moved in or out, a task added), Manage columns'
  // task counts are too, so Delete's "Move its 3 tasks first" stays true.
  // (Only on a newer read: opening the panel fetches them anyway.)
  const boardUpdatedAt = boardQ.dataUpdatedAt;
  const countsSeenAt = useRef(boardUpdatedAt);
  useEffect(() => {
    if (countsSeenAt.current === boardUpdatedAt) return;
    countsSeenAt.current = boardUpdatedAt;
    if (manageColumns && projectId) void qc.invalidateQueries({ queryKey: ['columns', projectId, 'counts'] });
  }, [boardUpdatedAt, manageColumns, projectId, qc]);

  /** Fix round 2: the card's task needs approval (by its key, as the board shows it). */
  const approvalTaskByKey = (key: string) =>
    [...(qc.getQueryData<BoardData>(boardKey)?.tasks ?? []), ...(qc.getQueryData<ApiTask[]>(allKey) ?? [])].some((t) => t.key === key && t.needsApproval);
  /** A task that needs approval (as the board shows it): its status changes need the connection. */
  const needsApprovalOnBoard = (id: string) =>
    [...(qc.getQueryData<BoardData>(boardKey)?.tasks ?? []), ...(qc.getQueryData<ApiTask[]>(allKey) ?? [])].some((t) => t.id === id && t.needsApproval);

  const moveMut = useMutation({
    // Move to the column, then re-sequence it so the card stays where it was dropped.
    // 1.34.1 (review 7 Dec 2026, row 29): a failed second step (the order) doesn't undo or deny the move.
    // 1.34.1 (row 31): Month view only moves (no column order there): orderedIds is empty.
    // Offline app (installed): without a connection the move waits in the outbox (the card stays where it was dropped;
    // its place in the column isn't kept). A task that needs approval is moved online only (the server judges it).
    mutationFn: ({ id, toColumnId, orderedIds }: MoveVars) => {
      const online = () => moveThenOrder(tasksApi(apiClient), id, toColumnId, orderedIds);
      return needsApprovalOnBoard(id) ? online() : runOrQueue(taskMoveAction(id, toColumnId, online));
    },
    // Optimistically move the card so it lands instantly (at the drop position) instead of snapping
    // back to its origin column until the refetch returns; roll back and surface an error if it fails.
    onMutate: async ({ taskKey, toColumnId, toIndex }) => {
      setMoveError(false);
      const key = boardKey;
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<BoardData>(key);
      if (prev) {
        // The task itself moves too (the month view's card dates and the Table read it): into a Done
        // column it is finished now, out of one it is open again.
        const column = prev.apiColumns?.find((c) => c.id === toColumnId);
        const tasks = prev.tasks?.map((t) =>
          t.key !== taskKey || !column
            ? t
            : { ...t, columnId: toColumnId, columnCategory: column.category, completedAt: column.category === 'DONE' ? t.completedAt ?? new Date().toISOString() : null },
        );
        qc.setQueryData<BoardData>(key, { ...prev, columns: moveTaskInBoard(prev.columns, taskKey, toColumnId, toIndex), ...(tasks ? { tasks } : {}) });
      }
      // 1.23.27: who made the move, so only their queue is touched when it is saved (batch 2's rule).
      return { prev, key, sentAt: Date.now(), ownerId: useAuthStore.getState().user?.id ?? null };
    },
    // A task that needs approval, finished by someone who can't approve, waits (it snaps back to where it waits).
    // (After onMutate: the context's type comes from it.)
    onSuccess: (result, vars, ctx) => {
      if (result === 'queued') {
        setNotice(tx(OFFLINE_MOVE));
        return;
      }
      const { moved, orderSaved } = result;
      // Review fix #16: an older offline move of it can't replay over this one (a later one queued meanwhile stays).
      forgetQueuedMoves(vars.id, ctx?.sentAt ?? 0, ctx?.ownerId ?? null);
      const waits = approvalNotice(vars.toColumnId, moved);
      if (waits) setNotice(waits);
      else if (!orderSaved) setNotice(tx(ORDER_NOT_SAVED));
      tellWhere(moved, (word) => tx('Moved — it’s in {month} now.', { month: word }));
    },
    onError: (e, vars, ctx) => {
      // Fix round 2: refused offline by the api client (an approval move goes online only) — back where it was,
      // never queued; the app's own notice says "Needs internet".
      if (e instanceof NeedsInternetError) {
        if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev);
        return;
      }
      if (e instanceof ApiError) {
        // Server rejected the move (e.g. a version conflict) — roll back + surface.
        if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev); // the key captured at mutate time — not the board the user may have navigated to since
        // An archived project's refusal is said across the page ("reopen it first"); trying again can't help.
        if (!isArchivedRefusal(e) && !isStartCancelled(e)) setMoveError(true);
      } else {
        // Offline (network failure) — keep the optimistic move and queue it to replay on reconnect.
        enqueueOffline('task.move', { id: vars.id, toColumnId: vars.toColumnId });
        setNotice(OFFLINE_MOVE);
      }
    },
    onSettled: (d, e) => {
      if (e instanceof NeedsInternetError) return;
      // A network failure kept an optimistic move — don't clobber it by refetching a stale board.
      if (d !== 'queued' && (e instanceof ApiError || e == null)) void invalidateTaskQueries(qc);
    },
  });

  const reorderMut = useMutation({
    mutationFn: ({ columnId, orderedIds }: { columnId: string; orderedIds: string[]; orderedKeys: string[] }) =>
      tasksApi(apiClient).reorder(columnId, orderedIds),
    onMutate: async ({ columnId, orderedKeys }) => {
      const key = boardKey;
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<BoardData>(key);
      if (prev) qc.setQueryData<BoardData>(key, { ...prev, columns: reorderColumnInBoard(prev.columns, columnId, orderedKeys) });
      return { prev, key };
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev); // the key captured at mutate time — not the board the user may have navigated to since
      if (!isArchivedRefusal(e) && !isStartCancelled(e)) setMoveError(true);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['board', projectId] }),
  });

  // ── All projects: every project's tasks for the day, under the six statuses ──
  const allKey = isMonth ? ['board', ALL_PROJECTS, 'month', month] : ['board', ALL_PROJECTS, boardDate];
  const allQ = useQuery({
    queryKey: allKey,
    enabled: isAll,
    queryFn: () =>
      orFromCopy(
        () => (isMonth ? tasksApi(apiClient).listMonth(undefined, month) : tasksApi(apiClient).list(undefined, boardDate)),
        (copy) => allBoardFromCopy(copy, isMonth ? { month, clock: monthClock } : null),
        qc,
      ),
  });
  const allColumns = useMemo(
    () => (isAll ? composeAllProjectsBoard(allQ.data ?? [], projects, { hidden: departmentLeftOut?.ids.size ? new Set([...hiddenProjects, ...departmentLeftOut.ids]) : hiddenProjects }) : []),
    [isAll, allQ.data, projects, hiddenProjects, departmentLeftOut],
  );

  // A card dropped on a status moves into its own project's first column of that kind.
  const statusMoveMut = useMutation({
    mutationFn: ({ id, toColumnId }: { id: string; toColumnId: string; taskKey: string; status: TaskCategory }) => {
      const online = () => tasksApi(apiClient).move(id, toColumnId);
      return needsApprovalOnBoard(id) ? online() : runOrQueue(taskMoveAction(id, toColumnId, online));
    },
    onMutate: async ({ taskKey, toColumnId, status }) => {
      setMoveError(false);
      const key = allKey;
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<ApiTask[]>(key);
      if (prev) {
        qc.setQueryData<ApiTask[]>(
          key,
          prev.map((t) => (t.key === taskKey ? { ...t, columnId: toColumnId, columnCategory: status, completedAt: status === 'DONE' ? t.completedAt ?? new Date().toISOString() : null } : t)),
        );
      }
      return { prev, key, sentAt: Date.now(), ownerId: useAuthStore.getState().user?.id ?? null };
    },
    onSuccess: (moved, vars, ctx) => {
      if (moved === 'queued') {
        setNotice(tx(OFFLINE_MOVE));
        return;
      }
      forgetQueuedMoves(vars.id, ctx?.sentAt ?? 0, ctx?.ownerId ?? null); // review fix #16 (only the mover's queue)
      const waits = approvalNotice(vars.toColumnId, moved);
      if (waits) setNotice(waits);
      tellWhere(moved, (word) => tx('Moved — it’s in {month} now.', { month: word }));
    },
    onError: (e, vars, ctx) => {
      // Fix round 2: refused offline by the api client (an approval move goes online only) — back where it was,
      // never queued; the app's own notice says "Needs internet".
      if (e instanceof NeedsInternetError) {
        if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev);
        return;
      }
      if (e instanceof ApiError) {
        if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev);
        if (!isArchivedRefusal(e) && !isStartCancelled(e)) setMoveError(true);
      } else {
        enqueueOffline('task.move', { id: vars.id, toColumnId: vars.toColumnId });
        setNotice(OFFLINE_MOVE);
      }
    },
    onSettled: (d, e) => {
      if (d !== 'queued' && (e instanceof ApiError || e == null)) void invalidateTaskQueries(qc);
    },
  });

  async function onMoveToStatus(taskKey: string, toColumnId: string) {
    const status = statusOfBoardColumn(toColumnId);
    const t = allQ.data?.find((x) => x.key === taskKey);
    if (!status || !t || (t.columnCategory ?? 'TODO') === status) return;
    let columns;
    try {
      columns = await qc.fetchQuery({ queryKey: ['columns', t.projectId], queryFn: () => columnsApi(apiClient).list(t.projectId), staleTime: 60_000 });
    } catch {
      setMoveError(true);
      return;
    }
    const target = targetColumnFor(columns, status);
    if (!target) {
      const name = projects.find((p) => p.id === t.projectId)?.name;
      const statusWord = tx(STATUS_META[status]!.label);
      setNotice(
        name
          ? tx('{project} has no “{status}” column, so {key} stayed where it was.', { project: name, status: statusWord, key: taskKey })
          : tx('Its project has no “{status}” column, so {key} stayed where it was.', { status: statusWord, key: taskKey }),
      );
      return;
    }
    statusMoveMut.mutate({ id: t.id, toColumnId: target, taskKey, status });
  }

  // Each card's menu: "Duplicate…" (anyone who sees the card), and "Move to another project…" for those who may move it.
  const moveTargets = useMoveTargets();
  const refByKey = useMemo(() => {
    const refs = new Map<string, MoveTaskRef>();
    if (isAll) {
      for (const t of allQ.data ?? []) refs.set(t.key, { id: t.id, key: t.key, title: t.title, projectId: t.projectId });
    } else if (boardQ.data && projectId) {
      for (const column of boardQ.data.columns) {
        for (const t of column.tasks) {
          const id = boardQ.data.idByKey[t.key];
          if (id) refs.set(t.key, { id, key: t.key, title: t.title, projectId });
        }
      }
    }
    return refs;
  }, [isAll, allQ.data, boardQ.data, projectId]);
  // Offline app (Task 15): moving a task to another project (fix round 1: and duplicating it) needs the server.
  const needsInternet = useNeedsInternet();
  // The ⋯ shows whenever there is an item for the person: Duplicate always; Move only for whoever may move it.
  const cardMenu = (key: string): CardMenuItem[] | null => {
    const ref = refByKey.get(key);
    if (!ref) return null;
    const items: CardMenuItem[] = [{ label: tx('Duplicate…'), onSelect: () => setDuplicatingId(ref.id), unavailable: needsInternet ? tx(NEEDS_INTERNET) : null }];
    const name = projects.find((p) => p.id === ref.projectId)?.name;
    if (moveAvailability(ref.projectId, moveTargets, name).canMove) items.push({ label: tx('Move to another project…'), onSelect: () => setMovingTask(ref), unavailable: needsInternet ? tx(NEEDS_INTERNET) : null });
    // Send reminder: the task panel's rule — on the task, not a client, not archived, someone else assigned (the server checks too).
    const card = taskByKey.get(key);
    const runsProject = projects.find((p) => p.id === ref.projectId)?.canManage === true;
    if (card && cardMayRemind({ myId: myUserId, isClient: isClientUser, isAdmin: isAdminUser, runsProject }, card)) items.unshift({ label: tx('Send reminder…'), onSelect: () => setRemindingTask(ref), unavailable: needsInternet ? tx(NEEDS_INTERNET) : null });
    return items;
  };

  /**
   * Review: a task added while the board is searched that the words don't find is saved but not shown —
   * so the board says so (else it looks as if saving failed).
   */
  function hiddenBySearch(t: ApiTask) {
    if (!search) return;
    const own = isAll ? projects.find((p) => p.id === t.projectId) : undefined;
    const card = { key: t.key, title: t.title, description: t.description, assignees: t.assignees ?? [], tags: t.tags, formerKeys: t.formerKeys, project: own ? { name: own.name, code: own.code } : undefined };
    if (!matchesBoardSearch(card, search, { project: searchProject })) setNotice(tx('{key} was saved, but your search “{words}” hides it. Clear the search to see it.', { key: t.key, words: search.text }));
  }

  /** Where keyboard focus goes once a moved card has left the board: the next card in its column (else the one before), else the board. */
  function focusAfterMove(movedKey: string) {
    const column = boardColumns.find((c) => c.tasks.some((t) => t.key === movedKey));
    const at = column ? column.tasks.findIndex((t) => t.key === movedKey) : -1;
    const neighbour = column ? (column.tasks[at + 1] ?? column.tasks[at - 1]) : undefined;
    return () => {
      const card = neighbour ? document.querySelector<HTMLElement>(`[data-card-key="${CSS.escape(neighbour.key)}"]`) : null;
      (card ?? document.querySelector<HTMLElement>('[role="region"][data-board-columns]'))?.focus();
    };
  }

  // 1.24 Filter by guest, guest company and category (in memory; the choices are the board's own cards' —
  // a project's board offers its whole category list, retired ones marked). They replace "External company".
  const [picked, setPicked] = useState<GuestCategoryFilterState>(EMPTY_GUEST_CATEGORY_FILTERS);
  // Custom task fields (15 Dec 2026): a filter per field of the board's projects.
  const [fieldFilter, setFieldFilter] = useState<FieldFilterState>({});
  const fieldAsk = useMemo(() => activeFieldFilters(fieldFilter), [fieldFilter]);
  // Starred items: only the cards this person starred, on top of every other filter (kept in the address).
  const starred = useStarredFilter('task');
  const { ids: starredIds, setOn: setStarredOn } = starred;
  const hasStars = useStars() !== null;
  const filtering = starred.on || Boolean(picked.guest || picked.guestCompany.trim() || picked.category) || Object.keys(fieldAsk).length > 0;
  const clearFilters = () => {
    setPicked(EMPTY_GUEST_CATEGORY_FILTERS);
    setFieldFilter({});
    if (starred.on) setStarredOn(false);
  };
  // Categories are each project's own: another project (or All projects) lets go of the one picked.
  const [pickedFor, setPickedFor] = useState(projectId);
  // Bulk changes: the board's Select mode (another board starts out of it, its selection empty).
  const [selectMode, setSelectMode] = useState(false);
  // Speed and ease-of-use check (18 Dec 2026): on a phone the less-used buttons (Board/Table, Select, column width,
  // the filters, who can open it, Download PDF) wait behind one "More board options" button, so the first card is
  // near the top. Tablets and computers keep the toolbar as it was.
  const phone = useIsPhone();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = `board-more-${useId().replace(/:/g, '')}`;
  if (pickedFor !== projectId) {
    setPickedFor(projectId);
    setSelectMode(false);
    if (picked.category) setPicked({ ...picked, category: '', categoryLabel: undefined });
  }
  // A project's board: its categories, and whether every task needs one ("Needs a category" on cards without).
  const projectCategories = useProjectCategories(projectId, Boolean(projectId) && !isAll);
  const needsOne = Boolean(projectCategories?.requireCategory);
  const categoryChoices = useMemo(() => (projectCategories ? projectCategoryChoices(projectCategories.categories) : undefined), [projectCategories]);
  // Month view: each card shows its dates in the month; the ones without dates wait behind "No date (12)".
  const rawTasks = isAll ? allQ.data : boardQ.data?.tasks;
  const cardsOfMonth = useMemo(() => (isMonth ? monthCards(rawTasks ?? [], month, monthClock) : null), [isMonth, rawTasks, month, monthClock]);
  const noDate = useMemo(() => (cardsOfMonth ? undatedKeys(cardsOfMonth) : new Set<string>()), [cardsOfMonth]);
  const fullColumns = useMemo(() => {
    const columns = isAll ? allColumns : boardQ.data?.columns ?? [];
    return cardsOfMonth ? withMonthDates(columns, cardsOfMonth) : columns;
  }, [isAll, allColumns, boardQ.data, cardsOfMonth]);
  // Cards without dates left off: a drop lands among the whole column, and a column's order isn't set from what is shown.
  const hidingUndated = isMonth && !showUndated && countCards(fullColumns, noDate) > 0;
  const periodColumns = useMemo(() => (isMonth && !showUndated ? hideCards(fullColumns, noDate) : fullColumns), [isMonth, showUndated, fullColumns, noDate]);
  const filterRows = useMemo(() => boardFilterRows(periodColumns), [periodColumns]);
  // 1.24: the Guest, Guest company and Category filters (and "Needs a category" on a one-project board).
  // Custom task fields (15 Dec 2026): each card's "show on cards" fields, from its project's list.
  const boardProjectIds = useMemo(() => [...new Set(fullColumns.flatMap((c) => c.tasks.map((t) => t.projectId ?? '')))].filter(Boolean), [fullColumns]);
  const fieldsByProject = useTaskFieldsOf(boardProjectIds);
  const fieldCols = useMemo(() => fieldColumns(fieldsByProject), [fieldsByProject]);
  const idByKey = useMemo(
    () => (isAll ? Object.fromEntries((allQ.data ?? []).map((t) => [t.key, t.id])) : boardQ.data?.idByKey ?? {}),
    [isAll, allQ.data, boardQ.data],
  );
  const onlyStarred = useCallback(
    (columns: KanbanColumnData[]) => (starredIds ? columns.map((c) => ({ ...c, tasks: c.tasks.filter((t) => starredIds.has(idByKey[t.key] ?? '')) })) : columns),
    [starredIds, idByKey],
  );
  const matchingColumns = useMemo(() => {
    const byFields = Object.keys(fieldAsk).length
      ? filterBoard(periodColumns, picked).map((c) => ({ ...c, tasks: c.tasks.filter((t) => !!t.projectId && matchesFieldFilters({ projectId: t.projectId, fields: t.fields }, fieldCols, fieldAsk)) }))
      : filterBoard(periodColumns, picked);
    return markCardFields(markNeedsCategory(byFields, needsOne), (id) => fieldsByProject.get(id) ?? []);
  }, [periodColumns, picked, needsOne, fieldsByProject, fieldCols, fieldAsk]);
  const filteredColumns = useMemo(() => onlyStarred(matchingColumns), [onlyStarred, matchingColumns]);
  // Board search (10 Nov): over what the board is showing (its day or month, the filters), in
  // memory. Each card's text is read once per load of the board, not on every key.
  const words = useBoardSearchWords();
  const search = useMemo(() => readBoardSearch(words.words), [words.words]);
  const searchProject = useMemo(() => (project ? { name: project.name, code: project.code } : null), [project]);
  const searching = search !== null;
  // Read only while searching (review: not on every load and live change of a board nobody searches).
  const searchDocs = useMemo(() => (searching ? boardSearchDocs(fullColumns, { project: searchProject }) : NO_DOCS), [searching, fullColumns, searchProject]);
  const searched = useMemo(() => searchBoard(filteredColumns, search, { project: searchProject, docs: searchDocs }), [filteredColumns, search, searchProject, searchDocs]);
  // The board as shown: the cards found (a card a live change has just left unfound fades out first).
  const boardColumns = useLeavingCards(filteredColumns, searched.columns, search);
  // "No date (12)": the cards it would add (the filters and the search apply to them too).
  const undatedCount = useMemo(
    () => (isMonth ? countCards(searchBoard(onlyStarred(filterBoard(fullColumns, picked)), search, { project: searchProject, docs: searchDocs, marks: false }).columns, noDate) : 0),
    [isMonth, fullColumns, picked, onlyStarred, search, searchProject, searchDocs, noDate],
  );
  /** The cards shown, column by column (Previous / Next, the Table), none fading out. */
  const shownCards = useMemo(() => boardColumns.flatMap((c) => c.tasks.filter((t) => !t.leaving)), [boardColumns]);

  // The Table view's rows: the board's cards in its order, as the server sent them (the search applied).
  const tableTasks = useMemo(() => {
    const raw = new Map((isAll ? allQ.data ?? [] : boardQ.data?.tasks ?? []).map((t) => [t.key, t]));
    return shownCards.map((card) => raw.get(card.key)).filter((t): t is ApiTask => Boolean(t));
  }, [isAll, allQ.data, boardQ.data, shownCards]);

  // ── Bulk changes (owner, 10 Nov): Select mode on the board, the boxes of its Table view ──
  const sel = useBulkSelection(projectId);
  // Select mode: the Select button, or tasks ticked (in the Table view, then back on the board).
  const selecting = !locked && Boolean(projectId) && (selectMode || sel.count > 0);
  const taskByKey = useMemo(() => new Map((isAll ? allQ.data ?? [] : boardQ.data?.tasks ?? []).map((t) => [t.key, t])), [isAll, allQ.data, boardQ.data]);
  const taskById = useMemo(() => new Map([...taskByKey.values()].map((t) => [t.id, t])), [taskByKey]);
  // The rows the Table view shows after its own filters too (it says them), else the board's cards.
  const [tableShown, setTableShown] = useState<string[] | null>(null);
  const visibleIds = useMemo(
    () => (view === 'table' ? (tableShown ?? tableTasks.map((t) => t.id)) : boardColumns.flatMap((c) => c.tasks.map((t) => idByKey[t.key]).filter((x): x is string => Boolean(x)))),
    [view, tableShown, tableTasks, boardColumns, idByKey],
  );
  const columnRefs = (columnId: string) =>
    (boardColumns.find((c) => c.id === columnId)?.tasks ?? []).map((c) => taskByKey.get(c.key)).filter((t): t is ApiTask => Boolean(t)).map(taskRef);
  const boardSelect: BoardSelect | undefined =
    selecting && view === 'board'
      ? {
          has: (key) => sel.has(idByKey[key] ?? ''),
          // Shift: the range in the card's own column.
          onToggle: (key, columnId, shift) => {
            const t = taskByKey.get(key);
            if (t) sel.toggle(taskRef(t), { shift, order: columnRefs(columnId) });
          },
          columnState: (columnId) => sel.allState(columnRefs(columnId).map((r) => r.id)),
          onToggleColumn: (columnId) => {
            const refs = columnRefs(columnId);
            if (sel.allState(refs.map((r) => r.id)) === 'all') sel.deselect(refs.map((r) => r.id));
            else sel.selectAll(refs);
          },
        }
      : undefined;
  /** Leave Select mode: the boxes go, and so does the selection. */
  const leaveSelect = useCallback(() => {
    setSelectMode(false);
    sel.clear();
  }, [sel]);
  // Escape leaves Select mode (unless a window, menu or the task panel is taking it).
  useEffect(() => {
    if (!selecting || view !== 'board') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // (A popover such as the people strip is a dialog without aria-modal: its Escape is its own.)
      if (document.querySelector("[role='dialog'], [role='alertdialog'], [aria-modal='true'], [role='menu'], [role='listbox']")) return;
      leaveSelect();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selecting, view, leaveSelect]);

  /**
   * New task, in the column it was started from (a column's "+" or empty box), else the first. On
   * All projects, in that kind of column of whichever project is chosen in the form.
   */
  function openAddTask(columnId?: string) {
    if (isAll) setNewTaskStatus(columnId ? statusOfBoardColumn(columnId) ?? undefined : undefined);
    else setNewTaskColumn(columnId ?? boardColumns[0]?.id ?? '');
    setAddingTask(true);
  }

  // Live board: refetch when another client creates/moves/updates/deletes/reassigns a task (T7.4).
  const onLiveEvent = useCallback(
    (event: BoardEvent, payload?: unknown) => {
      if (event === 'project:removed') {
        // This user was taken off a project: drop it from the list and leave its board if it's open.
        const removedId = (payload as { projectId?: string } | undefined)?.projectId;
        void qc.invalidateQueries({ queryKey: ['projects'] });
        if (projectId === ALL_PROJECTS) void qc.invalidateQueries({ queryKey: ['board', ALL_PROJECTS] });
        if (removedId && removedId === projectId) {
          setNotice(
            project?.name
              ? tx('You were removed from {project}, so its board was closed.', { project: project.name })
              : tx('You were removed from this project, so its board was closed.'),
          );
          setAddingTask(false);
          removed.current?.();
          // Close an open task with the board (and leave the project named in the address).
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.delete('task');
              next.delete('project');
              return next;
            },
            { replace: true },
          );
        }
        return;
      }
      void qc.invalidateQueries({ queryKey: ['board', projectId] });
      // The project strip's health and figures follow the board.
      if (projectId && projectId !== ALL_PROJECTS) void qc.invalidateQueries({ queryKey: projectHealthKey(projectId) });
      const p = (payload ?? {}) as { id?: string; taskId?: string };
      // A deleted/changed task open in a drawer refetches (and shows "not found" once deleted) — and
      // each task of a bulk change (one event per project: { bulk: true, ids }).
      if (event !== 'task:created') for (const id of taskIdsOfLiveEvent(payload)) void qc.invalidateQueries({ queryKey: ['task', id] });
      if (event === 'task:assignees' && p.taskId) void qc.invalidateQueries({ queryKey: ['assignees', p.taskId] });
      // After a reconnect we may have missed anything — refresh every task view.
      if (event === 'resync') void invalidateTaskQueries(qc);
    },
    [qc, projectId, project?.name, setSearchParams],
  );
  // All projects: live updates from every project it shows, on one connection.
  const liveRooms = useMemo(() => (isAll ? shownProjects.map((p) => p.id) : projectId), [isAll, shownProjects, projectId]);
  useBoardRealtime(liveRooms, onLiveEvent);

  function onMove(taskKey: string, toColumnId: string, toIndex: number) {
    // Fix round 2: a task that needs approval is moved online only — offline it stays where it was, saying so.
    if (needsInternet && approvalTaskByKey(taskKey)) {
      announceNeedsInternet();
      return;
    }
    if (isAll) {
      void onMoveToStatus(taskKey, toColumnId);
      return;
    }
    const data = boardQ.data;
    const id = data?.idByKey[taskKey];
    if (!data || !id) return;
    // Filtered or searched (or cards without dates left off), the drop position is among the shown cards: place it in the whole column.
    const at = filtering || hidingUndated || search ? fullColumnIndex(data.columns, boardColumns, toColumnId, toIndex, taskKey) : toIndex;
    const after = moveTaskInBoard(data.columns, taskKey, toColumnId, at);
    const orderedIds = (after.find((c) => c.id === toColumnId)?.tasks ?? [])
      .map((t) => data.idByKey[t.key])
      .filter((x): x is string => Boolean(x));
    // 1.34.1 (review 7 Dec 2026, row 31): Month view doesn't set a column's order (see canReorderCards).
    moveMut.mutate({ id, toColumnId, taskKey, toIndex: at, orderedIds: isMonth ? [] : orderedIds });
  }

  function onReorder(columnId: string, orderedKeys: string[]) {
    // Fix round 1 (I-3): a card's order in its column is saved on the server only — offline it stays as it was, saying so.
    if (needsInternet) {
      setNotice(tx(ORDER_NEEDS_INTERNET));
      return;
    }
    const orderedIds = orderedKeys.map((k) => boardQ.data?.idByKey[k]).filter((x): x is string => Boolean(x));
    if (orderedIds.length) reorderMut.mutate({ columnId, orderedIds, orderedKeys });
  }

  const loading = listLoading || linking || (Boolean(projectId) && (isAll ? allQ.isLoading : boardQ.isLoading));
  // e2e fix 6: a read that failed again while the installed app shows its kept copy (offline) is not an error.
  const error = failedWithoutCopy(list?.failed ?? false, projects.length > 0) || (isAll ? failedWithoutCopy(allQ.isError, allQ.data !== undefined) : failedWithoutCopy(boardQ.isError, boardQ.data !== undefined));
  // A day with nothing on it says so once, above the columns (each column only says "No tasks").
  // (Not on a read-only board: its notice says why nothing can be added.)
  const emptyDay = !locked && !loading && !error && Boolean(projectId) && periodColumns.length > 0 && periodColumns.every((c) => c.tasks.length === 0);
  // The filters leave no card on a board that has some.
  const noneMatch = !emptyDay && filtering && filteredColumns.length > 0 && filteredColumns.every((c) => c.tasks.length === 0);
  // …because none of the cards that match is starred (or the stars aren't read yet): said in its own words.
  const noneStarred = noneMatch && starred.on && (starred.waiting || starred.failed || matchingColumns.some((c) => c.tasks.length > 0));
  // The search finds nothing here: it says so, and offers the top-bar search's results for the same words.
  // (Not while the month keeps some found cards behind "No date (2)": the chip says so.)
  const noneFound = !loading && !error && Boolean(projectId) && search !== null && searched.shown === 0 && undatedCount === 0 && !noneMatch;

  // A laptop, or a tablet with room: the board is the rest of the window's height and each column
  // scrolls by itself, its header always in view. A phone scrolls the page. So does the page while
  // columns are being managed: that list sits above the board and can be long.
  // (The table scrolls in its own box: the page scrolls as on a phone.)
  const fit = useMediaQuery(BOARD_FIT_QUERY) && !manageColumns && view === 'board';
  const pageRef = useRef<HTMLDivElement>(null);
  const pageTop = useFrameOffset(pageRef, fit);

  // The board's own buttons: in the page's header, or (no header: a project page's Board tab) in the day row.
  // A read-only project's board has none.
  // s137: its only button is Manage columns (no New task of its own — the top bar's starts in this project, and
  // N opens it); without column rights there is nothing to place.
  // Fix round 1 (I-3): changing columns needs the server — "Needs internet" offline (closing it still works).
  const manage = projectId && !locked && (settingsAdmin || project?.canManage === true) && !isAll ? (
    <NeedsInternet when={!manageColumns}>
    <button
      onClick={() => setManageColumns((v) => !v)}
      aria-expanded={manageColumns}
      className={`rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}
    >
      {manageColumns ? tx('Done', undefined, 'finish') : tx('Manage columns')}
    </button>
    </NeedsInternet>
  ) : null;
  // 1.24.3 Download PDF: the day or month shown, its columns with the cards shown (filters and search applied), in words too.
  const pdf = projectId ? (
    <DownloadPdfButton
      make={() =>
        pagePdfApi(apiClient).board({
          projectId,
          ...(isMonth ? { month } : { date: boardDate }),
          columns: boardColumns.map((c) => ({ id: c.id, keys: c.tasks.filter((t) => !t.leaving).map((t) => t.key) })),
          filters: [
            words.words.trim() ? tx('Search: “{words}”', { words: words.words.trim() }) : '',
            ...guestCategoryWords(filterRows, picked, undefined, categoryChoices),
            isMonth && showUndated ? tx('With cards without dates') : '',
            isAll && departmentLeftOut?.words ? departmentLeftOut.words : '',
            isAll && hiddenProjects.size ? tx('Left out: {projects}', { projects: projects.filter((p) => hiddenProjects.has(p.id)).map((p) => p.name).join(tx(', ')) }) : '',
          ].filter(Boolean),
        })
      }
      fallbackName="Kanban Board.pdf"
      disabled={loading || !!error}
    />
  ) : null;
  // Board Excel (30 Dec 2026): one project's tasks in and out of Excel, for everyone on it.
  const excel = projectId && !isAll && project ? (
    <BoardExcelMenu key={project.id} project={project} selectedIds={[...sel.selected]} readOnly={Boolean(locked)} restores={settingsAdmin || project.canManage === true} />
  ) : null;
  const actions = manage || pdf || excel ? (
    <>
      {manage}
      {excel}
      {pdf}
    </>
  ) : null;

  // Bulk changes: Select puts a box on every card (dragging waits meanwhile); again, or Escape, leaves.
  const selectButton = view === 'board' && !locked ? (
    <button
      type="button"
      aria-pressed={selecting}
      onClick={() => (selecting ? leaveSelect() : setSelectMode(true))}
      title={selecting ? tx('Leave Select mode (Esc)') : tx('Select tasks to change several at once')}
      className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors ${TOUCH_TALL} ${
        selecting ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink hover:border-brand/30 hover:bg-ground'
      }`}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="m8 12 3 3 5-6" />
      </svg>
      {tx('Select')}
    </button>
  ) : null;
  // Speed and ease-of-use check (18 Dec 2026): what a phone keeps behind "More board options".
  const lessUsed = (
    <>
      <ViewSwitch label={tx('Show the board as')} value={view} onChange={setView} options={VIEWS.map((o) => ({ ...o, label: tx(o.label) }))} />
      {selectButton}
      {/* 1.23.8: how wide the columns are, the person's own (board view only). */}
      {view === 'board' ? <ColumnWidthButton /> : null}
      <StarredFilterButton filter={starred} />
      {/* 1.24: Guest, Guest company and Category — each only when the board has a choice for it. */}
      <GuestCategoryFilterBoxes rows={filterRows} value={picked} onChange={setPicked} categories={categoryChoices} box="min-w-0 max-sm:flex-[1_1_calc(50%-0.25rem)] sm:w-44" />
      <FieldFilters columns={fieldCols} value={fieldFilter} onChange={setFieldFilter} />
    </>
  );
  return (
    <div
      ref={pageRef}
      className={fit ? 'page-fill flex flex-col' : undefined}
      style={fit && pageTop !== null ? ({ '--page-top': `${pageTop}px` } as CSSProperties) : undefined}
    >
      {header?.(phone ? null : actions)}

      {listLoading ? (
        <div className="mb-4 flex h-9 items-center touch-wide:h-[2.875rem]" aria-hidden="true">
          <span className="skeleton block h-full w-64 rounded-xl" />
        </div>
      ) : projectId ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <BoardSearchBox words={words.words} onWords={words.setWords} searching={search !== null} shown={searched.shown} total={searched.total} />
          {phone ? (
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls={moreId}
              aria-label={tx('More board options')}
              title={tx('More board options')}
              onClick={() => setMoreOpen((o) => !o)}
              className={`relative grid h-11 w-11 flex-none place-items-center rounded-xl border transition-colors ${moreOpen ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:bg-ground'}`}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
              {/* A filter in force behind the button: a dot says so. */}
              {filtering ? <span className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-brand" aria-hidden="true" /> : null}
            </button>
          ) : null}
          <ViewSwitch
            label={tx('Show the board for')}
            value={period}
            onChange={(p) => {
              setElsewhere(null);
              choosePeriod(p);
            }}
            options={PERIODS.map((o) => ({ ...o, label: tx(o.label) }))}
            density={false}
            words="always"
          />
          {isMonth ? (
            <MonthBar
              month={month}
              thisMonth={thisMonth}
              onChange={chooseMonth}
              undated={undatedCount}
              showUndated={showUndated}
              onShowUndated={setShowUndated}
            />
          ) : (
          <>
          <div className="inline-flex items-center rounded-xl border border-line bg-surface p-0.5 touch-wide:p-0">
            <button
              onClick={() => setSelectedDate(shiftKey(boardDate, -1))}
              aria-label={tx('Previous day')}
              className="grid h-8 w-8 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="rtl:-scale-x-100"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <input
              type="date"
              aria-label={tx('Board date')}
              value={boardDate}
              onChange={(e) => setSelectedDate(e.target.value || null)}
              className="border-0 bg-transparent px-1 text-sm text-ink outline-none touch-wide:h-11"
            />
            <button
              onClick={() => setSelectedDate(shiftKey(boardDate, 1))}
              aria-label={tx('Next day')}
              className="grid h-8 w-8 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="rtl:-scale-x-100"><path d="M9 18l6-6-6-6" /></svg>
            </button>
          </div>
          {phone ? null : <span className="text-sm font-semibold text-ink">{formatKeyLabel(boardDate)}</span>}
          {relativeKeyHint(boardDate, todayKey) ? (
            <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">{relativeKeyHint(boardDate, todayKey)}</span>
          ) : null}
          {boardDate !== todayKey ? (
            <button
              onClick={() => setSelectedDate(null)}
              className={`rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}
            >
              {tx('Jump to today')}
            </button>
          ) : null}
          </>
          )}
          {phone ? null : lessUsed}
          {/* Select mode on a phone: its button stays out, to leave it. */}
          {phone && selecting ? selectButton : null}
          {filtering ? (
            <button type="button" onClick={clearFilters} className={`rounded-lg px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-ground hover:text-ink ${TOUCH_TALL}`}>
              {tx('Clear filters')}
            </button>
          ) : null}
          {isAll && myOnly ? <MyProjectsLine /> : null}
          {isAll ? <p className="ms-auto hidden text-sm text-ink-2 lg:block">{tx('All projects — drag a card to change its status in its own project.')}</p> : null}
          {/* 1.22: who can open this project's board (not on All projects). */}
          {!isAll && project && !phone ? <div className="ms-auto"><BoardPeople project={project} /></div> : null}
          {header || !actions || phone ? null : <div className={`flex flex-wrap items-center gap-2 ${!isAll && project ? '' : 'ms-auto'}`}>{actions}</div>}
          {phone && moreOpen ? (
            <div id={moreId} className="flex w-full flex-wrap items-center gap-2">
              {lessUsed}
              {!isAll && project ? <BoardPeople project={project} /> : null}
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}

      {projectStrip && project && !listLoading && !linking ? <ProjectStrip project={project} today={todayKey} timeZone={timeZone} /> : null}

      {manageColumns && projectId && !isAll && !locked ? (
        <div className="card mb-4 p-5">
          <h2 className="eyebrow mb-3">{tx('Columns')}</h2>
          <ColumnManager
            columns={columnsQ.data ?? []}
            onAdd={(name, category) => void columnAction(() => columnsApi(apiClient).add(projectId, { name, category }))}
            onRename={(id, name) => void columnAction(() => columnsApi(apiClient).update(id, { name }))}
            onSetCategory={(id, category) => void columnAction(() => columnsApi(apiClient).update(id, { category }))}
            onToggleEnabled={(id, enabled) => void columnAction(() => columnsApi(apiClient).update(id, { enabled }))}
            onDelete={(id) => void columnAction(() => columnsApi(apiClient).remove(id))}
            onMove={(id, dir) => void columnAction(() => reorderColumn(id, dir))}
            onReorder={(ids) => void columnAction(() => reorderColumnsTo(ids))}
          />
          {columnError ? (
            <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {columnError}
            </p>
          ) : null}
        </div>
      ) : null}

      {locked && readOnly ? (
        <p role="status" data-read-only={readOnly} className="mb-3 flex flex-none items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-2">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-ink-3">
            <rect x="3" y="4" width="18" height="5" rx="1" />
            <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
          </svg>
          <span>{READ_ONLY_NOTICE[readOnly]}</span>
        </p>
      ) : null}

      {moveError ? (
        <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {tx('Couldn’t move that task — it was put back. Please try again.')}
        </p>
      ) : null}

      {/* Fix round 1 (M-5): offline the day board is the synced copy — every synced task, not the server's day rule. */}
      {needsInternet && projectId && !isMonth ? (
        <p data-offline-board-note className="mb-3 text-xs text-ink-2">
          {tx(OFFLINE_BOARD_NOTE)}
        </p>
      ) : null}

      {notice ? (
        <p role="status" className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className={`flex-none text-xs font-semibold underline ${TOUCH_TALL}`}>{tx('Dismiss')}</button>
        </p>
      ) : null}

      {/* Said in the month it happened in (another month, or Day, leaves it behind). */}
      {elsewhere && isMonth && elsewhere.from === month && elsewhere.projectId === projectId ? (
        <p role="status" className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-2">
          <span>{elsewhere.text}</span>
          <span className="flex flex-none items-center gap-3">
            <button type="button" onClick={() => { chooseMonth(elsewhere.month); setElsewhere(null); }} className={`text-xs font-semibold text-brand underline ${TOUCH_TALL}`}>
              {tx('Show {month}', { month: monthTitle(elsewhere.month) })}
            </button>
            <button type="button" onClick={() => setElsewhere(null)} className={`text-xs font-semibold underline ${TOUCH_TALL}`}>{tx('Dismiss')}</button>
          </span>
        </p>
      ) : null}

      {loading ? (
        <BoardSkeleton fit={fit} />
      ) : error ? (
        <LoadError what={tx('the board')} onRetry={() => { list?.retry(); void (isAll ? allQ.refetch() : boardQ.refetch()); }} />
      ) : !projectId ? (
        <EmptyState
          title={tx('No projects yet')}
          description={tx('Create a project to get started: its board shows here.')}
          action={<Button onClick={() => navigate('/projects?new=1')} className={TOUCH_TALL}>{tx('+ New project')}</Button>}
        />
      ) : (
        <div className={fit ? 'flex min-h-0 flex-1 flex-col' : undefined}>
        {emptyDay ? (
          <p role="status" className="mb-3 flex flex-none items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-2">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 flex-none text-ink-3"><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4" /></svg>
            <span>{isMonth ? emptyMonthText(month, thisMonth) : emptyDayText(boardDate, todayKey)}</span>
          </p>
        ) : null}
        {noneStarred ? <StarredEmpty kind="task" filter={starred} /> : null}
        {noneMatch && !noneStarred ? (
          <p role="status" className="mb-3 flex flex-none items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-2">
            <span>{tx('No cards on this board match these filters.')}</span>
            <button type="button" onClick={clearFilters} className={`flex-none text-xs font-semibold text-brand underline ${TOUCH_TALL}`}>
              {tx('Show every card')}
            </button>
          </p>
        ) : null}
        {noneFound && search ? (
          <p role="status" className="mb-3 flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink-2">
            <span dir="auto">{tx('No cards on this board match “{words}”.', { words: search.text })}</span>
            <button
              type="button"
              onClick={() => navigate(`/search?${everythingAddress({ q: search.text, type: 'task' })}`)}
              className={`flex-none text-xs font-semibold text-brand underline ${TOUCH_TALL}`}
            >
              {tx('Search all tasks')}
            </button>
          </p>
        ) : null}
        {view === 'table' ? (
          // The day's cards as rows, column by column (the board's order), the guest and category filters applied.
          <TaskTable
            page={viewPlace}
            label={
              isMonth
                ? tx('{board} in {month}', { board: isAll ? tx('All projects') : project?.name ?? tx('Board'), month: monthTitle(month) })
                : tx('{board} on {date}', { board: isAll ? tx('All projects') : project?.name ?? tx('Board'), date: formatKeyLabel(boardDate) })
            }
            tasks={tableTasks}
            projects={isAll ? shownProjects : projects}
            columns={isAll ? undefined : boardQ.data?.apiColumns}
            showProject={isAll}
            readOnly={locked ? readOnly : null}
            filterBar
            // The board's search box filters the rows (the table has no words box of its own here).
            wordsBox={false}
            onOpen={(id, ids) => openTask(id, ids)}
            empty={<span />}
            onRowsShown={setTableShown}
            selection={
              locked
                ? undefined
                : {
                    selected: sel.selected,
                    onToggle: (t, { shift, order }) => sel.toggle(taskRef(t), { shift, order: order.map(taskRef) }),
                    onSelectAll: (list, on) => (on ? sel.selectAll(list.map(taskRef)) : sel.deselect(list.map((t) => t.id))),
                  }
            }
          />
        ) : (
        <div className={fit ? 'min-h-0 flex-1' : undefined}>
        <KanbanBoard
          fit={fit}
          columns={boardColumns}
          timeZone={timeZone}
          // A read-only project's board: cards only open (no dragging, no "+", no card menu).
          // Select mode: dragging waits.
          onMove={locked || selecting ? undefined : onMove}
          // On All projects a status mixes projects: cards keep their order (due date, then priority).
          // Filtered or searched, some cards are hidden (and Select mode pauses it): a column's order can't be set from what is shown.
          // 1.34.1 (review 7 Dec 2026, row 31): nor in Month view (the order is set on a day board).
          onReorder={canReorderCards({ isAll, isMonth, hiding: Boolean(filtering || hidingUndated || search), locked: Boolean(locked), selecting: Boolean(selecting) }) ? onReorder : undefined}
          select={boardSelect}
          // 12 Dec 2026: why the cards can't be moved, said to the keyboard and screen readers (instead of a pick-up).
          lockedReason={locked && readOnly ? READ_ONLY_NOTICE[readOnly] : selecting ? tx('Turn off Select to move cards.') : undefined}
          onAddTask={locked ? undefined : (columnId) => openAddTask(columnId)}
          cardMenu={locked ? undefined : cardMenu}
          starOf={hasStars ? (key) => (idByKey[key] ? { id: idByKey[key]!, locked: readOnly === 'archived' } : null) : undefined}
          onTaskClick={(key) => {
            const id = idByKey[key];
            // The board as shown is its list for Previous / Next: column by column, top to bottom.
            if (id) openTask(id, shownCards.map((t) => idByKey[t.key]).filter((x): x is string => Boolean(x)));
          }}
        />
        </div>
        )}
        </div>
      )}


      {projectId && !locked ? (
        <BulkTools
          selection={sel}
          visibleIds={visibleIds}
          projects={isAll ? shownProjects : projects}
          assignedOf={(id) => taskById.get(id)?.assignees}
          merge
          show={view === 'table' || selecting}
        />
      ) : null}

      {duplicatingId ? (
        // The copy's notice ("Task MSSP-40 created", with Open) comes from the app shell; every view refreshes.
        <TaskFormDialog duplicateOfId={duplicatingId} onClose={() => setDuplicatingId(null)} />
      ) : null}
      {remindingTask ? (
        <Suspense fallback={null}>
          <SendReminderDialog task={remindingTask} onClose={() => setRemindingTask(null)} />
        </Suspense>
      ) : null}
      {movingTask ? (
        <MoveTaskDialog
          tasks={[movingTask]}
          onClose={() => setMovingTask(null)}
          onMoved={(result) => {
            const refocus = focusAfterMove(movingTask.key);
            setMovingTask(null);
            setMovedToast(movedText(result));
            // Off this board, onto the other project's (live boards elsewhere hear it too). Its card —
            // and the ⋯ button focus went back to — leaves: focus moves on to its neighbour.
            void invalidateTaskQueries(qc).then(() => setTimeout(refocus, 0));
          }}
        />
      ) : null}
      {movedToast ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
          <p role="status" className="pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium text-ink shadow-lift">
            <span>{movedToast}</span>
            <button type="button" onClick={() => setMovedToast(null)} aria-label={tx('Dismiss')} className={`text-ink-2 hover:text-ink ${TOUCH_SQUARE}`}>
              ✕
            </button>
          </p>
        </div>
      ) : null}

      {addingTask && projectId && !locked ? (
        // One request creates the task with its people; the board day keeps it on the day being viewed.
        // On All projects the project is chosen in the form.
        <TaskFormDialog
          {...(isAll ? { defaultColumnCategory: newTaskStatus } : { projectId, defaultColumnId: newTaskColumn })}
          // Month view: today's defaults (it keeps no board day).
          boardDate={isMonth ? undefined : boardDate}
          onCreated={(t) => {
            tellWhere(t, (word) => tx('Saved — it’s in {month}.', { month: word }));
            hiddenBySearch(t);
          }}
          onClose={() => setAddingTask(false)}
          onQueued={() => setNotice(tx('You’re offline — the task was saved and will sync when you reconnect.'))}
        />
      ) : null}
    </div>
  );
}

/** What a board day with no tasks on it says: why it may be empty, and what to do. */
export function emptyDayText(day: string, today: string): string {
  if (day === today) return tx('Nothing on today’s board yet. To see tasks on other days, choose Month. Add a task with “New task” or a column’s +.');
  if (day > today) return tx('Nothing planned for this day yet. A task added with a column’s + waits on this day’s board.');
  return tx('Nothing was on the board this day. Tasks still open move on to the next day by themselves.');
}

/** The board's place while it loads: columns of card-shaped placeholders, as tall as the board's lanes. */
function BoardSkeleton({ fit }: { fit: boolean }) {
  return (
    <div role="status" aria-label={tx('Loading the board')} className={`flex gap-3 overflow-hidden pb-3 ${fit ? 'min-h-0 flex-1' : 'h-[calc(100dvh-12rem)] min-h-[20rem]'}`}>
      {[3, 2, 2, 1].map((cards, i) => (
        <div key={i} className="flex min-w-[var(--board-col,15rem)] flex-1 basis-0 flex-col gap-2.5 rounded-2xl border border-line bg-surface/70 p-2.5" aria-hidden="true">
          <span className="skeleton block h-5 w-28" />
          {Array.from({ length: cards }).map((_, j) => (
            <span key={j} className="skeleton block h-24 rounded-xl" />
          ))}
        </div>
      ))}
    </div>
  );
}
