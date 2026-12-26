import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { ApiAssignee } from '../../api/assignees';
import type { ApiChecklist, ApiChecklistItem } from '../../api/checklist';
import type { ApiColumn } from '../../api/columns';
import type { ApiComment } from '../../api/comments';
import type { ApiTask } from '../../api/tasks';
import { composeBoard } from '../board';
import type { OutboxItem, OutboxKind, OutboxTargetType } from './outbox';

/**
 * Offline app (design §5): what a change made without a connection looks like on screen before it is sent — the
 * cached task, its lists, comments, checklist and people, changed at once and marked "Waiting to send"
 * (`offlinePending`). Worked out from the queued change alone, so the same change can be put back after a sync
 * rewrote the copy (reapplyPending) while it still waits.
 */

/** The mark on a row changed (or made) offline and not sent yet. */
export const WAITING = 'offlinePending' as const;
export const WAITING_WORDS = 'Waiting to send';

export interface QueuedChange {
  kind: OutboxKind;
  target: { type: OutboxTargetType; id: string };
  payload: unknown;
  clientId?: string;
  /** When it was made (a new comment's time). */
  madeAt?: string;
  /** A file attached offline: its saved copy on this device (Task 13). */
  blobIds?: string[];
}

export interface ApplyContext {
  /** The signed-in person (a new comment is theirs; a task assigned to them shows in My Tasks). */
  meId?: string | null;
}

/** The query roots that hold task rows: one task, or lists of them (the board's own view holds them in `tasks`). */
const TASK_ROOTS = new Set(['task', 'tasks', 'my-tasks', 'project-tasks', 'board', 'calendar']);
/** Roots whose rows carry the mark (cleared before the waiting changes are put back); meetings: Task 12. */
const MARKED_ROOTS = new Set([...TASK_ROOTS, 'comments', 'checklist', 'assignees', 'meeting', 'my-action-items', 'attachments']);

type Row = Record<string, unknown> & { id?: unknown };
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const payloadOf = (c: { payload: unknown }): Record<string, unknown> => (isRecord(c.payload) ? c.payload : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const ROUTING_KEYS = ['taskId', 'meetingId', 'attendeeId'] as const;

/** The payload without the ids that only say where it goes (send.ts ROUTING_KEYS), nor the version it was made against. */
function fieldsOf(c: { payload: unknown }): Record<string, unknown> {
  const rest = { ...payloadOf(c) };
  for (const k of ROUTING_KEYS) delete rest[k];
  delete rest.baseVersion;
  return rest;
}

function queriesUnder(qc: QueryClient, roots: Set<string>) {
  return qc.getQueryCache().findAll({ predicate: (q) => typeof q.queryKey[0] === 'string' && roots.has(q.queryKey[0]) });
}

/** The board page's own view: columns, ids by key, its columns as the API gave them, and its tasks. */
type BoardView = { columns: unknown[]; idByKey?: Record<string, string>; apiColumns?: ApiColumn[]; tasks: ApiTask[] };
const isBoardView = (v: unknown): v is BoardView => isRecord(v) && Array.isArray(v.tasks) && Array.isArray(v.columns);

/** The board view again from its tasks (a card changed or added), when it has its columns. */
function recomposed(view: BoardView, tasks: ApiTask[]): BoardView {
  if (!view.apiColumns) return { ...view, tasks };
  return { ...view, tasks, columns: composeBoard(view.apiColumns, tasks), idByKey: Object.fromEntries(tasks.map((t) => [t.key, t.id])) };
}

/** Change one task wherever it is cached (its own key, every list holding it). */
function patchTask(qc: QueryClient, id: string, patch: (t: ApiTask) => ApiTask, opts: { recompose?: (view: BoardView) => boolean } = {}): void {
  const one = (t: unknown) => (isRecord(t) && t.id === id ? patch(t as unknown as ApiTask) : t);
  for (const q of queriesUnder(qc, TASK_ROOTS)) {
    const data = q.state.data;
    let next: unknown = data;
    if (Array.isArray(data)) {
      if (data.some((t) => isRecord(t) && t.id === id)) next = data.map(one);
    } else if (isBoardView(data)) {
      if (data.tasks.some((t) => t.id === id)) {
        const tasks = data.tasks.map(one) as ApiTask[];
        next = opts.recompose?.(data) === false ? { ...data, tasks } : recomposed(data, tasks);
      }
    } else if (isRecord(data) && Array.isArray(data.tasks)) {
      if (data.tasks.some((t) => isRecord(t) && t.id === id)) next = { ...data, tasks: data.tasks.map(one) };
    } else if (isRecord(data) && data.id === id) {
      next = patch(data as unknown as ApiTask);
    }
    if (next !== data) qc.setQueryData(q.queryKey, next);
  }
}

/** Put a task made offline in its own key and the lists it belongs in (the first place, as a new task shows). */
function insertTask(qc: QueryClient, row: ApiTask, ctx: ApplyContext): void {
  qc.setQueryData(['task', row.id], (old: ApiTask | undefined) => ({ ...(old ?? {}), ...row }));
  const mine = !!ctx.meId && (row.assignees ?? []).some((a) => a.id === ctx.meId);
  const lists: QueryKey[] = [['tasks', 'all'], ['project-tasks', row.projectId], ['project-tasks', row.projectId, 'summary'], ['board', row.projectId], ...(mine ? [['my-tasks']] : [])];
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return list;
    // e2e fix 5: already listed (put back after a sync): marked again, not added twice.
    if (list.some((t) => isRecord(t) && t.id === row.id)) return list.some((t) => isRecord(t) && t.id === row.id && !t[WAITING]) ? list.map((t) => (isRecord(t) && t.id === row.id ? { ...t, [WAITING]: true } : t)) : list;
    return [row, ...list];
  };
  for (const key of lists) {
    if (qc.getQueryData(key) !== undefined) qc.setQueryData(key, add);
  }
  // The board page's own views of its project (any day or month): the card shows in its column.
  for (const q of qc.getQueryCache().findAll({ queryKey: ['board', row.projectId] })) {
    const data = q.state.data;
    if (q.queryKey.length > 2 && isBoardView(data) && !data.tasks.some((t) => t.id === row.id)) {
      qc.setQueryData(q.queryKey, recomposed(data, [...data.tasks, { ...row, position: Number.MAX_SAFE_INTEGER }]));
    }
  }
}

