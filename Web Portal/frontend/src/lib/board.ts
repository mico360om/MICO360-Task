import type { ApiTask } from '../api/tasks';
import type { ApiColumn } from '../api/columns';
import type { ApiProject } from '../api/projects';
import { STATUS_META, STATUS_ORDER, type TaskCategory } from './taskStatus';
import type { KanbanColumnData } from '../components/KanbanColumn';
import { MAX_CARD_FIELDS, formatFieldValue, type TaskFieldDef } from './task-fields';
import { matchesGuestCategory, type GuestCategoryFilters, type GuestCategoryRow } from './guest-category-filter';

/**
 * Resolve a drag-drop: given the dragged task key and the id it was dropped over
 * (a column id or another task's key), return the move to persist — or null if it's
 * a no-op (dropped in the same column or unresolved).
 */
export function resolveDrop(
  activeKey: string,
  overId: string,
  columns: KanbanColumnData[],
): { taskKey: string; toColumnId: string } | null {
  const source = columns.find((c) => c.tasks.some((t) => t.key === activeKey));
  if (!source) return null;
  let target = columns.find((c) => c.id === overId);
  if (!target) target = columns.find((c) => c.tasks.some((t) => t.key === overId));
  if (!target || target.id === source.id) return null;
  return { taskKey: activeKey, toColumnId: target.id };
}

/**
 * Index in `dest` where a card dropped on `overId` should land: the slot of the card it was dropped
 * on (after it when dropped on its lower half), or the end when dropped on the column's empty space.
 */
export function dropIndex(dest: KanbanColumnData, overId: string, activeKey: string, belowOver: boolean, isShown?: (key: string) => boolean): number {
  const keys = dest.tasks.map((t) => t.key).filter((k) => k !== activeKey);
  const at = keys.indexOf(overId);
  if (at === -1) return isShown ? afterLastShown(keys, isShown) : keys.length;
  return belowOver ? at + 1 : at;
}

/**
 * Board speed (18 Dec 2026): a long column draws its first 50 cards — its empty space is below the last one DRAWN,
 * so a card dropped there lands after that one, not after the hidden ones (every card drawn: the end, as before).
 */
export function afterLastShown(keys: string[], isShown: (key: string) => boolean): number {
  for (let i = keys.length - 1; i >= 0; i--) if (isShown(keys[i]!)) return i + 1;
  return keys.length;
}

/**
 * Move a task to another column in the board view model, for an optimistic UI update
 * (so the card lands instantly instead of snapping back until the refetch). `toIndex` is where it
 * was dropped in the target column (default: the end). Pure — returns new column objects and leaves
 * the input untouched; returns the same reference if the task isn't found so callers can skip a
 * needless re-render.
 */
export function moveTaskInBoard(
  columns: KanbanColumnData[],
  taskKey: string,
  toColumnId: string,
  toIndex?: number,
): KanbanColumnData[] {
  let moved: KanbanColumnData['tasks'][number] | undefined;
  const without = columns.map((col) => {
    const idx = col.tasks.findIndex((t) => t.key === taskKey);
    if (idx === -1) return col;
    moved = col.tasks[idx];
    return { ...col, tasks: col.tasks.filter((_, i) => i !== idx) };
  });
  if (!moved) return columns;
  return without.map((col) => {
    if (col.id !== toColumnId) return col;
    const tasks = [...col.tasks];
    const at = toIndex === undefined ? tasks.length : Math.max(0, Math.min(toIndex, tasks.length));
    tasks.splice(at, 0, moved!);
    return { ...col, tasks };
  });
}

/**
 * Reorder one column's tasks to match `orderedKeys` (intra-column drag reordering), for an
 * optimistic UI update. Pure — returns new column objects. Any task not named in orderedKeys is
 * kept (appended) as a safety net.
 */
export function reorderColumnInBoard(
  columns: KanbanColumnData[],
  columnId: string,
  orderedKeys: string[],
): KanbanColumnData[] {
  return columns.map((col) => {
    if (col.id !== columnId) return col;
    const byKey = new Map(col.tasks.map((t) => [t.key, t]));
    const reordered = orderedKeys.map((k) => byKey.get(k)).filter((t): t is KanbanColumnData['tasks'][number] => Boolean(t));
    const missing = col.tasks.filter((t) => !orderedKeys.includes(t.key));
    return { ...col, tasks: [...reordered, ...missing] };
  });
}

