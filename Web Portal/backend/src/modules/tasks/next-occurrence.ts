import { AsyncLocalStorage } from 'node:async_hooks';
import { taskNoticeBody } from '../notifications/task-notice';
import { dueDayKey } from '../../lib/due-date';
import type { TaskRecord } from './task-repository';

/**
 * 16 Dec 2026 (owner: "when a recurring task is moved to Done, create the next occurrence … clearly notify the
 * user that a new task has been generated"). The next copy of a repeating task is made deep inside a status
 * change (task-status-effects), whichever way the task reached Done — a board drag, an edit, an approval, a
 * bulk change, MICO AI. The request that did it answers with the copy (`nextOccurrence`, new field only), so the
 * website can say so at once: each request collects the copies its change made here, without every service in
 * between passing them back.
 */

/** The new task, as the API answers it. */
export interface NextOccurrence {
  id: string;
  key: string;
  title: string;
  dueDate: string | null;
  startDate: string | null;
  projectId: string;
}

const scope = new AsyncLocalStorage<string[]>();

/** Run a request's change, collecting the next copies it made (in order). A failure throws as before. */
export async function collectNextOccurrences<T>(work: () => Promise<T>): Promise<{ result: T; copyIds: string[] }> {
  const copyIds: string[] = [];
  const result = await scope.run(copyIds, work);
  return { result, copyIds };
}

/** The new tasks of these ids, as answers carry them (those gone meanwhile are left out). */
export type NextOccurrenceLoader = (copyIds: string[]) => Promise<NextOccurrence[]>;

/**
 * A route's change with the copies it made, read for the answer: `nextOccurrence` (the first; null when none, or
 * when the routes aren't given a loader) and every one (bulk). Reading them is best effort — the change is saved,
 * so a failure there answers null rather than an error.
 */
export async function withNextOccurrences<T>(
  load: NextOccurrenceLoader | undefined,
  work: () => Promise<T>,
): Promise<{ result: T; nextOccurrence: NextOccurrence | null; nextOccurrences: NextOccurrence[] }> {
  const { result, copyIds } = await collectNextOccurrences(work);
  const found = load && copyIds.length ? await load(copyIds).catch(() => []) : [];
  const byId = new Map(found.map((c) => [c.id, c]));
  const nextOccurrences = copyIds.map((id) => byId.get(id)).filter((c): c is NextOccurrence => !!c);
  return { result, nextOccurrence: nextOccurrences[0] ?? null, nextOccurrences };
}

/** A next copy was made: the request doing it answers with it (outside a request — a sweep — nothing). */
export function noteNextOccurrence(copyId: string): void {
  const ids = scope.getStore();
  if (ids && !ids.includes(copyId)) ids.push(copyId);
}

/**
 * Work started by a request but not part of its answer (automatic rules run after the change): copies it makes are
 * not the person's own, so they are not handed to the request.
 */
export function outsideNextOccurrences<T>(work: () => T): T {
  return scope.exit(work);
}

const TITLE_MAX = 140;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const dayText = (key: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}T00:00:00Z`));

/** The finisher's notice: "Next repeat created: OPS-18 · Inspect the rig (due 23 Dec 2026)". English (server words). */
export function nextRepeatTitle(copy: Pick<NextOccurrence, 'key' | 'title' | 'dueDate'>, timeZone: string): string {
  const due = copy.dueDate ? dueDayKey(copy.dueDate, timeZone) : null;
  const tail = due ? ` (due ${dayText(due)})` : '';
  // A long title is cut, never the due day.
  return cut(`Next repeat created: ${copy.key} · ${copy.title.trim()}`, TITLE_MAX - tail.length) + tail;
}

export interface NextRepeatNoticeDeps {
  /** The new task (null: gone meanwhile). */
  copyOf: (copyId: string) => Promise<NextOccurrence | null>;
  /** Who hears about the new task: its people who can open it (assignees and watchers). */
  recipients: (copyId: string) => Promise<string[]>;
  /** Of these users, those who can open the new task. */
  canOpen: (copyId: string, userIds: string[]) => Promise<string[]>;
  notify: (n: { userId: string; type: string; title: string; body: string | null; entityType: string; entityId: string }) => Promise<unknown>;
  record: (entry: { taskId: string; projectId: string; userId: string; action: string; meta: Record<string, unknown> }) => Promise<unknown>;
  /** Company time zone: the due day in the notice. */
  timeZone: string;
  /** An automatic rule finished it (it acts as an administrator): no finisher to tell — only the new task's people. */
  byRule?: () => boolean;
}

/** The timeline line on the finished task (the new task's own CREATED line names where it came from: sourceKey). */
export const NEXT_REPEAT_LINE = 'NEXT_REPEAT_CREATED';

/**
 * task-status-effects `copyMade`: the copy goes into the request's answer; the finished task's timeline says
 * "created the next repeat OPS-18"; the new task's people hear "A recurring task is ready" (as from the schedule
 * sweep) and whoever finished it — unless they are one of them (one notice each) — "Next repeat created: …".
 */
export function createNextRepeatNotices(deps: NextRepeatNoticeDeps) {
  return async function copyMade(copyId: string, task: TaskRecord, actorId?: string): Promise<void> {
    const copy = await deps.copyOf(copyId);
    if (!copy) return;
    noteNextOccurrence(copy.id);
    await deps.record({ taskId: task.id, projectId: task.projectId, userId: actorId ?? task.createdById, action: NEXT_REPEAT_LINE, meta: { key: copy.key, copyId: copy.id, title: copy.title } });
    const body = taskNoticeBody(copy);
    const people = await deps.recipients(copy.id);
    for (const userId of people) await deps.notify({ userId, type: 'TASK_ASSIGNED', title: 'A recurring task is ready', body, entityType: 'task', entityId: copy.id });
    if (actorId && !deps.byRule?.() && !people.includes(actorId) && (await deps.canOpen(copy.id, [actorId])).includes(actorId)) {
      await deps.notify({ userId: actorId, type: 'TASK_STATUS', title: nextRepeatTitle(copy, deps.timeZone), body, entityType: 'task', entityId: copy.id });
    }
  };
}

/** A task row as the answer's `nextOccurrence`. */
export function toNextOccurrence(t: { id: string; key: string; title: string; dueDate: Date | string | null; startDate: Date | string | null; projectId: string }): NextOccurrence {
  const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
  return { id: t.id, key: t.key, title: t.title, dueDate: iso(t.dueDate), startDate: iso(t.startDate), projectId: t.projectId };
}
