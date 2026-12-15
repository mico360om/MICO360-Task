import type { QueryClient } from '@tanstack/react-query';
import type { ApiAssignee } from '../../api/assignees';
import type { ApiChecklist, ChecklistPlace } from '../../api/checklist';
import type { ApiComment, CommentReply } from '../../api/comments';
import type { ApiTask, NewTaskInput } from '../../api/tasks';
import { ApiError } from '../api-client';
import { offlineMode } from './mode';
import { applyChange, type QueuedChange } from './optimistic';
import type { AmendResult, OutboxItem, OutboxKind, OutboxTargetType } from './outbox';
import { currentOfflineSession } from './sync';
import { OFFLINE_SAVE_FAILED } from './online-only';

/**
 * Offline app (design §5): a task change made in the installed app goes as it always did while there is a
 * connection; without one (or when the request finds none) it is shown at once, marked "Waiting to send", and
 * kept in the person's outbox to be sent when the connection returns. A normal browser tab never queues.
 * Payloads follow send.ts's conventions (routing ids taskId; a create's target is its own client id).
 */

export interface OfflineAction<T> {
  kind: OutboxKind;
  target: { type: OutboxTargetType; id: string };
  payload: unknown;
  /** Each field changed as the person saw it before the change (assignees/tags: the set before). */
  base?: unknown;
  /** A create's own id until the server gives the real one (sent as X-Client-Id). */
  clientId?: string;
  /** The key the online try used, so a create that did reach the server is never made twice. */
  idempotencyKey?: string;
  /** The request as the page makes it today. */
  online: () => Promise<T>;
  /** The change on screen (the cached data), when it is queued. */
  apply: (qc: QueryClient) => void;
  /** What the Sync panel calls it. */
  label: string;
  /**
   * Fold into a change of the same thing still waiting (a note saved again offline), instead of adding another:
   * `match` finds it, `merge` gives its new payload and base (its key and place stay — outbox.amend).
   */
  fold?: { match: (item: OutboxItem) => boolean; merge: (item: OutboxItem) => AmendResult };
}

// In online-only.ts (light: the top bar's words use it without loading this module); re-exported here.
export { OFFLINE_SAVE_FAILED };