/** A column's kind (to show a moved task's status), from any cached copy of its project's columns. */
function columnOf(qc: QueryClient, projectId: string | undefined, columnId: string): ApiColumn | null {
  const lists = projectId ? qc.getQueryCache().findAll({ queryKey: ['columns', projectId] }) : [];
  const views = qc.getQueryCache().findAll({ queryKey: ['board'] });
  for (const q of [...lists, ...views]) {
    const data = q.state.data;
    const cols = Array.isArray(data) ? data : isBoardView(data) ? (data.apiColumns ?? []) : [];
    const hit = (cols as ApiColumn[]).find((c) => isRecord(c) && c.id === columnId);
    if (hit) return hit;
  }
  return null;
}

function cachedTask(qc: QueryClient, id: string): ApiTask | undefined {
  return qc.getQueryData<ApiTask>(['task', id]);
}

function newTaskRow(change: QueuedChange, ctx: ApplyContext, qc: QueryClient): ApiTask {
  const p = fieldsOf(change);
  const id = change.clientId ?? change.target.id;
  const at = change.madeAt ?? new Date().toISOString();
  const columnId = str(p.columnId) ?? '';
  const projectId = str(p.projectId) ?? '';
  const column = columnOf(qc, projectId, columnId);
  const people = (qc.getQueryData<Array<{ id: string; firstName?: string; lastName?: string; username?: string; avatarUrl?: string | null }>>(['directory']) ?? []).filter(isRecord);
  const assignees = strs(p.assigneeIds).map((uid) => {
    const u = people.find((d) => d.id === uid);
    return { id: uid, name: u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || '' : '', avatarUrl: u?.avatarUrl ?? null };
  });
  return {
    id,
    // No number yet: the server gives it when the task is sent.
    key: '…',
    title: str(p.title) ?? '',
    description: str(p.description),
    projectId,
    columnId,
    columnCategory: column?.category ?? null,
    position: 0,
    priority: (str(p.priority) as ApiTask['priority']) ?? 'NORMAL',
    startDate: str(p.startDate),
    dueDate: str(p.dueDate),
    progress: 0,
    completedAt: null,
    createdAt: at,
    updatedAt: at,
    ...(p.isMilestone ? { isMilestone: true } : {}),
    ...(p.weight !== undefined ? { weight: p.weight as number | null } : {}),
    ...(p.recurrenceRule ? { recurrenceRule: p.recurrenceRule as ApiTask['recurrenceRule'] } : {}),
    ...(ctx.meId ? { createdById: ctx.meId } : {}),
    assignees,
    [WAITING]: true,
  } as ApiTask;
}

type ChecklistData = ApiChecklist;

function patchChecklist(qc: QueryClient, taskId: string, fn: (c: ChecklistData) => ChecklistData): void {
  const data = qc.getQueryData<ChecklistData>(['checklist', taskId]);
  if (!data || !Array.isArray(data.items)) return;
  qc.setQueryData(['checklist', taskId], fn(data));
}

/** The task a checklist item belongs to: the change says it (payload.taskId), else any cached checklist holding it. */
function checklistTaskOf(qc: QueryClient, change: QueuedChange): string | null {
  const said = str(payloadOf(change).taskId);
  if (said) return said;
  for (const q of qc.getQueryCache().findAll({ queryKey: ['checklist'] })) {
    const data = q.state.data as ChecklistData | undefined;
    if (q.queryKey.length === 2 && data && Array.isArray(data.items) && data.items.some((i) => i.id === change.target.id)) return String(q.queryKey[1]);
  }
  return null;
}

function withCounts(c: ChecklistData, items: ChecklistData['items']): ChecklistData {
  const leaves = items.filter((i) => !(i.childCount && i.childCount > 0));
  const done = leaves.filter((i) => i.done).length;
  return { ...c, items, done, total: leaves.length, progress: leaves.length ? Math.round((done / leaves.length) * 100) : 0 };
}

function commentTaskOf(qc: QueryClient, change: QueuedChange): string | null {
  const said = str(payloadOf(change).taskId);
  if (said) return said;
  for (const q of qc.getQueryCache().findAll({ queryKey: ['comments'] })) {
    const data = q.state.data;
    if (q.queryKey.length === 2 && Array.isArray(data) && data.some((c) => isRecord(c) && c.id === change.target.id)) return String(q.queryKey[1]);
  }
  return null;
}

