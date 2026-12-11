import { dehydrate, hydrate, type DehydratedState, type Query, type QueryClient } from '@tanstack/react-query';
import { reportPageError } from '../error-reporting';
import { ApiError } from '../api-client';
import { noConnection } from './task-actions';
import type { OfflineStore } from './db';

/**
 * What the installed app keeps on the device so the last-seen pages reopen without internet.
 * These are the real first segments of the query keys used by the pages (api/*.ts and the hooks).
 * Admin-only data (error log, audit, AI management, backups, user admin, settings, SMS, company admin)
 * must NEVER be listed here — persist.test.ts fails if a root from ADMIN_ONLY_ROOTS is added.
 */
export const PERSISTED_KEY_ROOTS: readonly string[] = [
  'tasks',
  'my-tasks',
  'board',
  'task',
  'comments',
  'checklist',
  'attachments',
  'meetings',
  'meeting',
  'projects',
  'project',
  'columns',
  'members',
  'calendar',
  'notifications',
  'notif-unread',
  'dashboard-priorities',
  'dashboard-layout',
  'activity',
  'directory',
  'chat',
  'my-action-items',
  'assignees',
  'task-activity',
  'bookmarks',
];

/** Never saved on a device: only here so a test can stop anyone adding them to the list above. */
export const ADMIN_ONLY_ROOTS: readonly string[] = [
  'error-log',
  'audit',
  'ai-config',
  'backups',
  'users',
  'system-settings',
  'app-config',
  'sms',
  'companies',
  'daily-email-preview',
  'app-releases',
  'dashboard-layout-defaults',
  'recycle-bin',
  'imports',
  'notification-settings',
  'notification-policy',
];

const CACHE_KEY = 'cache';
const THROTTLE_MS = 2000;
export const RESTORE_WAIT_MS = 1500;

interface SavedCache {
  buster: string;
  /** The company picked in the top bar when saved (it travels as a header, not in the query keys). */
  company?: string | null;
  savedAt: number;
  state: DehydratedState;
}

/** One-off previews that are never worth keeping. */
const ONE_OFF_PARTS = ['minutes-preview', 'client-preview', 'minutes-suggestions'];

/** The person's own company list (the picker) is kept too: ['me','companies'] is per-person data. */
function isPersistedKey(key: readonly unknown[]): boolean {
  if (key[0] === 'me') return key[1] === 'companies';
  if (typeof key[0] !== 'string' || !PERSISTED_KEY_ROOTS.includes(key[0])) return false;
  return !key.some((p) => typeof p === 'string' && ONE_OFF_PARTS.includes(p));
}

/**
 * Task 18: what a query holds is saved, whatever its last fetch did — a failed refetch never takes kept data out
 * of the copy (it is saved as the data it still has).
 */
const shouldSave = (q: Query) => q.state.data !== undefined && isPersistedKey(q.queryKey) && !(q.state.status === 'error' && refusedByServer(q.state.error));

/**
 * Task 18 review: the server's own refusal (any 4xx — no access any more, gone) is never kept as if it were fine. A
 * 5xx or no connection keeps what was there.
 */
function refusedByServer(error: unknown): boolean {
  // 408 (timed out) and 429 (too many requests) are a passing state, as a 5xx: what was there is kept.
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}
/** These answers also take the data out of memory: it may no longer be shown at all. */
const DROP_STATUSES = new Set([401, 403, 404, 410]);

/** A query saved after a failed refetch goes in as the data it kept (no error is restored on the next open). */
function asKept(state: DehydratedState): DehydratedState {
  return {
    ...state,
    queries: state.queries.map((q) => (q.state.status === 'error' ? { ...q, state: { ...q.state, status: 'success' as const, error: null, fetchFailureCount: 0, fetchFailureReason: null } } : q)),
  };
}


const DAY_MS = 24 * 3600_000;

