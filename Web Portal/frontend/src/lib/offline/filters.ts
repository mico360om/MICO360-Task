import type { ApiTask } from '../../api/tasks';
import { matchesNormalized, normalizeForSearch } from '../text-normalize';
import { matchesTaskNumber } from '../task-number';

/**
 * The task list's query params the pages send, answered from the offline copy — used only when the installed
 * app is offline. Each rule mirrors the server's (prisma-task-repository listWhere for project / assignee /
 * status / due range, task-filter filterAndSortTasks for the search text), so the same rows show.
 */
export interface OfflineTaskParams {
  projectId?: string;
  /** Column categories (the list's `category` param): one, a comma list, or an array. */
  status?: string | readonly string[];
  assigneeId?: string;
  /** Due on/after this instant (ISO). */
  dueAfter?: string | Date;
  /** Due on/before this instant (ISO). */
  dueBefore?: string | Date;
  /** Search text: title, description, number (now or before a move), contacts, guests, categories. */
  q?: string;
}

const list = (v: string | readonly string[] | undefined): string[] =>
  (typeof v === 'string' ? v.split(',') : [...(v ?? [])]).map((s) => s.trim()).filter(Boolean);
const time = (v: string | Date | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const ms = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
};

/** The list's own order: board position, then when made, then id (the server's LIST_ORDER). */
function byListOrder(a: ApiTask, b: ApiTask): number {
  return a.position - b.position || (time(a.createdAt) ?? 0) - (time(b.createdAt) ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function filterTasksOffline(all: readonly ApiTask[], params: OfflineTaskParams): ApiTask[] {
  const statuses = list(params.status);
  const after = time(params.dueAfter);
  const before = time(params.dueBefore);
  const q = normalizeForSearch(params.q);
  return all
    .filter((t) => {
      if (t.archivedAt) return false; // every list leaves archived tasks out
      if (params.projectId && t.projectId !== params.projectId) return false;
      if (params.assigneeId && !(t.assignees ?? []).some((a) => a.id === params.assigneeId)) return false;
      if (statuses.length && (!t.columnCategory || !statuses.includes(t.columnCategory))) return false;
      const due = time(t.dueDate);
      if (after !== null && (due === null || due < after)) return false;
      if (before !== null && (due === null || due > before)) return false;
      if (q) {
        const words = [
          ...(t.externalSummary?.names ?? []),
          ...(t.externalSummary?.companies ?? []),
          ...(t.guests ?? []).flatMap((g) => [g.name, g.company ?? '']),
          ...(t.categories ?? []).map((c) => c.name),
        ];
        if (!matchesNormalized(q, t.title, t.description, t.key, ...words) && !matchesTaskNumber(params.q, t.key, t.formerKeys ?? [])) return false;
      }
      return true;
    })
    .sort(byListOrder);
}