/** Apply one change to the cached data and mark what it touched "Waiting to send". */
export function applyChange(qc: QueryClient, change: QueuedChange, ctx: ApplyContext = {}): void {
  const p = fieldsOf(change);
  const id = change.target.id;
  switch (change.kind) {
    case 'task.update':
      patchTask(qc, id, (t) => ({ ...t, ...p, [WAITING]: true }));
      return;
    case 'task.move': {
      const columnId = str(p.columnId);
      if (!columnId) return;
      const column = columnOf(qc, cachedTask(qc, id)?.projectId, columnId);
      patchTask(
        qc,
        id,
        (t) => ({
          ...t,
          columnId,
          ...(column ? { columnCategory: column.category, completedAt: column.category === 'DONE' ? (t.completedAt ?? change.madeAt ?? new Date().toISOString()) : null } : {}),
          [WAITING]: true,
        }),
        // The board placed the card where it was dropped: its columns are rebuilt only when it isn't there yet.
        { recompose: (view) => !(view.columns as Array<{ id: string; tasks: Array<{ key: string }> }>).some((c) => c.id === columnId && c.tasks?.some((k) => k.key === view.tasks.find((t) => t.id === id)?.key)) },
      );
      return;
    }
    case 'task.create':
      insertTask(qc, newTaskRow(change, ctx, qc), ctx);
      return;
    case 'checklist.add': {
      const itemId = change.clientId;
      if (!itemId) return;
      patchChecklist(qc, id, (c) => {
        // e2e fix 5: already shown (the change put back after a sync): marked again, not added twice.
        if (c.items.some((i) => i.id === itemId)) return { ...c, items: c.items.map((i) => (i.id === itemId && !(i as unknown as Row)[WAITING] ? ({ ...i, [WAITING]: true } as ApiChecklistItem) : i)) };
        const parentId = str(p.parentId);
        const listId = str(p.listId) ?? c.lists?.[0]?.id;
        const parent = parentId ? c.items.find((i) => i.id === parentId) : undefined;
        const item = {
          id: itemId,
          taskId: id,
          text: str(p.text) ?? '',
          done: false,
          position: 0,
          ...(listId ? { listId } : {}),
          parentId: parentId ?? null,
          depth: parent ? (parent.depth ?? 0) + 1 : 0,
          [WAITING]: true,
        } as ApiChecklistItem;
        const items = [...c.items];
        // After the item it was added after, else after the last item of its place (its parent's, its list's).
        const afterId = str(p.afterId);
        let at = afterId ? items.findIndex((i) => i.id === afterId) : -1;
        if (at < 0) {
          for (let i = items.length - 1; i >= 0; i--) {
            const x = items[i]!;
            if (parentId ? x.id === parentId || x.parentId === parentId : !listId || x.listId === listId) {
              at = i;
              break;
            }
          }
        }
        items.splice(at < 0 ? items.length : at + 1, 0, item);
        return withCounts(c, items);
      });
      return;
    }
    case 'checklist.update': {
      const taskId = checklistTaskOf(qc, change);
      if (!taskId) return;
      patchChecklist(qc, taskId, (c) => withCounts(c, c.items.map((i) => (i.id === id ? ({ ...i, ...p, [WAITING]: true } as ApiChecklistItem) : i))));
      return;
    }
    case 'checklist.remove': {
      const taskId = checklistTaskOf(qc, change);
      if (!taskId) return;
      patchChecklist(qc, taskId, (c) => {
        // The item and everything under it.
        const gone = new Set([id]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const i of c.items) if (i.parentId && gone.has(i.parentId) && !gone.has(i.id)) grew = !!gone.add(i.id);
        }
        return withCounts(c, c.items.filter((i) => !gone.has(i.id)));
      });
      return;
    }
    case 'comment.add': {
      const commentId = change.clientId;
      if (!commentId) return;
      const comment: ApiComment & Row = {
        id: commentId,
        taskId: id,
        userId: ctx.meId ?? '',
        body: str(p.body) ?? '',
        createdAt: change.madeAt ?? new Date().toISOString(),
        editedAt: null,
        parentId: str(p.parentId),
        ...(p.clientVisible ? { clientVisible: true } : {}),
        [WAITING]: true,
      };
      qc.setQueryData<unknown[]>(['comments', id], (old) => {
        const list = Array.isArray(old) ? old : [];
        // e2e fix 5: already shown: marked again, not added twice.
        return list.some((c) => isRecord(c) && c.id === commentId) ? list.map((c) => (isRecord(c) && c.id === commentId && !c[WAITING] ? { ...c, [WAITING]: true } : c)) : [...list, comment];
      });
      return;
    }
    case 'comment.edit': {
      const taskId = commentTaskOf(qc, change);
      if (!taskId) return;
      qc.setQueryData<unknown[]>(['comments', taskId], (old) =>
        Array.isArray(old) ? old.map((c) => (isRecord(c) && c.id === id ? { ...c, body: str(p.body) ?? c.body, editedAt: change.madeAt ?? new Date().toISOString(), [WAITING]: true } : c)) : old,
      );
      return;
    }
    case 'assignees.merge': {
      const add = strs(p.add);
      const remove = new Set(strs(p.remove));
      const people = (qc.getQueryData<Array<ApiAssignee & { avatarUrl?: string | null }>>(['directory']) ?? []).filter(isRecord);
      const person = (uid: string) => people.find((d) => d.id === uid);
      qc.setQueryData<ApiAssignee[]>(['assignees', id], (old) => {
        if (!Array.isArray(old)) return old;
        const kept = old.filter((a) => !remove.has(a.id));
        for (const uid of add) {
          if (kept.some((a) => a.id === uid)) continue;
          const u = person(uid);
          kept.push({ id: uid, username: u?.username ?? '', email: u?.email ?? '', firstName: u?.firstName ?? '', lastName: u?.lastName ?? '', [WAITING]: true } as ApiAssignee);
        }
        return kept;
      });
      patchTask(qc, id, (t) => {
        const kept = (t.assignees ?? []).filter((a) => !remove.has(a.id));
        for (const uid of add) {
          if (kept.some((a) => a.id === uid)) continue;
          const u = person(uid);
          kept.push({ id: uid, name: u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username : '', avatarUrl: u?.avatarUrl ?? null });
        }
        return { ...t, assignees: kept, [WAITING]: true };
      });
      return;
    }
    case 'fields.set': {
      // Custom task fields: the values typed, on the task at once (null clears).
      const values = isRecord(p.values) ? p.values : {};
      patchTask(qc, id, (t) => {
        const next: Record<string, string> = { ...(t.fields ?? {}) };
        for (const [k, v] of Object.entries(values)) {
          if (typeof v === 'string' && v !== '') next[k] = v;
          else delete next[k];
        }
        return { ...t, fields: next, [WAITING]: true };
      });
      return;
    }
    case 'tags.merge': {
      const add = strs(p.add);
      const remove = new Set(strs(p.remove).map((n) => n.toLowerCase()));
      patchTask(qc, id, (t) => {
        const kept = (t.tags ?? []).filter((g) => !remove.has(g.name.toLowerCase()));
        for (const name of add) if (!kept.some((g) => g.name.toLowerCase() === name.toLowerCase())) kept.push({ id: name, name, color: '' });
        return { ...t, tags: kept, [WAITING]: true };
      });
      return;
    }
    case 'categories.merge': {
      // Added and removed one by one, named from the project's list when it is cached.
      const add = strs(p.add);
      const remove = new Set(strs(p.remove));
      patchTask(qc, id, (t) => {
        const known = qc.getQueryData<{ categories?: Array<{ id: string; name: string; color: string; retired?: boolean }> }>(['categories', t.projectId])?.categories ?? [];
        const kept = (t.categories ?? []).filter((c) => !remove.has(c.id));
        for (const cid of add) {
          if (kept.some((c) => c.id === cid)) continue;
          const c = known.find((k) => k.id === cid);
          kept.push({ id: cid, name: c?.name ?? '', color: c?.color ?? '', retired: c?.retired === true });
        }
        return { ...t, categories: kept, [WAITING]: true };
      });
      return;
    }
    case 'categories.set': {
      // Exactly these, named from the project's list when it is cached (the server's order comes back on sync).
      const ids = strs(p.categoryIds);
      patchTask(qc, id, (t) => {
        const known = qc.getQueryData<{ categories?: Array<{ id: string; name: string; color: string; retired?: boolean }> }>(['categories', t.projectId])?.categories ?? [];
        const had = t.categories ?? [];
        const chips = ids.map((cid) => {
          const c = known.find((k) => k.id === cid) ?? had.find((k) => k.id === cid);
          return { id: cid, name: c?.name ?? '', color: c?.color ?? '', retired: c?.retired === true };
        });
        return { ...t, categories: chips, [WAITING]: true };
      });
      return;
    }
    case 'note.add':
    case 'note.edit':
    case 'actionItem.add':
    case 'actionItem.update':
    case 'attendance.set':
      applyMeetingChange(qc, change, ctx);
      return;
    case 'file.upload': {
      // Task 13: listed at once, "Waiting to upload", shown from its copy on this device.
      const fileId = change.clientId;
      if (!fileId) return;
      const row: Row = {
        id: fileId,
        taskId: id,
        uploadedById: ctx.meId ?? '',
        filename: str(p.name) ?? 'file',
        mimeType: str(p.mimeType) ?? 'application/octet-stream',
        sizeBytes: typeof p.sizeBytes === 'number' ? p.sizeBytes : 0,
        url: '',
        createdAt: change.madeAt ?? new Date().toISOString(),
        ...(change.blobIds?.[0] ? { localBlobId: change.blobIds[0] } : {}),
        [WAITING]: true,
      };
      qc.setQueryData<unknown[]>(['attachments', id], (old) => {
        const list = Array.isArray(old) ? old : [];
        return list.some((a) => isRecord(a) && a.id === fileId) ? list.map((a) => (isRecord(a) && a.id === fileId ? { ...a, [WAITING]: true } : a)) : [...list, row];
      });
      return;
    }
    case 'noteFile.upload': {
      // Files on meetings: listed at once in the meeting's files (newest first), "Waiting to upload", shown from this device.
      const fileId = change.clientId;
      const meetingId = str(payloadOf(change).meetingId);
      if (!fileId || !meetingId) return;
      const row: Row = {
        id: fileId,
        noteId: id,
        meetingId,
        uploadedById: ctx.meId ?? '',
        filename: str(p.name) ?? 'file',
        mimeType: str(p.mimeType) ?? 'application/octet-stream',
        sizeBytes: typeof p.sizeBytes === 'number' ? p.sizeBytes : 0,
        url: '',
        createdAt: change.madeAt ?? new Date().toISOString(),
        ...(change.blobIds?.[0] ? { localBlobId: change.blobIds[0] } : {}),
        [WAITING]: true,
      };
      qc.setQueryData<unknown[]>(['meeting', meetingId, 'files'], (old) => {
        const list = Array.isArray(old) ? old : [];
        return list.some((a) => isRecord(a) && a.id === fileId) ? list.map((a) => (isRecord(a) && a.id === fileId ? { ...a, [WAITING]: true } : a)) : [row, ...list];
      });
      return;
    }
    default:
      return;
  }
}