/** A new row's id until the server gives it one: fits the server's X-Client-Id rule (≤ 40 of [A-Za-z0-9_.:-]). */
export function newClientId(): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `c${random}`.slice(0, 33);
}

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * The request never reached an answer for want of a connection: the browser's network failure (TypeError), a cut
 * (AbortError), or the browser saying it is offline. Anything else (the server's answer, a bug) is the page's, as before.
 */
export function noConnection(e: unknown): boolean {
  if (e instanceof ApiError) return false;
  if (e instanceof TypeError) return true;
  if (e && typeof e === 'object' && (e as { name?: unknown }).name === 'AbortError') return true;
  return browserOffline();
}

/**
 * Installed + offline (or the request fails with no connection) → the change goes in the outbox, then shows on
 * screen, and the answer is 'queued'. Otherwise the online call exactly as today (its answer, its error).
 */
export async function runOrQueue<T>(action: OfflineAction<T>): Promise<T | 'queued'> {
  const session = offlineMode() === 'installed' ? currentOfflineSession() : null;
  if (!session) return action.online();
  if (!browserOffline()) {
    try {
      return await action.online();
    } catch (e) {
      if (!noConnection(e)) throw e;
    }
    // The try may have reached the server (its answer lost): the kept copy is never folded into.
    return queueOn(session, action, true);
  }
  return queueOn(session, action);
}

/** The installed app's offline session, when changes made now can be kept to send later; else null. */
export function offlineSession(): ReturnType<typeof currentOfflineSession> {
  return offlineMode() === 'installed' ? currentOfflineSession() : null;
}

/** True when a change made now can't go (installed app, browser offline) and would be kept instead. */
export function wouldQueue(): boolean {
  return !!offlineSession() && browserOffline();
}

/** Keep the change to send later without trying it online (a page that already knows there is no connection). */
export async function queueChange<T>(action: OfflineAction<T>): Promise<'queued'> {
  const session = offlineSession();
  if (!session) throw new Error(OFFLINE_SAVE_FAILED);
  return queueOn(session, action);
}

async function queueOn<T>(session: NonNullable<ReturnType<typeof currentOfflineSession>>, action: OfflineAction<T>, triedOnline = false): Promise<'queued'> {
  try {
    // Folded into the same thing's change still waiting, else a change of its own.
    const folded = action.fold ? await session.outbox.amend(action.fold.match, action.fold.merge) : null;
    if (!folded) {
      await session.outbox.add({
        kind: action.kind,
        target: action.target,
        payload: action.payload,
        label: action.label,
        ...(action.base !== undefined ? { base: action.base } : {}),
        ...(action.clientId ? { clientId: action.clientId } : {}),
        ...(action.idempotencyKey ? { idempotencyKey: action.idempotencyKey } : {}),
        ...(triedOnline ? { triedOnline: true } : {}),
      });
    }
  } catch {
    // Kept nowhere: nothing is shown as saved.
    throw new Error(OFFLINE_SAVE_FAILED);
  }
  action.apply(session.qc);
  return 'queued';
}

// ---- the task changes the pages make (each with its base from the cache, at the moment of the change) ----

/** The change applied with the signed-in person as its maker. */
const applying = (change: QueuedChange) => (qc: QueryClient) =>
  applyChange(qc, { ...change, madeAt: new Date().toISOString() }, { meId: currentOfflineSession()?.userId ?? null });

/** The cache the change is judged against: the session's (the one the pages read). */
const cache = (): QueryClient | null => currentOfflineSession()?.qc ?? null;

function taskOf(taskId: string): ApiTask | undefined {
  return cache()?.getQueryData<ApiTask>(['task', taskId]);
}
const keyOf = (taskId: string, seen?: Bag) => taskOf(taskId)?.key ?? (typeof seen?.key === 'string' ? seen.key : 'a task');

type Bag = Record<string, unknown>;

/** Each field as it is on screen now (null when the copy doesn't have it). */
function baseOf(row: Bag | undefined, fields: string[]): Bag {
  const base: Bag = {};
  for (const f of fields) base[f] = row && row[f] !== undefined ? row[f] : null;
  return base;
}

const FIELD_WORDS: Record<string, string> = { title: 'title', description: 'description', priority: 'priority', dueDate: 'due date', startDate: 'start date', weight: 'weight', isMilestone: 'milestone' };

/** `seen`: the task as the page showed it (a table row, a calendar chip), when it isn't in the cache under its own key. */
export function taskUpdateAction<T>(taskId: string, patch: Bag, online: () => Promise<T>, seen?: Bag): OfflineAction<T> {
  const fields = Object.keys(patch);
  const what = fields.map((f) => FIELD_WORDS[f] ?? f).join(', ');
  const change: QueuedChange = { kind: 'task.update', target: { type: 'task', id: taskId }, payload: { ...patch } };
  return { ...change, base: baseOf((seen ?? taskOf(taskId)) as Bag | undefined, fields), online, apply: applying(change), label: `${keyOf(taskId, seen)}: changed ${what}` };
}

export function taskMoveAction<T>(taskId: string, columnId: string, online: () => Promise<T>): OfflineAction<T> {
  const change: QueuedChange = { kind: 'task.move', target: { type: 'task', id: taskId }, payload: { columnId } };
  return { ...change, online, apply: applying(change), label: `${keyOf(taskId)}: changed status` };
}

export function taskCreateAction<T>(input: NewTaskInput | Bag, ids: { clientId: string; idempotencyKey?: string }, online: () => Promise<T>): OfflineAction<T> {
  const change: QueuedChange = { kind: 'task.create', target: { type: 'task', id: ids.clientId }, payload: { ...input }, clientId: ids.clientId };
  const title = typeof (input as Bag).title === 'string' ? ((input as Bag).title as string) : 'Untitled';
  return { ...change, ...(ids.idempotencyKey ? { idempotencyKey: ids.idempotencyKey } : {}), online, apply: applying(change), label: `New task “${title}”` };
}

function checklistItemOf(taskId: string, itemId: string): Bag | undefined {
  const list = cache()?.getQueryData<ApiChecklist>(['checklist', taskId]);
  return (Array.isArray(list?.items) ? list.items : []).find((i) => i.id === itemId) as Bag | undefined;
}

export function checklistAddAction<T>(taskId: string, text: string, at: ChecklistPlace, clientId: string, online: () => Promise<T>): OfflineAction<T> {
  const place: Bag = {};
  if (at.listId) place.listId = at.listId;
  if (at.parentId) place.parentId = at.parentId;
  if (at.afterId) place.afterId = at.afterId;
  const change: QueuedChange = { kind: 'checklist.add', target: { type: 'task', id: taskId }, payload: { text, ...place }, clientId };
  return { ...change, online, apply: applying(change), label: `${keyOf(taskId)}: checklist item “${text}”` };
}

/** `seen`: the item as the page showed it, when its task's checklist isn't in the cache (My Tasks' items for me). */
export function checklistUpdateAction<T>(taskId: string, itemId: string, patch: { done?: boolean; text?: string }, online: () => Promise<T>, seen?: { done?: boolean; text?: string }): OfflineAction<T> {
  const change: QueuedChange = { kind: 'checklist.update', target: { type: 'checklistItem', id: itemId }, payload: { taskId, ...patch } };
  const item = checklistItemOf(taskId, itemId) ?? (seen as Bag | undefined);
  const what = patch.text !== undefined ? 'renamed a checklist item' : patch.done ? 'ticked a checklist item' : 'unticked a checklist item';
  return { ...change, base: baseOf(item, Object.keys(patch)), online, apply: applying(change), label: `${keyOf(taskId)}: ${what}` };
}

export function checklistRemoveAction<T>(taskId: string, itemId: string, online: () => Promise<T>): OfflineAction<T> {
  const change: QueuedChange = { kind: 'checklist.remove', target: { type: 'checklistItem', id: itemId }, payload: { taskId } };
  const text = checklistItemOf(taskId, itemId)?.text;
  return { ...change, online, apply: applying(change), label: `${keyOf(taskId)}: deleted checklist item${typeof text === 'string' ? ` “${text}”` : ''}` };
}

export function commentAddAction<T>(taskId: string, body: string, reply: CommentReply | undefined, clientId: string, online: () => Promise<T>): OfflineAction<T> {
  const payload: Bag = { body, ...(reply ? { parentId: reply.parentId, ...(reply.clientVisible ? { clientVisible: true } : {}) } : {}) };
  const change: QueuedChange = { kind: 'comment.add', target: { type: 'task', id: taskId }, payload, clientId };
  return { ...change, online, apply: applying(change), label: `${keyOf(taskId)}: ${reply ? 'reply' : 'comment'}` };
}

export function commentEditAction<T>(taskId: string, commentId: string, body: string, online: () => Promise<T>): OfflineAction<T> {
  const comments = cache()?.getQueryData<ApiComment[]>(['comments', taskId]);
  const seen = (Array.isArray(comments) ? comments : []).find((c) => c.id === commentId);
  const change: QueuedChange = { kind: 'comment.edit', target: { type: 'comment', id: commentId }, payload: { taskId, body } };
  return { ...change, base: { body: seen?.body ?? null }, online, apply: applying(change), label: `${keyOf(taskId)}: edited a comment` };
}

/** Who is on the task as the person sees it: the assignee list, else the task's own. */
function assigneeIdsOf(taskId: string): string[] {
  const list = cache()?.getQueryData<ApiAssignee[]>(['assignees', taskId]);
  if (Array.isArray(list)) return list.map((a) => a.id);
  return (taskOf(taskId)?.assignees ?? []).map((a) => a.id);
}

/** `seenIds`: who the page showed on it, when the task's assignee list isn't cached. */
export function assigneesAction<T>(taskId: string, diff: { add: string[]; remove: string[] }, online: () => Promise<T>, seenIds?: string[]): OfflineAction<T> {
  const change: QueuedChange = { kind: 'assignees.merge', target: { type: 'task', id: taskId }, payload: { add: [...diff.add], remove: [...diff.remove] } };
  const what = diff.add.length && diff.remove.length ? 'changed who it’s assigned to' : diff.add.length ? 'assigned someone' : 'removed an assignee';
  return { ...change, base: seenIds ? [...seenIds] : assigneeIdsOf(taskId), online, apply: applying(change), label: `${keyOf(taskId)}: ${what}` };
}

/**
 * A task's categories added and removed (POST /tasks/:id/categories/merge), as assignees: base = the categories
 * the person saw (`seenIds` when the page knows them, else the cached task's), so a colleague's change isn't undone.
 */
/** Custom task fields (15 Dec 2026): some of a task's field values (null clears); base = all its values as seen. */
export function fieldsAction<T>(taskId: string, values: Record<string, string | null>, online: () => Promise<T>, seen?: Record<string, string>): OfflineAction<T> {
  const change: QueuedChange = { kind: 'fields.set', target: { type: 'task', id: taskId }, payload: { values: { ...values } } };
  const base = { ...(seen ?? taskOf(taskId)?.fields ?? {}) };
  return {
    ...change,
    base,
    online,
    apply: applying(change),
    label: `${keyOf(taskId)}: changed task fields`,
    // Saved again while still waiting: one change, the later values over the earlier ones.
    fold: {
      match: (item) => item.kind === 'fields.set' && item.target.id === taskId,
      merge: (item) => ({ payload: { values: { ...(((item.payload as { values?: Record<string, unknown> } | null)?.values) ?? {}), ...values } }, base: item.base }),
    },
  };
}

export function categoriesAction<T>(taskId: string, diff: { add: string[]; remove: string[] }, online: () => Promise<T>, seenIds?: string[]): OfflineAction<T> {
  const change: QueuedChange = { kind: 'categories.merge', target: { type: 'task', id: taskId }, payload: { add: [...diff.add], remove: [...diff.remove] } };
  const base = seenIds ? [...seenIds] : (taskOf(taskId)?.categories ?? []).map((c) => c.id);
  return { ...change, base, online, apply: applying(change), label: `${keyOf(taskId)}: changed categories` };
}