/** Compose API columns + tasks into the KanbanBoard's view model (columns ordered, tasks grouped, in position order). */
export function composeBoard(columns: ApiColumn[], tasks: ApiTask[]): KanbanColumnData[] {
  return [...columns]
    // "Visible" switched off in Manage columns: the column (and the cards in it) is not on the board.
    .filter((col) => col.enabled !== false)
    .sort((a, b) => a.position - b.position)
    .map((col) => {
      // 1.23.8: one colour scheme (owner, 7 Nov) — a column wears its status kind's colour, so every board
      // looks the same; the colour a column was once given is no longer used. (STATUS_META is the scheme's;
      // the Android drift tests load this file with an empty STATUS_META, hence the optional reads.)
      const colour = (STATUS_META[col.category] ?? STATUS_META.TODO)?.color ?? '';
      return {
      id: col.id,
      name: col.name,
      color: colour,
      tasks: tasks
        .filter((t) => t.columnId === col.id)
        .sort((a, b) => a.position - b.position)
        .map((t) => ({
          key: t.key,
          title: t.title,
          priority: t.priority,
          dueDate: t.dueDate,
          progress: t.progress,
          assignees: t.assignees ?? [],
          counts: t.counts,
          accentColor: colour,
          blocked: col.category === 'BLOCKED',
          recurring: Boolean(t.recurrenceRule),
          milestone: !!t.isMilestone,
          clientVisible: !!t.clientVisible,
          clientAcceptedAt: t.clientAcceptedAt ?? null,
          inspection: !!t.inspectionFormId,
          awaitingApproval: !!t.approvalRequestedAt,
          // A finished task (DONE column, or completed) is never shown as overdue.
          done: col.category === 'DONE' || !!t.completedAt,
          external: t.externalSummary ?? null,
          // 1.24: its guests (the card's "Guest: …" line) and categories (its chips; the filters read both).
          guests: t.guests,
          categories: t.categories,
          projectId: t.projectId,
          fields: t.fields,
          description: t.description,
          tags: t.tags,
          // Task dependencies: "Waiting on N" (only when there are some — the card lists them by its id).
          ...(t.waitingOn ? { waitingOn: t.waitingOn, taskId: t.id } : {}),
        })),
      };
    });
}

// ── The All projects board: every project's tasks under the six shared statuses ──

/** The board's project choice that shows every project at once (also `?project=all`). */
export const ALL_PROJECTS = 'all';

const STATUS_COLUMN = 'status:';
/** The status a combined board column stands for (null for a project's own column). */
export const statusOfBoardColumn = (columnId: string): TaskCategory | null =>
  columnId.startsWith(STATUS_COLUMN) ? (columnId.slice(STATUS_COLUMN.length) as TaskCategory) : null;