/** Take every "Waiting to send" mark off (what is still waiting is marked again right after). */
export function clearWaitingMarks(qc: QueryClient): void {
  const unmark = (v: unknown): unknown => {
    if (!isRecord(v) || !(WAITING in v)) return v;
    const rest = { ...v };
    delete rest[WAITING];
    return rest;
  };
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.some((x) => isRecord(x) && WAITING in x) ? v.map(unmark) : v;
    if (isRecord(v)) {
      let out: Record<string, unknown> = v;
      if (WAITING in v) out = unmark(v) as Record<string, unknown>;
      for (const k of ['tasks', 'items', 'attendees', 'openFromEarlier'] as const) {
        const inner = out[k];
        if (Array.isArray(inner) && inner.some((x) => isRecord(x) && WAITING in x)) out = { ...out, [k]: inner.map(unmark) };
      }
      return out;
    }
    return v;
  };
  for (const q of queriesUnder(qc, MARKED_ROOTS)) {
    const data = q.state.data;
    const next = clean(data);
    if (next !== data) qc.setQueryData(q.queryKey, next);
  }
}

/** The states of a change that is still to be sent (or held for the person): its change stays on screen. */
const STILL_WAITING = new Set(['pending', 'sending', 'clash']);

/**
 * After a sync wrote the copy again (or any time): the marks come off, then every change still waiting is put back
 * on, oldest first — so a sync never makes a person's own unsent change disappear from the screen.
 */
