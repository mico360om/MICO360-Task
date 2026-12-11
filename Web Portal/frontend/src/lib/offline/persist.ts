import {
  dehydrate,
  hydrate,
  type DehydratedState,
  type Query,
  type QueryClient,
} from "@tanstack/react-query";
import type { OfflineStore } from "./db";

/**
 * What the installed app keeps on the device so the last-seen pages reopen without internet.
 * These are the real first segments of the query keys used by the pages (api/*.ts and the hooks).
 * Admin-only data (error log, audit, AI management, backups, user admin, settings, SMS, company admin)
 * must NEVER be listed here — persist.test.ts fails if a root from ADMIN_ONLY_ROOTS is added.
 */
export const PERSISTED_KEY_ROOTS: readonly string[] = [
  "tasks",
  "my-tasks",
  "board",
  "task",
  "comments",
  "checklist",
  "attachments",
  "meetings",
  "meeting",
  "projects",
  "project",
  "columns",
  "members",
  "calendar",
  "notifications",
  "notif-unread",
  "dashboard-priorities",
  "dashboard-layout",
  "activity",
  "directory",
  "chat",
  "my-action-items",
  "assignees",
  "task-activity",
  "bookmarks",
];

/** Never saved on a device: only here so a test can stop anyone adding them to the list above. */
export const ADMIN_ONLY_ROOTS: readonly string[] = [
  "error-log",
  "audit",
  "ai-config",
  "backups",
  "users",
  "system-settings",
  "app-config",
  "sms",
  "companies",
  "daily-email-preview",
  "app-releases",
  "dashboard-layout-defaults",
  "recycle-bin",
  "imports",
  "notification-settings",
  "notification-policy",
];

const CACHE_KEY = "cache";
const THROTTLE_MS = 2000;
export const RESTORE_WAIT_MS = 1500;

interface SavedCache {
  buster: string;
  savedAt: number;
  state: DehydratedState;
}

const isPersistedRoot = (key: readonly unknown[]) =>
  typeof key[0] === "string" && PERSISTED_KEY_ROOTS.includes(key[0]);

const shouldSave = (q: Query) =>
  q.state.status === "success" && isPersistedRoot(q.queryKey);

/** Persisted roots keep showing their last data (and retry later) when the network is down. */
export function applyOfflineDefaults(qc: QueryClient): void {
  for (const root of PERSISTED_KEY_ROOTS)
    qc.setQueryDefaults([root], { networkMode: "offlineFirst" });
}

/** Save allow-listed, successful queries to the store, at most once every 2 s. Returns a teardown. */
export function startPersisting(
  qc: QueryClient,
  store: OfflineStore,
  buster: string,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const save = () => {
    timer = null;
    if (stopped) return;
    const state = dehydrate(qc, {
      shouldDehydrateQuery: shouldSave,
      shouldDehydrateMutation: () => false,
    });
    const record: SavedCache = { buster, savedAt: Date.now(), state };
    void store.put("queries", CACHE_KEY, record).catch(() => {
      /* a full or unavailable disk must never break the page */
    });
  };
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    if (stopped || timer) return;
    if (
      event.type === "updated" ||
      event.type === "removed" ||
      event.type === "added"
    ) {
      if (event.query && !isPersistedRoot(event.query.queryKey)) return;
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
): Promise<boolean> {
  try {
    const saved = await store.get<SavedCache>("queries", CACHE_KEY);
    if (!saved) return false;
    if (saved.buster !== buster || !saved.state) {
      await store.clear("queries");
      return false;
    }
    hydrate(qc, saved.state);
    return true;
  } catch {
    return false;
  }
}

export interface OfflineCacheDeps {
  mode(): "installed" | "tab";
  /** The signed-in person known at start (from the stored session), or null. */
  readUserId(): string | null;
  /** Called whenever the signed-in person changes (null = signed out). Returns an unsubscribe. */
  subscribeUser(cb: (userId: string | null) => void): () => void;
  openStore(userId: string): Promise<OfflineStore | null>;
  buster: string;
  restoreWaitMs?: number;
}

/**
 * Installed app only: restore the saved copy for the signed-in person, then keep saving. Waits at most
 * restoreWaitMs for the restore so a slow disk never holds the first page; if the person is not known
 * yet, restores after they sign in. A normal tab: does nothing. Returns a teardown (stop saving).
 */
export async function startOfflineCache(
  qc: QueryClient,
  deps: OfflineCacheDeps,
): Promise<() => void> {
  if (deps.mode() !== "installed") return () => {};
  applyOfflineDefaults(qc);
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
    await restorePersisted(qc, store, deps.buster);
    if (mine !== generation) return;
    stopSaving = startPersisting(qc, store, deps.buster);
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
