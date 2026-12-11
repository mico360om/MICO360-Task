import type { OfflineStore } from './db';
import type { OfflineMode } from './mode';
import {
  activeGuard,
  DEFAULT_MAX_DAYS,
  dropAllUsers,
  dropOtherUsers,
  localStore,
  markLockedIn,
  OFFLINE_OFF_KEY,
  resolveWipe,
  retryPendingWipes,
  serial,
  setActiveGuard,
  setLocked,
  useOfflineLockStore,
  wipeOfflineUser,
  type Guard,
  type WipeDeps,
} from './lock';

/**
 * Offline app (Task 14): the installed app's guard — the lock and the administrator's switch (see lock.ts for the
 * whole design). First-load size: imported only by the installed app (main.tsx); the sign-out wipe and the lock
 * screen's state stay in lock.ts, which every window has.
 */

const DAY_MS = 24 * 3600_000;
const CHECK_EVERY_MS = 5 * 60_000;
const CONFIG_WAIT_MS = 15_000;
/** e2e fix 7: a locked copy online whose check couldn't reach the server tries again after this (doubling), a few times. */
const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 30_000;
const RETRY_TRIES = 6;
/** How far the clock may seem to go back (time zone changes, small corrections) before it counts as set back. */
const CLOCK_SLACK_MS = 10 * 60_000;

export interface LockMeta {
  /** When the app last reached the server (ms). */
  lastServerCheckAt?: number | null;
  /** The server ended the session (expired): locked until the same person signs in again. */
  locked?: boolean;
  /** The administrator's limit as last read from the server. */
  maxDays?: number;
  /** The latest device time the app has seen (a high-water mark: the clock set back can't undo the limit). */
  lastSeenAt?: number | null;
}

/** Locked: signed out by the server, or more than maxDays since the last server check (0 = no limit). */
export function isLocked(meta: LockMeta, maxDays: number, now: number): boolean {
  if (meta.locked === true) return true;
  if (!(maxDays > 0)) return false;
  const last = meta.lastServerCheckAt;
  // A copy the server never confirmed is not trusted.
  if (typeof last !== 'number' || !Number.isFinite(last)) return true;
  // The clock was set back: never trusted.
  if (now < last - CLOCK_SLACK_MS) return true;
  if (typeof meta.lastSeenAt === 'number' && now < meta.lastSeenAt - CLOCK_SLACK_MS) return true;
  return now - last > maxDays * DAY_MS;
}

/** Final review I5: never confirmed by the server here — there is no copy yet (rather than one locked). */
export function noCopyOf(meta: LockMeta): boolean {
  const last = meta.lastServerCheckAt;
  return meta.locked !== true && !(typeof last === 'number' && Number.isFinite(last));
}

export async function readLockMeta(store: OfflineStore): Promise<LockMeta> {
  const [lastServerCheckAt, locked, maxDays, lastSeenAt] = await Promise.all([
    store.get<number>('meta', 'lastServerCheckAt'),
    store.get<boolean>('meta', 'locked'),
    store.get<number>('meta', 'maxDays'),
    store.get<number>('meta', 'lastSeenAt'),
  ]);
  return { lastServerCheckAt, locked, maxDays, lastSeenAt };
}

/** Raise the high-water mark to now (never lower it). */
async function noteSeen(store: OfflineStore, meta: LockMeta, now: number): Promise<void> {
  if (typeof meta.lastSeenAt !== 'number' || now > meta.lastSeenAt) await store.put('meta', 'lastSeenAt', now);
}

const limitOf = (meta: LockMeta) => (typeof meta.maxDays === 'number' ? meta.maxDays : DEFAULT_MAX_DAYS);

async function noteServerReached(store: OfflineStore, maxDays: number, now: number): Promise<void> {
  await store.put('meta', 'lastServerCheckAt', now);
  await store.put('meta', 'locked', false);
  await store.put('meta', 'maxDays', maxDays);
  // The server took the session just now: this is the time to trust (a clock corrected backwards starts again).
  await store.put('meta', 'lastSeenAt', now);
}

// ---------------------------------------------------------------------------------------------------------------
// Wipes