export function reapplyPending(qc: QueryClient, items: OutboxItem[], ctx: ApplyContext = {}): void {
  clearWaitingMarks(qc);
  const waiting = items.filter((i) => STILL_WAITING.has(i.state) && !i.discardRequested).sort((a, b) => a.queuedAt - b.queuedAt);
  for (const it of waiting) {
    try {
      applyChange(qc, it, ctx);
    } catch {
      // One change that doesn't fit the copy any more never stops the others.
    }
  }
}

/** Take one row (by id) out of every task list and its own key: a task made offline that is not coming. */
function dropTaskRow(qc: QueryClient, id: string): void {
  qc.removeQueries({ queryKey: ['task', id], exact: true });
  for (const q of queriesUnder(qc, TASK_ROOTS)) {
    const data = q.state.data;
    if (Array.isArray(data) && data.some((t) => isRecord(t) && t.id === id)) qc.setQueryData(q.queryKey, data.filter((t) => !(isRecord(t) && t.id === id)));
    else if (isBoardView(data) && data.tasks.some((t) => t.id === id)) qc.setQueryData(q.queryKey, recomposed(data, data.tasks.filter((t) => t.id !== id)));
    else if (isRecord(data) && Array.isArray(data.tasks) && data.tasks.some((t) => isRecord(t) && t.id === id)) qc.setQueryData(q.queryKey, { ...data, tasks: data.tasks.filter((t) => !(isRecord(t) && t.id === id)) });
  }
}

/**
 * A change that will not be sent (refused, discarded, or settled "Keep theirs"): what it showed is taken back —
 * a row it made goes, a value it changed returns to what the person saw before (its base). What can't be worked
 * out here (a move, a delete) is read again from the server by the caller.
 */
export function revertChange(qc: QueryClient, change: QueuedChange & { base?: unknown }): void {
  const p = fieldsOf(change);
  const id = change.target.id;
  const base = isRecord(change.base) ? change.base : null;
  switch (change.kind) {
    case 'task.update':
      if (base) patchTask(qc, id, (t) => ({ ...t, ...base }));
      return;
    case 'task.create':
      dropTaskRow(qc, change.clientId ?? id);
      return;
    case 'fields.set':
      // The task's field values as the person saw them before.
      if (base) patchTask(qc, id, (t) => ({ ...t, fields: Object.fromEntries(Object.entries(base).filter((e): e is [string, string] => typeof e[1] === 'string')) }));
      return;
    case 'checklist.add': {
      const itemId = change.clientId;
      if (itemId) patchChecklist(qc, id, (c) => withCounts(c, c.items.filter((i) => i.id !== itemId)));
      return;
    }
    case 'checklist.update': {
      const taskId = checklistTaskOf(qc, change);
      if (taskId && base) patchChecklist(qc, taskId, (c) => withCounts(c, c.items.map((i) => (i.id === id ? ({ ...i, ...base } as ApiChecklistItem) : i))));
      return;
    }
    case 'comment.add': {
      const commentId = change.clientId;
      if (commentId) qc.setQueryData<unknown[]>(['comments', id], (old) => (Array.isArray(old) ? old.filter((c) => !(isRecord(c) && c.id === commentId)) : old));
      return;
    }
    case 'comment.edit': {
      const taskId = commentTaskOf(qc, change);
      if (taskId && base && typeof base.body === 'string') {
        qc.setQueryData<unknown[]>(['comments', taskId], (old) => (Array.isArray(old) ? old.map((c) => (isRecord(c) && c.id === id ? { ...c, body: base.body } : c)) : old));
      }
      return;
    }
    case 'assignees.merge':
    case 'tags.merge':
    case 'categories.merge':
      // The other way round: who was added goes, who was taken off comes back.
      applyChange(qc, { ...change, payload: { add: strs(p.remove), remove: strs(p.add) } });
      return;
    case 'note.add':
    case 'note.edit':
    case 'actionItem.add':
    case 'actionItem.update':
    case 'attendance.set':
      revertMeetingChange(qc, change, base);
      return;
    case 'file.upload': {
      const fileId = change.clientId;
      if (fileId) qc.setQueryData<unknown[]>(['attachments', id], (old) => (Array.isArray(old) ? old.filter((a) => !(isRecord(a) && a.id === fileId)) : old));
      return;
    }
    case 'noteFile.upload': {
      const fileId = change.clientId;
      const meetingId = str(payloadOf(change).meetingId);
      if (fileId && meetingId) qc.setQueryData<unknown[]>(['meeting', meetingId, 'files'], (old) => (Array.isArray(old) ? old.filter((a) => !(isRecord(a) && a.id === fileId)) : old));
      return;
    }
    default:
      return;
  }
}

