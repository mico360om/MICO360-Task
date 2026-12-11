import type { QueryClient } from '@tanstack/react-query';
import type { ApiColumn } from '../../api/columns';
import type { ApiTask } from '../../api/tasks';
import type { CalendarRange } from '../../api/calendar';
import type { KanbanColumnData } from '../../components/KanbanColumn';
import { composeBoard } from '../board';
import { monthPlace, type MonthClock } from '../board-month';
import { dueDayKey, todayKey } from '../due-date';
import { STATUS_META, STATUS_ORDER } from '../taskStatus';
import { offlineMode } from './mode';
import { currentOfflineSession } from './sync';
import { noConnection } from './task-actions';

/**
 * Offline app (Task 15, ruling 4): pages whose own request has a key of its own (a board day, a calendar range)
 * read the synced copy (['board', projectId], ['tasks', 'all'], ['calendar'], ['meetings', 'all']) when the
 * installed app is offline — instead of a spinner that never ends or "Couldn't load". Online, and in a normal
 * tab, every request goes exactly as today.
 */

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * The request as today; in the installed app (with its offline session) without a connection, or when the
 * request finds none, what `fromCopy` makes of the synced copy (undefined: no copy — the request's own answer).
 */
export async function orFromCopy<T>(online: () => Promise<T>, fromCopy: (qc: QueryClient) => T | undefined, pageQc?: QueryClient): Promise<T> {
  const installed = offlineMode() === 'installed';
  // e2e fix 6: right after the app opens offline its sync session may not be attached yet; the page's own cache
  // (the same one, restored from the device) already holds the copy.
  const qc = installed ? (currentOfflineSession()?.qc ?? (browserOffline() ? pageQc : undefined)) : undefined;
  if (!qc) return online();
  if (browserOffline()) {
    const copy = fromCopy(qc);
    if (copy !== undefined) return copy;
    return online();
  }
  try {
    return await online();
  } catch (e) {
    if (!noConnection(e)) throw e;
    const copy = fromCopy(qc);
    if (copy === undefined) throw e;
    return copy;
  }
}

/**
 * e2e fix 6: a read that failed again (no connection) while the page still holds what it read before is not a
 * "Couldn't load" in the installed app: it shows the kept copy. A normal tab: as today.
 */
export function failedWithoutCopy(isError: boolean, hasData: boolean): boolean {
  return isError && !(hasData && offlineMode() === 'installed');
}

export interface BoardCopy {
  columns: KanbanColumnData[];
  idByKey: Record<string, string>;
  apiColumns: ApiColumn[];
  tasks: ApiTask[];
}

/** A project's columns as last read; else made from its tasks (each named by its status). */
function columnsOf(qc: QueryClient, projectId: string, tasks: ApiTask[]): ApiColumn[] {
  const kept = qc.getQueryData<ApiColumn[]>(['columns', projectId]);
  if (Array.isArray(kept) && kept.length) return kept;
  const seen = new Map<string, ApiColumn>();
  for (const t of tasks) {
    if (seen.has(t.columnId)) continue;
    const category = (t.columnCategory ?? 'TODO') as ApiColumn['category'];
    const order = STATUS_ORDER.indexOf(category as (typeof STATUS_ORDER)[number]);
    seen.set(t.columnId, { id: t.columnId, projectId, name: STATUS_META[category]?.label ?? 'To Do', category, position: order < 0 ? 99 : order, color: '', enabled: !t.columnHidden });
  }
  return [...seen.values()];
}

/** The month view keeps a task that shows in that month (its own dates, carried, or undated and open). */
const inView = (view: { month: string; clock: MonthClock } | null) => (t: ApiTask) => !view || monthPlace(t, view.month, view.clock) !== null;

/** A project's board (day or month) from the synced copy; undefined when nothing was synced for it. */
export function boardFromCopy(qc: QueryClient, projectId: string, view: { month: string; clock: MonthClock } | null): BoardCopy | undefined {
  const synced = qc.getQueryData<ApiTask[]>(['board', projectId]);
  if (!Array.isArray(synced)) return undefined;
  const tasks = synced.filter((t) => !t.archivedAt).filter(inView(view));
  const apiColumns = columnsOf(qc, projectId, tasks);
  return { columns: composeBoard(apiColumns, tasks), idByKey: Object.fromEntries(tasks.map((t) => [t.key, t.id])), apiColumns, tasks };
}

/** All projects' board (day or month) from the synced task list. */
export function allBoardFromCopy(qc: QueryClient, view: { month: string; clock: MonthClock } | null): ApiTask[] | undefined {
  const synced = qc.getQueryData<ApiTask[]>(['tasks', 'all']);
  return Array.isArray(synced) ? synced.filter((t) => !t.archivedAt).filter(inView(view)) : undefined;
}

const inDays = (day: string | null | undefined, from: string, to: string) => !!day && day >= from && day <= to;

/** The calendar's visible days ('YYYY-MM-DD' from…to) out of the synced window; undefined when none was synced. */
export function calendarFromCopy(qc: QueryClient, from: string, to: string): CalendarRange | undefined {
  const cal = qc.getQueryData<CalendarRange>(['calendar']);
  if (!cal || typeof cal !== 'object' || !Array.isArray(cal.tasks)) return undefined;
  const zone = cal.timeZone || 'UTC';
  return {
    ...cal,
    from,
    to,
    tasks: cal.tasks.filter((t) => inDays(dueDayKey(t.dueDate, zone), from, to)),
    occurrences: (cal.occurrences ?? []).filter((o) => inDays(o.date, from, to)),
    series: cal.series ?? [],
    ...(cal.checklistItems ? { checklistItems: cal.checklistItems.filter((i) => inDays(i.dueDate?.slice(0, 10), from, to)) } : {}),
  };
}

/** The synced meetings starting in [from, to) (ISO instants). */
export function meetingsFromCopy<M extends { startAt?: string | null }>(qc: QueryClient, from: string, to: string): M[] | undefined {
  const all = qc.getQueryData<M[]>(['meetings', 'all']);
  if (!Array.isArray(all)) return undefined;
  const a = Date.parse(from);
  const b = Date.parse(to);
  return all.filter((m) => {
    const at = m.startAt ? Date.parse(m.startAt) : NaN;
    return !Number.isNaN(at) && (Number.isNaN(a) || at >= a) && (Number.isNaN(b) || at < b);
  });
}

/** The synced open tasks due before today (the calendar's Overdue list). */
export function overdueFromCopy(qc: QueryClient, now: Date = new Date(), timeZone = 'UTC'): ApiTask[] | undefined {
  const all = qc.getQueryData<ApiTask[]>(['tasks', 'all']);
  if (!Array.isArray(all)) return undefined;
  const today = todayKey(timeZone, now);
  return all.filter((t) => {
    if (t.archivedAt || t.columnCategory === 'DONE' || t.completedAt) return false;
    const due = dueDayKey(t.dueDate, timeZone);
    return !!due && due < today;
  });
}