interface Listenable {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

export interface OfflineGuardDeps extends WipeDeps {
  mode(): OfflineMode;
  readUserId(): string | null;
  /** Called whenever the signed-in person changes (null = signed out). Returns an unsubscribe. */
  subscribeUser(cb: (userId: string | null) => void): () => void;
  openStore(userId: string): Promise<OfflineStore | null>;
  /** The public /config (offline.enabled / offline.maxDays). Throws when the server can't be reached. */
  config(): Promise<{ offline?: { enabled: boolean; maxDays: number } }>;
  /**
   * Did the server take this person's session just now? (GET /users/me as them, through the normal renewal.)
   * Only this unlocks the copy and counts as the server check; false or a throw = not confirmed.
   */
  confirm(userId: string): Promise<boolean>;
  /** Start saving and restoring the copy (persist.ts startOfflineCache with this gate). Returns its teardown. */
  startCache(mayRestore: (userId: string, store: OfflineStore) => Promise<boolean>): Promise<() => void>;
  /** Start the background sync (sync.ts startOfflineSync). Returns its teardown. */
  startSync(): () => void;
  /** Empty the in-memory query cache (what pages show). */
  clearCache(): void;
  online?: () => boolean;
  now?: () => number;
  win?: Listenable;
  doc?: Listenable & { visibilityState: DocumentVisibilityState };
  intervalMs?: number;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    p.then(
      (v) => (clearTimeout(t), res(v)),
      (e) => (clearTimeout(t), rej(e)),
    );
  });
}

/**
 * Installed app only: run the saved copy and the background sync under the person's own database, the lock and
 * the administrator's switch. Resolves once the copy had its chance to be restored (startOfflineCache's wait).
 */