/**
 * A create was answered: the row shown under its client id becomes the server's row (same place in every list),
 * and the client id's own key goes — the task, comment or checklist item is the server's now.
 */
export function replaceCreated(qc: QueryClient, change: QueuedChange, answer: unknown): string | null {
  const clientId = change.clientId;
  const data = isRecord(answer) && isRecord(answer.data) ? answer.data : isRecord(answer) ? answer : null;
  const realId = data && typeof data.id === 'string' && data.id ? data.id : null;
  if (!clientId || !realId || !data) return null;
  const swap = (row: unknown) => (isRecord(row) && row.id === clientId ? { ...data } : row);
  switch (change.kind) {
    case 'task.create': {
      qc.setQueryData(['task', realId], (old: object | undefined) => ({ ...(old ?? {}), ...data }));
      qc.removeQueries({ queryKey: ['task', clientId], exact: true });
      for (const q of queriesUnder(qc, TASK_ROOTS)) {
        const v = q.state.data;
        if (Array.isArray(v) && v.some((t) => isRecord(t) && t.id === clientId)) {
          // Already listed under its real id too (a refetch): the client copy just goes.
          qc.setQueryData(q.queryKey, v.some((t) => isRecord(t) && t.id === realId) ? v.filter((t) => !(isRecord(t) && t.id === clientId)) : v.map(swap));
        } else if (isBoardView(v) && v.tasks.some((t) => t.id === clientId)) {
          const tasks = (v.tasks.some((t) => t.id === realId) ? v.tasks.filter((t) => t.id !== clientId) : v.tasks.map(swap)) as ApiTask[];
          qc.setQueryData(q.queryKey, recomposed(v, tasks));
        }
      }
      return realId;
    }
    case 'comment.add':
      qc.setQueryData<unknown[]>(['comments', change.target.id], (old) =>
        Array.isArray(old) ? (old.some((c) => isRecord(c) && c.id === realId) ? old.filter((c) => !(isRecord(c) && c.id === clientId)) : old.map(swap)) : old,
      );
      return realId;
    case 'checklist.add':
      patchChecklist(qc, change.target.id, (c) =>
        withCounts(c, (c.items.some((i) => i.id === realId) ? c.items.filter((i) => i.id !== clientId) : c.items.map((i) => (i.id === clientId ? ({ ...i, ...data } as ApiChecklistItem) : i))) as ApiChecklistItem[]),
      );
      return realId;
    case 'note.add':
    case 'actionItem.add':
      for (const key of meetingListKeys(qc, change.kind === 'note.add' ? 'notes' : 'action-items')) {
        qc.setQueryData<unknown[]>(key, (old) =>
          Array.isArray(old) && old.some((r) => isRecord(r) && r.id === clientId) ? (old.some((r) => isRecord(r) && r.id === realId) ? old.filter((r) => !(isRecord(r) && r.id === clientId)) : old.map(swap)) : old,
        );
      }
      return realId;
    case 'file.upload':
      // The waiting file becomes the server's (its own address; the copy on this device is let go).
      qc.setQueryData<unknown[]>(['attachments', change.target.id], (old) =>
        Array.isArray(old) ? (old.some((a) => isRecord(a) && a.id === realId) ? old.filter((a) => !(isRecord(a) && a.id === clientId)) : old.map(swap)) : old,
      );
      return realId;
    case 'noteFile.upload': {
      const meetingId = str(payloadOf(change).meetingId);
      if (meetingId) {
        qc.setQueryData<unknown[]>(['meeting', meetingId, 'files'], (old) =>
          Array.isArray(old) ? (old.some((a) => isRecord(a) && a.id === realId) ? old.filter((a) => !(isRecord(a) && a.id === clientId)) : old.map(swap)) : old,
        );
      }
      return realId;
    }
    default:
      return realId;
  }
}

/** The query keys a change shows in: read again from the server once it is settled one way or the other. */
export function keysOf(qc: QueryClient, change: QueuedChange): QueryKey[] {
  if (change.kind === 'noteFile.upload') {
    // Files on meetings: the meeting's files (its notes' file chips and the Files section read the one list).
    const meetingId = str(payloadOf(change).meetingId);
    return meetingId ? [['meeting', meetingId, 'files']] : [['meeting']];
  }
  if (MEETING_KINDS.has(change.kind)) {
    // The meeting's own keys (its notes, action items, people); action items also show in My Action Items.
    const meetingId = meetingOf(qc, change);
    const keys: QueryKey[] = meetingId ? [['meeting', meetingId]] : [['meeting']];
    if (change.kind === 'actionItem.add' || change.kind === 'actionItem.update') keys.push(['my-action-items']);
    return keys;
  }
  const p = payloadOf(change);
  const taskId =
    change.target.type === 'task'
      ? change.target.id
      : str(p.taskId) ?? (change.kind === 'comment.edit' ? commentTaskOf(qc, change) : checklistTaskOf(qc, change));
  const keys: QueryKey[] = [...[...TASK_ROOTS].filter((r) => r !== 'task').map((r) => [r] as QueryKey)];
  if (taskId) keys.push(['task', taskId], ['comments', taskId], ['checklist', taskId], ['assignees', taskId]);
  if (taskId && change.kind === 'file.upload') keys.push(['attachments', taskId]);
  return keys;
}

// ---- meetings (Task 12): notes, action items and attendance -------------------------------------------------------

const MEETING_KINDS = new Set<OutboxKind>(['note.add', 'note.edit', 'actionItem.add', 'actionItem.update', 'attendance.set']);