const PRIORITY_RANK: Record<string, number> = { SUPER_URGENT: -1, URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

/**
 * The projects the combined board shows: not finished, not archived — nor archived through their
 * companies (`archived`, lib/project-archive's rule, written out here: the app's drift test loads this
 * file on its own).
 */
export function boardProjects<P extends Pick<ApiProject, 'status'> & { archived?: boolean }>(projects: P[]): P[] {
  return projects.filter((p) => p.status !== 'COMPLETED' && p.status !== 'ARCHIVED' && p.archived !== true);
}

/**
 * Every shown project's tasks under the six statuses (Backlog … Done). Each card carries its project;
 * a column is sorted by due date (no date last), then priority, then key. Tasks of finished or
 * archived projects, of projects filtered out (`hidden`), and in columns switched off are left out.
 */
export function composeAllProjectsBoard(tasks: ApiTask[], projects: ApiProject[], opts: { hidden?: ReadonlySet<string> } = {}): KanbanColumnData[] {
  const shown = new Map(boardProjects(projects).filter((p) => !opts.hidden?.has(p.id)).map((p) => [p.id, p]));
  return STATUS_ORDER.map((status) => {
    const { label, color } = STATUS_META[status]!;
    const inColumn = tasks
      .filter((t) => shown.has(t.projectId) && !t.columnHidden && ((t.columnCategory as TaskCategory | null) ?? 'TODO') === status)
      .sort(
        (a, b) =>
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999', 'en') ||
          (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) ||
          a.key.localeCompare(b.key, 'en', { numeric: true }),
      );
    return {
      id: `${STATUS_COLUMN}${status}`,
      name: label,
      color,
      tasks: inColumn.map((t) => {
        const p = shown.get(t.projectId)!;
        return {
          key: t.key,
          title: t.title,
          priority: t.priority,
          dueDate: t.dueDate,
          progress: t.progress,
          assignees: t.assignees ?? [],
          counts: t.counts,
          accentColor: color,
          blocked: status === 'BLOCKED',
          recurring: Boolean(t.recurrenceRule),
          milestone: !!t.isMilestone,
          clientVisible: !!t.clientVisible,
          clientAcceptedAt: t.clientAcceptedAt ?? null,
          inspection: !!t.inspectionFormId,
          awaitingApproval: !!t.approvalRequestedAt,
          done: status === 'DONE' || !!t.completedAt,
          external: t.externalSummary ?? null,
          guests: t.guests,
          categories: t.categories,
          projectId: t.projectId,
          fields: t.fields,
          description: t.description,
          tags: t.tags,
          // Task dependencies: "Waiting on N" (only when there are some — the card lists them by its id).
          ...(t.waitingOn ? { waitingOn: t.waitingOn, taskId: t.id } : {}),
          project: { name: p.name, code: p.code, color: p.color, icon: p.icon ?? null, imageUrl: p.imageUrl },
        };
      }),
    };
  });
}

/**
 * 1.24 The board's cards as rows for the Guest, Guest company and Category filters' choices (each with its
 * project's name on All projects: categories are each project's own).
 */
export function boardFilterRows(columns: KanbanColumnData[]): (GuestCategoryRow & { projectName?: string })[] {
  return columns.flatMap((c) =>
    c.tasks.map((t) => ({ guests: t.guests, categories: t.categories, externalSummary: t.external ?? null, ...(t.project ? { projectName: t.project.name } : {}) })),
  );
}

/** Only the cards that pass the Guest, Guest company and Category filters; the board as it is when none is chosen. */
export function filterBoard(columns: KanbanColumnData[], f: GuestCategoryFilters): KanbanColumnData[] {
  if (!f.guest && !f.guestCompany.trim() && !f.category) return columns;
  return columns.map((c) => ({ ...c, tasks: c.tasks.filter((t) => matchesGuestCategory({ guests: t.guests, categories: t.categories, externalSummary: t.external }, f)) }));
}

/** 1.24 "Needs a category" on each card without one, when the board's project asks every task for one. */
export function markNeedsCategory(columns: KanbanColumnData[], required: boolean): KanbanColumnData[] {
  if (!required) return columns;
  return columns.map((c) => ({ ...c, tasks: c.tasks.map((t) => (t.categories?.length ? t : { ...t, needsCategory: true })) }));
}

/** Custom task fields (15 Dec 2026): each card's "show on cards" fields (up to 2, its project's order), filled ones only. */
export function markCardFields(columns: KanbanColumnData[], fieldsOf: (projectId: string) => readonly TaskFieldDef[]): KanbanColumnData[] {
  return columns.map((c) => ({
    ...c,
    tasks: c.tasks.map((t) => {
      if (!t.projectId || !t.fields) return t;
      const shown = fieldsOf(t.projectId)
        .filter((f) => f.showOnCard && !f.archived)
        .slice(0, MAX_CARD_FIELDS)
        .flatMap((f) => (t.fields![f.id] ? [{ name: f.name, value: formatFieldValue(f, t.fields![f.id]) }] : []));
      return shown.length ? { ...t, cardFields: shown } : t;
    }),
  }));
}

/**
 * Where a card dropped on a filtered board lands in the whole column (hidden cards keep their places):
 * just before the shown card it was dropped on, after the last shown card when dropped at the end, or
 * at the end of a column with none shown. `movingKey` is the card being moved.
 */
export function fullColumnIndex(full: KanbanColumnData[], shown: KanbanColumnData[], columnId: string, shownIndex: number, movingKey: string): number {
  const all = (full.find((c) => c.id === columnId)?.tasks ?? []).filter((t) => t.key !== movingKey);
  const visible = (shown.find((c) => c.id === columnId)?.tasks ?? []).filter((t) => t.key !== movingKey);
  const at = (key: string | undefined) => (key === undefined ? -1 : all.findIndex((t) => t.key === key));
  const before = at(visible[shownIndex]?.key);
  if (before >= 0) return before;
  const last = at(visible[visible.length - 1]?.key);
  return last >= 0 ? last + 1 : all.length;
}

/** Where a card dropped on a status lands in its own project: that project's first visible column of it. */
export function targetColumnFor(columns: ApiColumn[], status: TaskCategory): string | null {
  return (
    [...columns]
      .filter((c) => c.enabled !== false && c.category === status)
      .sort((a, b) => a.position - b.position)[0]?.id ?? null
  );
}

/**
 * When the board fits the window (each column's cards scroll on their own, under a header that
 * stays): a window at least 768px wide (a tablet in portrait with the menu as a rail, a laptop) and
 * 640px tall. A phone, or a phone or small window held sideways, scrolls the page as before:
 * columns a few cards tall would be harder to use than a long page.
 */
export const BOARD_FIT_QUERY = '(min-width: 48em) and (min-height: 40em)';