export async function startOfflineGuard(deps: OfflineGuardDeps): Promise<() => void> {
  if (deps.mode() !== 'installed') return () => {};
  const storage = deps.storage === undefined ? localStore() : deps.storage;
  const now = deps.now ?? Date.now;
  const online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const win = deps.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = deps.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const readOff = () => {
    try {
      return storage?.getItem(OFFLINE_OFF_KEY) === '1';
    } catch {
      return false;
    }
  };
  const writeOff = (off: boolean) => {
    try {
      if (off) storage?.setItem(OFFLINE_OFF_KEY, '1');
      else storage?.removeItem(OFFLINE_OFF_KEY);
    } catch {
      /* ignore */
    }
  };

  let stopped = false;
  let off = readOff();
  let stopCache: (() => void) | null = null;
  let stopSync: (() => void) | null = null;
  /** The person whose copy the gate kept back (locked when the cache started). */
  let gated: string | null = null;
  /** e2e fix 7: the last check ran online but could not confirm with the server (a request failed or timed out). */
  let unreached = false;

  const gate = async (userId: string, store: OfflineStore) => {
    const meta = await readLockMeta(store);
    const t = now();
    const locked = isLocked(meta, limitOf(meta), t);
    await noteSeen(store, meta, t).catch(() => undefined);
    if (locked) {
      gated = userId;
      // No connection: say so before the first page renders (online, the check decides in a moment).
      if (!online()) setLocked(true, noCopyOf(meta));
    }
    return !locked;
  };
  const startCache = async () => {
    stopCache?.();
    stopCache = null;
    if (stopped || off) return;
    const stop = await deps.startCache(gate);
    if (stopped || off) return stop();
    stopCache = stop;
  };
  const haltCache = () => {
    stopCache?.();
    stopCache = null;
  };

  const turnOff = async () => {
    off = true;
    writeOff(true);
    stopSync?.();
    stopSync = null;
    haltCache();
    setLocked(false);
    await dropAllUsers(deps);
  };
  const turnOn = async () => {
    off = false;
    writeOff(false);
    await startCache();
    if (!stopSync && !stopped) stopSync = deps.startSync();
  };

  const check = async () => {
    unreached = false;
    if (stopped) return;
    const userId = deps.readUserId();
    if (!userId) {
      setLocked(false);
      return;
    }
    let cfg: { offline?: { enabled: boolean; maxDays: number } } | null = null;
    let failed = false;
    if (online()) cfg = await withTimeout(deps.config(), CONFIG_WAIT_MS).catch(() => ((failed = true), null));
    if (stopped || deps.readUserId() !== userId) return;
    // The administrator's switch comes from the public /config, signed in or not.
    if (cfg?.offline?.enabled === false) {
      if (!off || (await resolveWipe(deps).list().catch(() => [])).length) await turnOff();
      return;
    }
    // Reached the server AND the server took the session: only then is the copy unlocked.
    const confirmed = cfg ? await withTimeout(deps.confirm(userId), CONFIG_WAIT_MS).catch(() => ((failed = true), false)) : false;
    if (stopped || deps.readUserId() !== userId) return;
    if (cfg && confirmed) {
      if (off) await turnOn();
      const store = await deps.openStore(userId);
      if (store) await noteServerReached(store, cfg.offline?.maxDays ?? DEFAULT_MAX_DAYS, now());
      const wasLocked = useOfflineLockStore.getState().locked || gated === userId || !stopCache;
      gated = null;
      setLocked(false);
      if (wasLocked) await startCache();
      return;
    }
    // e2e fix 7: online, but /config or /users/me didn't get through (the connection was still settling): try again soon.
    unreached = failed && online();
    if (off) return; // nothing is kept while offline use is off
    const store = await deps.openStore(userId);
    if (!store) return;
    const meta = await readLockMeta(store);
    const t = now();
    await noteSeen(store, meta, t);
    if (isLocked(meta, limitOf(meta), t)) {
      // Nothing cached may be shown: stop saving first (the copy on the device stays), then empty the cache.
      if (stopCache) haltCache();
      if (!useOfflineLockStore.getState().locked) deps.clearCache();
      setLocked(true, noCopyOf(meta));
    }
  };

  const guard: Guard = {
    deps,
    check,
    async wipe(userId) {
      haltCache();
      const result = await wipeOfflineUser(userId, deps);
      // stopPersisting also stopped following sign-ins: start again for whoever signs in next.
      await startCache();
      return result;
    },
    markLocked: (userId) => markLockedIn(userId, deps),
  };
  setActiveGuard(guard);

  const follow = (userId: string | null) => {
    void serial(async () => {
      if (stopped) return;
      if (!userId) {
        setLocked(false);
        if (!stopCache) await startCache();
        return;
      }
      await retryPendingWipes(deps);
      await dropOtherUsers(userId, deps);
      await check();
    }).then(() => afterCheck(), () => undefined);
  };
  const unsubscribe = deps.subscribeUser(follow);

  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retries = 0;
  /** e2e fix 7: a locked copy online that couldn't reach the server is checked again shortly (not only at the next event). */
  const afterCheck = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (stopped || !unreached || !online() || !useOfflineLockStore.getState().locked || retries >= RETRY_TRIES) {
      if (!unreached) retries = 0;
      return;
    }
    const wait = Math.min(RETRY_FIRST_MS * 2 ** retries, RETRY_MAX_MS);
    retries++;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void serial(check).then(afterCheck, () => undefined);
    }, wait);
  };
  const kick = () => {
    retries = 0;
    void serial(check).then(afterCheck, () => undefined);
  };
  const onVisible = () => doc?.visibilityState === 'visible' && kick();
  win?.addEventListener('online', kick);
  win?.addEventListener('offline', kick);
  doc?.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(kick, deps.intervalMs ?? CHECK_EVERY_MS);

  // At start: the copy (gated by the lock) and the sync — the first page waits only for this — then wipes left
  // over (or another person's database: each person's is separate, so this can come after), then the first check.
  await serial(async () => {
    if (!off) {
      await startCache();
      if (!stopped) stopSync = deps.startSync();
    }
  }).catch(() => undefined);
  // e2e fix 7 follow-up: the start-up check tries again too when it couldn't reach the server online (no online
  // event comes when the browser already says online).
  void serial(async () => {
    await retryPendingWipes(deps);
    const first = deps.readUserId();
    if (first) await dropOtherUsers(first, deps);
    await check();
  }).then(afterCheck, () => undefined);

  return () => {
    stopped = true;
    unsubscribe();
    clearInterval(timer);
    if (retryTimer) clearTimeout(retryTimer);
    win?.removeEventListener('online', kick);
    win?.removeEventListener('offline', kick);
    doc?.removeEventListener('visibilitychange', onVisible);
    haltCache();
    stopSync?.();
    stopSync = null;
    if (activeGuard() === guard) setActiveGuard(null);
  };
}