/** Every cached list of one part of a meeting (['meeting', id, 'notes'|'action-items'|'attendees']); action items also My Action Items. */
function meetingListKeys(qc: QueryClient, part: 'notes' | 'action-items' | 'attendees', meetingId?: string | null): QueryKey[] {
  const keys = qc
    .getQueryCache()
    .findAll({ queryKey: meetingId ? ['meeting', meetingId, part] : ['meeting'] })
    .filter((q) => q.queryKey.length === 3 && q.queryKey[2] === part)
    .map((q) => q.queryKey);
  if (part === 'action-items') for (const q of qc.getQueryCache().findAll({ queryKey: ['my-action-items'] })) keys.push(q.queryKey);
  return keys;
}

/** The meeting a change belongs to: its target (a create, attendance), the payload's routing id, else a cached list holding its row. */
function meetingOf(qc: QueryClient, change: QueuedChange): string | null {
  if (change.target.type === 'meeting') return change.target.id;
  const said = str(payloadOf(change).meetingId);
  if (said) return said;
  const part = change.kind === 'note.edit' ? 'notes' : 'action-items';
  for (const key of meetingListKeys(qc, part)) {
    if (key[0] !== 'meeting') continue;
    const data = qc.getQueryData(key);
    if (Array.isArray(data) && data.some((r) => isRecord(r) && r.id === change.target.id)) return String(key[1]);
  }
  return null;
}

/** Change one row (by id) wherever these lists hold it. */
function patchRows(qc: QueryClient, keys: QueryKey[], id: string, fn: (row: Row) => Row): void {
  for (const key of keys) {
    const data = qc.getQueryData(key);
    if (Array.isArray(data) && data.some((r) => isRecord(r) && r.id === id)) qc.setQueryData(key, data.map((r) => (isRecord(r) && r.id === id ? fn(r) : r)));
  }
}

function addRow(qc: QueryClient, key: QueryKey, row: Row, createIfMissing: boolean): void {
  const old = qc.getQueryData(key);
  if (old === undefined && !createIfMissing) return;
  const list = Array.isArray(old) ? old : [];
  if (list.some((r) => isRecord(r) && r.id === row.id)) {
    // e2e fix 5: already shown (put back after a sync): marked again when it is a waiting row, not added twice.
    if (row[WAITING] && list.some((r) => isRecord(r) && r.id === row.id && !r[WAITING])) qc.setQueryData(key, list.map((r) => (isRecord(r) && r.id === row.id ? { ...r, [WAITING]: true } : r)));
    return;
  }
  qc.setQueryData(key, [...list, row]);
}

function dropRow(qc: QueryClient, keys: QueryKey[], id: string): void {
  for (const key of keys) {
    const data = qc.getQueryData(key);
    if (Array.isArray(data) && data.some((r) => isRecord(r) && r.id === id)) qc.setQueryData(key, data.filter((r) => !(isRecord(r) && r.id === id)));
  }
}

/** A note's fields as the note shows them (the API's `format` is the note's `bodyFormat`). */
function noteFields(p: Record<string, unknown>): Row {
  const out: Row = { ...p };
  if ('format' in out) {
    out.bodyFormat = out.format;
    delete out.format;
  }
  return out;
}

const NOTE_CONTENT = ['body', 'type', 'agendaItemId'];

/** A status as an action item shows it: done now (or when it was), or not done. */
function withStatus(row: Row, fields: Row, at: string): Row {
  const next = { ...row, ...fields };
  if (typeof fields.status === 'string') next.completedAt = fields.status === 'COMPLETED' ? (row.completedAt ?? at) : null;
  return next;
}

/** The attendee `attendeeId` changed in the meeting's roster and in the meeting's own copy (its `attendees`). */
function patchAttendee(qc: QueryClient, meetingId: string, attendeeId: string, fn: (a: Row) => Row): void {
  patchRows(qc, [['meeting', meetingId, 'attendees']], attendeeId, fn);
  const meeting = qc.getQueryData(['meeting', meetingId]);
  if (isRecord(meeting) && Array.isArray(meeting.attendees) && meeting.attendees.some((a) => isRecord(a) && a.id === attendeeId)) {
    qc.setQueryData(['meeting', meetingId], { ...meeting, attendees: meeting.attendees.map((a) => (isRecord(a) && a.id === attendeeId ? fn(a) : a)) });
  }
}