/** Persisted roots keep showing their last data (and retry later) when the network is down. */
export function applyOfflineDefaults(qc: QueryClient): void {
  // gcTime 24 h: pages left behind are not dropped after 5 minutes, so the saved copy keeps what was visited.
  for (const root of PERSISTED_KEY_ROOTS) qc.setQueryDefaults([root], { networkMode: 'offlineFirst', gcTime: DAY_MS });
  qc.setQueryDefaults(['me', 'companies'], { networkMode: 'offlineFirst', gcTime: DAY_MS });
}

/** Save allow-listed, successful queries to the store, at most once every 2 s. Returns a teardown. */
export function startPersisting(
  qc: QueryClient,
  store: OfflineStore,
  buster: string,
  companyPick: () => string | null = () => null,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let lastSig = '';
  let reported = false;
  const save = () => {
    timer = null;
    if (stopped) return;
    const state = asKept(
      dehydrate(qc, {
        shouldDehydrateQuery: shouldSave,
        shouldDehydrateMutation: () => false,
      }),
    );
    const company = companyPick();
    const sig = `${company ?? ''}|${state.queries.map((q) => `${q.queryHash}@${q.state.dataUpdatedAt}`).join(',')}`;
    if (sig === lastSig) return;
    const record: SavedCache = { buster, company, savedAt: Date.now(), state };
    void store.put('queries', CACHE_KEY, record).then(
      () => {
        lastSig = sig;
      },
      (e) => {
        // a full or unavailable disk must never break the page; say so once, not every 2 s
        if (reported) return;
        reported = true;
        reportPageError(e);
      },
    );
  };
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    if (stopped || timer) return;
    if (event.type === 'updated' || event.type === 'removed' || event.type === 'added') {
      if (event.query && event.type !== 'removed' && !isPersistedKey(event.query.queryKey)) return;
      timer = setTimeout(save, THROTTLE_MS);
    }
  });
  return () => {
    stopped = true;
    unsubscribe();
    if (timer) clearTimeout(timer);
    timer = null;
  };
}

/** Put the saved copy back into the cache. A copy from another release is deleted instead. */
export async function restorePersisted(
  qc: QueryClient,
  store: OfflineStore,
  buster: string,
  companyPick: string | null = null,
  stillValid: () => boolean = () => true,
): Promise<boolean> {
  try {
    const saved = await store.get<SavedCache>('queries', CACHE_KEY);
    if (!saved) return false;
    if (saved.buster !== buster || !saved.state || (saved.company ?? null) !== companyPick) {
      await store.clear('queries');
      return false;
    }
    // the person may have changed while the disk was read: never fill someone else's cache
    if (!stillValid()) return false;
    hydrate(qc, saved.state);
    return true;
  } catch {
    return false;
  }
}

export interface OfflineCacheDeps {
  mode(): 'installed' | 'tab';
  /** The signed-in person known at start (from the stored session), or null. */
  readUserId(): string | null;
  /** Called whenever the signed-in person changes (null = signed out). Returns an unsubscribe. */
  subscribeUser(cb: (userId: string | null) => void): () => void;
  openStore(userId: string): Promise<OfflineStore | null>;
  buster: string;
  /**
   * The company picked in the top bar (null = all my companies), for the person being restored: read as theirs
   * (their saved pick), not whoever the picker last loaded — a copy is never wiped for a pick not yet loaded.
   */
  companyPick?: (userId?: string) => string | null;
  /** Task 14: may this person's copy be shown (false = locked: nothing restored, nothing saved over it). */
  mayRestore?: (userId: string, store: OfflineStore) => Promise<boolean>;
  restoreWaitMs?: number;
}

/**
 * Installed app only: restore the saved copy for the signed-in person, then keep saving. Waits at most
 * restoreWaitMs for the restore so a slow disk never holds the first page; if the person is not known
 * yet, restores after they sign in. A normal tab: does nothing. Returns a teardown (stop saving).
 */
