import { apiClient } from '../api/client';
import { tasksApi, type NewTaskInput } from '../api/tasks';
import { appreciationsApi } from '../api/appreciations';
import { showNoteNotAdded } from './appreciation-note-notice';
import { useAuthStore } from '../stores/auth-store';
import { ApiError, SessionChangedError } from './api-client';
import {
  enqueue,
  failedItems,
  pendingItems,
  flushQueue,
  localStorageQueueStore,
  queueSize,
  removeItem,
  removeOrphans,
  retryItem,
  type FlushResult,
  type QueuedMutation,
  dropQueuedMoves,
} from './offline-queue';
import { showTaskNotice, taskSavedNotice } from './task-notice';

// 1.24.0 Employee Appreciation: Accept pressed without a connection (sent when back online; the page shows it accepted at once).
export type OfflineKind = 'task.create' | 'task.move' | 'appreciation.accept';

const fail = (message: string) => Object.assign(new Error(message), { permanent: true });
const pause = (message: string) => Object.assign(new Error(message), { pause: true });

/**
 * Sort a replay error into: pause (still offline, signed out, rate limited, the original request is
 * still running — stop and keep everything), permanent (the server rejected it — mark failed), or a
 * plain error (server trouble — count an attempt and try again later).
 */
function classify(e: unknown): Error {
  if (e && typeof e === 'object' && ((e as { permanent?: boolean }).permanent || (e as { pause?: boolean }).pause)) return e as Error;
  // Batch 2 (review #7): someone else is signed in now — the change waits for the person who made it.
  if (e instanceof SessionChangedError) return pause('Signed in as someone else');
  if (!(e instanceof ApiError)) return pause('Offline');
  if (e.status === 401) return pause('Signed out');
  if (e.status === 429) return pause('Rate limited');
  if (e.status === 409 && e.code === 'IDEMPOTENCY_IN_PROGRESS') return pause('Still processing');
  if (e.status === 408 || e.status >= 500) return e;
  return fail(e.message || `Rejected (${e.status})`);
}

/** 1.22.3: the tasks made offline that this flush saved, for the "Task MICO-143 saved" notice. */
let savedThisFlush: Array<{ id: string; key: string }> = [];

/**
 * Replay one queued task mutation through the API — only as the person who made it (batch 2, review #7):
 * the client bound to its owner checks, right as each request goes (nothing awaited in between), that the
 * session held — and the token sent — is theirs; otherwise nothing is sent and the flush pauses.
 */
async function replayMutation(m: QueuedMutation): Promise<void> {
  try {
    // A change with no owner is never sent (flushes only ever take the signed-in person's own).
    if (!m.ownerId) throw pause('No owner');
    const api = tasksApi(apiClient.forUser(m.ownerId));
    if (m.kind === 'task.create') {
      const task = await api.create(m.payload as NewTaskInput, { idempotencyKey: m.idempotencyKey });
      if (task?.id && task.key) savedThisFlush.push({ id: task.id, key: task.key });
      return;
    }
    if (m.kind === 'task.move') {
      // A move is idempotent by nature (PATCH to a target column); the API takes no expectedVersion for it.
      const p = m.payload as { id: string; toColumnId: string };
      // Task dependencies: replayed later, with nobody to ask — it goes through (the server records an early start).
      await api.move(p.id, p.toColumnId, undefined, { ask: false });
      return;
    }
    if (m.kind === 'appreciation.accept') {
      // Accepting twice is harmless (the server answers the first time), so a replay needs no key of its own.
      // 1.24.1: the optional note for the manager goes with it (refused with the accept after the day ends).
      const p = m.payload as { id: string; note?: string | null };
      const r = await appreciationsApi(apiClient.forUser(m.ownerId)).accept(p.id, p.note ?? null);
      // Accepted meanwhile on another device: the note was not added — the Dashboard banner says so.
      if (p.note && r.already && !r.noteSaved) showNoteNotAdded();
      return;
    }
    throw fail(`Unknown change type ${m.kind}`);
  } catch (e) {
    throw classify(e);
  }
}

const currentUserId = () => useAuthStore.getState().user?.id ?? null;

/**
 * Queue a task mutation to replay when the connection returns. Pass the Idempotency-Key the failed
 * online attempt used, so if that attempt actually reached the server the replay is de-duplicated.
 * Returns false when nobody is signed in (nothing is queued).
 */
export function enqueueOffline(kind: OfflineKind, payload: unknown, opts: { idempotencyKey?: string } = {}): boolean {
  const ownerId = currentUserId();
  if (!ownerId) return false;
  enqueue(localStorageQueueStore, { kind, payload, ownerId, idempotencyKey: opts.idempotencyKey });
  return true;
}

// ── One flusher at a time: in this tab (single-flight) and across tabs (Web Locks, else a lease) ──
const QUEUE_LOCK = 'mico360-sync-queue';
const LEASE_KEY = 'mico360.syncQueue.lease';
const LEASE_MS = 60_000;
const TAB_ID = Math.random().toString(36).slice(2);

type LockManagerLike = {
  request: <T>(name: string, options: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<T>) => Promise<T>;
};