function applyMeetingChange(qc: QueryClient, change: QueuedChange, ctx: ApplyContext): void {
  const p = fieldsOf(change);
  const id = change.target.id;
  const at = change.madeAt ?? new Date().toISOString();
  const meetingId = meetingOf(qc, change);
  switch (change.kind) {
    case 'note.add': {
      const noteId = change.clientId;
      if (!noteId || !meetingId) return;
      const row: Row = {
        id: noteId,
        meetingId,
        agendaItemId: str(p.agendaItemId),
        authorId: ctx.meId ?? '',
        type: str(p.type) ?? 'DISCUSSION',
        body: str(p.body) ?? '',
        bodyFormat: str(p.format) ?? 'PLAIN',
        highlighted: p.highlighted === true,
        decidedBy: Array.isArray(p.decidedBy) ? p.decidedBy : [],
        taskId: null,
        actionItemId: null,
        decisionId: null,
        createdAt: at,
        editedAt: null,
        [WAITING]: true,
      };
      // Shown as the notes list shows a new one: last.
      addRow(qc, ['meeting', meetingId, 'notes'], row, true);
      return;
    }
    case 'note.edit': {
      const fields = noteFields(p);
      const content = NOTE_CONTENT.some((f) => f in fields);
      patchRows(qc, meetingListKeys(qc, 'notes', meetingId), id, (n) => ({
        ...n,
        ...fields,
        ...(content ? { editedAt: at, ...(ctx.meId ? { editedById: ctx.meId } : {}) } : {}),
        [WAITING]: true,
      }));
      return;
    }
    case 'actionItem.add': {
      const itemId = change.clientId;
      if (!itemId || !meetingId) return;
      const meeting = qc.getQueryData(['meeting', meetingId]);
      const row: Row = {
        id: itemId,
        meetingId,
        agendaItemId: str(p.agendaItemId),
        sourceNoteId: str(p.sourceNoteId),
        projectId: isRecord(meeting) ? (str(meeting.projectId) ?? null) : null,
        description: str(p.description) ?? '',
        assigneeId: str(p.assigneeId),
        priority: str(p.priority) ?? 'NORMAL',
        status: 'OPEN',
        dueDate: str(p.dueDate),
        progress: 0,
        completedAt: null,
        taskId: null,
        createdById: ctx.meId ?? '',
        createdAt: at,
        updatedAt: at,
        overdue: false,
        [WAITING]: true,
      };
      addRow(qc, ['meeting', meetingId, 'action-items'], row, true);
      // Mine: in My Action Items too (its lists already read; an open-only list holds it — it is open).
      if (ctx.meId && row.assigneeId === ctx.meId) {
        for (const q of qc.getQueryCache().findAll({ queryKey: ['my-action-items'] })) addRow(qc, q.queryKey, row, false);
      }
      return;
    }
    case 'actionItem.update':
      patchRows(qc, meetingListKeys(qc, 'action-items', meetingId), id, (r) => ({ ...withStatus(r, p, at), [WAITING]: true }));
      patchCarried(qc, id, (r) => ({ ...r, ...p, [WAITING]: true }));
      return;
    case 'attendance.set': {
      const attendeeId = str(payloadOf(change).attendeeId);
      const attendance = str(p.attendance);
      if (!attendeeId || !attendance || !meetingId) return;
      patchAttendee(qc, meetingId, attendeeId, (a) => ({ ...a, attendance, [WAITING]: true }));
      return;
    }
    default:
      return;
  }
}

function revertMeetingChange(qc: QueryClient, change: QueuedChange, base: Record<string, unknown> | null): void {
  const id = change.target.id;
  const meetingId = meetingOf(qc, change);
  switch (change.kind) {
    case 'note.add':
      if (change.clientId) dropRow(qc, meetingListKeys(qc, 'notes', meetingId), change.clientId);
      return;
    case 'note.edit':
      if (base) patchRows(qc, meetingListKeys(qc, 'notes', meetingId), id, (n) => ({ ...n, ...noteFields(base) }));
      return;
    case 'actionItem.add':
      if (change.clientId) dropRow(qc, meetingListKeys(qc, 'action-items', meetingId), change.clientId);
      return;
    case 'actionItem.update':
      if (base) {
        patchRows(qc, meetingListKeys(qc, 'action-items', meetingId), id, (r) => withStatus(r, base, new Date().toISOString()));
        patchCarried(qc, id, (r) => ({ ...r, ...base }));
      }
      return;
    case 'attendance.set': {
      const attendeeId = str(payloadOf(change).attendeeId);
      const was = base ? str(base.attendance) : null;
      if (attendeeId && was && meetingId) patchAttendee(qc, meetingId, attendeeId, (a) => ({ ...a, attendance: was }));
      return;
    }
    default:
      return;
  }
}

/**
 * An action item carried into a later meeting of its series (['meeting', id, 'series'].openFromEarlier): the
 * Table view changes its status there, so the change shows there too.
 */
function patchCarried(qc: QueryClient, itemId: string, fn: (row: Row) => Row): void {
  for (const q of qc.getQueryCache().findAll({ queryKey: ['meeting'] })) {
    if (q.queryKey.length !== 3 || q.queryKey[2] !== 'series') continue;
    const data = q.state.data;
    if (!isRecord(data) || !Array.isArray(data.openFromEarlier) || !data.openFromEarlier.some((r) => isRecord(r) && r.id === itemId)) continue;
    qc.setQueryData(q.queryKey, { ...data, openFromEarlier: data.openFromEarlier.map((r) => (isRecord(r) && r.id === itemId ? fn(r) : r)) });
  }
}

/**
 * A meeting change was sent: the server's row (its new version, the note's words as it cleaned them) replaces what
 * was shown for it, unmarked — so the next edit is made against what the server has. Creates: replaceCreated.
 */
export function takeAnswer(qc: QueryClient, change: QueuedChange, answer: unknown): void {
  if (change.kind !== 'note.edit' && change.kind !== 'actionItem.update') return;
  const data = isRecord(answer) && isRecord(answer.data) ? answer.data : null;
  if (!data || data.id !== change.target.id) return;
  const part = change.kind === 'note.edit' ? 'notes' : 'action-items';
  const server = (r: Row): Row => {
    // A later copy already here (a refresh brought a newer edit) stays.
    if (typeof r.version === 'number' && typeof data.version === 'number' && r.version > data.version) return r;
    const next: Row = { ...r, ...data };
    delete next[WAITING];
    return next;
  };
  patchRows(qc, meetingListKeys(qc, part, meetingOf(qc, change)), change.target.id, server);
  if (change.kind === 'actionItem.update') patchCarried(qc, change.target.id, (r) => {
    if (typeof r.version === 'number' && typeof data.version === 'number' && r.version > data.version) return r;
    const next: Row = { ...r, status: data.status ?? r.status };
    delete next[WAITING];
    return next;
  });
}