/**
 * Task 18 (Android): the query library starts out "online" and only learns otherwise from an offline event, which
 * never comes when the app is opened with no connection. Its pages' refetches then fail through their retries (about
 * 7 s) into an error. Two consequences are handled here, for the installed app:
 * - a refetch that failed for want of a connection (no answer from the server) on a query that still has its data
 *   goes back to that data: the page shows it, not "Couldn't load";
 * - when the connection comes back (the browser's online event), what failed and what was kept that way are asked
 *   again, as a reconnect does when the library did see the connection go;
 * - a refusal by the server (401/403/404/410) takes the data out of memory, and no 4xx is saved in the copy.
 */
export function keepDataWithoutConnection(qc: QueryClient, win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined = typeof window !== 'undefined' ? window : undefined): () => void {
  /** Queries showing what they kept after a refetch failed for want of a connection: asked again once back online. */
  const kept = new WeakSet<Query>();
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'error') return;
    const q = event.query;
    const error = event.action.error;
    if (error instanceof ApiError && DROP_STATUSES.has(error.status)) {
      // The server refused it now (no access, gone): never shown again from memory, never saved. Only for what the
      // copy keeps; other queries keep their old data next to the error, as before.
      if (q.state.data === undefined || !isPersistedKey(q.queryKey)) return;
      if (q.getObserversCount() > 0) q.setState({ data: undefined, dataUpdatedAt: 0 });
      else qc.removeQueries({ queryKey: q.queryKey, exact: true });
      return;
    }
    if (q.state.data === undefined || !noConnection(error)) return;
    kept.add(q);
    q.setState({ status: 'success', error: null, fetchFailureCount: 0, fetchFailureReason: null });
  });
  const onOnline = () => {
    void qc
      .refetchQueries(
        {
          type: 'active',
          predicate: (q) => {
            if (!kept.has(q) && q.state.status !== 'error') return false;
            kept.delete(q);
            return true;
          },
        },
        { cancelRefetch: false },
      )
      .catch(() => undefined);
  };
  win?.addEventListener('online', onOnline);
  return () => {
    unsubscribe();
    win?.removeEventListener('online', onOnline);
  };
}

export async function startOfflineCache(qc: QueryClient, deps: OfflineCacheDeps): Promise<() => void> {
  if (deps.mode() !== 'installed') return () => {};
  applyOfflineDefaults(qc);
  const stopKeeping = keepDataWithoutConnection(qc);
  let stopSaving: (() => void) | null = null;
  let generation = 0;
  let current: string | null = null;

  const detach = () => {
    generation++;
    stopSaving?.();
    stopSaving = null;
    current = null;
  };
  const attach = async (userId: string) => {
    const mine = ++generation;
    current = userId;
    const store = await deps.openStore(userId);
    if (!store || mine !== generation) return;
    const pick = () => (deps.companyPick ? deps.companyPick(userId) : null);
    if (deps.mayRestore && !(await deps.mayRestore(userId, store).catch(() => false))) return;
    if (mine !== generation) return;
    // The pick as it was before the read: a change while the disk was read must not hydrate the old company.
    const picked = pick();
    await restorePersisted(qc, store, deps.buster, picked, () => mine === generation && deps.readUserId() === userId && pick() === picked);
    if (mine !== generation) return;
    stopSaving = startPersisting(qc, store, deps.buster, pick);
  };

  const unsubscribe = deps.subscribeUser((id) => {
    if (id === current) return;
    detach();
    if (id) void attach(id).catch(() => {});
  });

  const first = deps.readUserId();
  if (first) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      attach(first).catch(() => {}),
      new Promise<void>((r) => {
        timeout = setTimeout(r, deps.restoreWaitMs ?? RESTORE_WAIT_MS);
      }),
    ]);
    clearTimeout(timeout);
  }
  const teardown = () => {
    unsubscribe();
    stopKeeping();
    detach();
    if (activeTeardown === teardown) activeTeardown = null;
  };
  activeTeardown = teardown;
  return teardown;
}

let activeTeardown: (() => void) | null = null;

/** Stop saving and stop following sign-ins (for sign-out / person switch). Does not delete the stored copy. */
export function stopPersisting(): void {
  activeTeardown?.();
}