function acquireLease(): boolean {
  try {
    const raw = localStorage.getItem(LEASE_KEY);
    const lease = raw ? (JSON.parse(raw) as { tab: string; until: number }) : null;
    if (lease && lease.tab !== TAB_ID && lease.until > Date.now()) return false;
    localStorage.setItem(LEASE_KEY, JSON.stringify({ tab: TAB_ID, until: Date.now() + LEASE_MS }));
    const check = JSON.parse(localStorage.getItem(LEASE_KEY) ?? 'null') as { tab: string } | null;
    return check?.tab === TAB_ID;
  } catch {
    return true; // no storage → no other tab can share a queue with us either
  }
}
function releaseLease(): void {
  try {
    const raw = localStorage.getItem(LEASE_KEY);
    if (raw && (JSON.parse(raw) as { tab: string }).tab === TAB_ID) localStorage.removeItem(LEASE_KEY);
  } catch {
    /* ignore */
  }
}

async function withQueueLock(fn: () => Promise<FlushResult>, busy: () => FlushResult): Promise<FlushResult> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManagerLike }).locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(QUEUE_LOCK, { ifAvailable: true }, async (lock) => (lock ? fn() : busy()));
  }
  if (!acquireLease()) return busy();
  try {
    return await fn();
  } finally {
    releaseLease();
  }
}

let flushing: Promise<FlushResult> | null = null;

/**
 * Replay the signed-in user's queued changes, in order. Another user's items are never sent, and
 * only one tab flushes at a time (a tab that finds another flushing just reports the current state).
 */
export function flushOfflineQueue(): Promise<FlushResult> {
  const ownerId = currentUserId();
  const idle = (): FlushResult => ({ synced: 0, failed: 0, remaining: ownerId ? queueSize(localStorageQueueStore, ownerId) : 0 });
  if (!ownerId) return Promise.resolve(idle());
  if (flushing) return flushing;
  flushing = withQueueLock(async () => {
    removeOrphans(localStorageQueueStore);
    savedThisFlush = [];
    const res = await flushQueue(localStorageQueueStore, replayMutation, { ownerId });
    // 1.22.3: "Task MICO-143 saved" (with Open) once a task made offline is on the server.
    showTaskNotice(taskSavedNotice(savedThisFlush));
    savedThisFlush = [];
    return res;
  }, idle).finally(() => {
    flushing = null;
  });
  return flushing;
}

/** 1.24.0: the appreciations the signed-in person accepted offline that are still waiting to be sent. */
export function queuedAppreciationAccepts(): Set<string> {
  const ownerId = currentUserId();
  if (!ownerId) return new Set();
  return new Set(pendingItems(localStorageQueueStore, ownerId).filter((m) => m.kind === 'appreciation.accept').map((m) => (m.payload as { id: string }).id));
}

/** How many of the signed-in user's changes are waiting to sync. */
export function pendingCount(): number {
  const ownerId = currentUserId();
  return ownerId ? queueSize(localStorageQueueStore, ownerId) : 0;
}

/** The signed-in user's changes that could not be synced (for review). */
export function failedChanges(): QueuedMutation[] {
  const ownerId = currentUserId();
  return ownerId ? failedItems(localStorageQueueStore, ownerId) : [];
}

/** Put a failed change back in the queue. */
export function retryChange(id: string): void {
  retryItem(localStorageQueueStore, id);
}

/** Throw a failed change away. */
export function discardChange(id: string): void {
  removeItem(localStorageQueueStore, id);
}

/** A short human description of a queued change, for the review list. */
export function describeChange(m: QueuedMutation): string {
  const p = (m.payload ?? {}) as { title?: string; id?: string };
  if (m.kind === 'task.create') return `New task “${p.title ?? 'Untitled'}”`;
  if (m.kind === 'task.move') return 'Task moved to another column';
  if (m.kind === 'appreciation.accept') return 'Appreciation accepted';
  return m.kind;
}

/**
 * Review fix #16: a move of this task, sent online at `sentAt`, was just saved — the signed-in person's moves
 * of it queued before then are dropped, so a stale one can't replay later and put the task back (one queued
 * while it was on its way is newer, and stays).
 * 1.23.27 integration (with batch 2): `ownerId` is the person who made that move — taken when it was sent — so
 * only their own queue is touched even if someone else signed in on this tab while it was on its way.
 * Left out: the person signed in now.
 */
export function forgetQueuedMoves(taskId: string, sentAt: number, ownerId: string | null = currentUserId()): void {
  if (ownerId) dropQueuedMoves(localStorageQueueStore, ownerId, taskId, sentAt);
}

/**
 * 1.24.0 (left over from review fix #16): move a task online from anywhere but the Board — the task panel's
 * Status, the Table, the edit form, the dashboard, search, the calendar, an inspection. Once it is saved, the
 * mover's moves of that task queued before it was sent are dropped (as the Board's own moves do), so an older
 * offline board move can't replay later and put the task back. The mover is taken as it is sent; a move
 * queued while it was on its way is newer and stays; a failed move drops nothing.
 */
export async function moveTaskOnline<T>(api: { move: (id: string, columnId: string) => Promise<T> }, taskId: string, columnId: string): Promise<T> {
  const sentAt = Date.now();
  const ownerId = currentUserId();
  const moved = await api.move(taskId, columnId);
  forgetQueuedMoves(taskId, sentAt, ownerId);
  return moved;
}
