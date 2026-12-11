import { create } from 'zustand';
import { reportPageError } from '../error-reporting';
import { dropOfflineUser, listOfflineUsers, openOfflineStore, type DropResult, type OfflineStore } from './db';
import type { OfflineMode } from './mode';

/**
 * Offline app (design §8, Task 14): each person's copy stays their own, signing out wipes it, and a copy left
 * too long without reaching the server locks itself (the administrator's time limit). Installed app only for the
 * lock and the admin switch; a wipe on sign-out runs in any window (a tab shares the installed app's storage).
 *
 * - Sign out ('user'), or the server says the account is disabled/removed: the person's database is dropped. A
 *   drop another window holds up ('blocked') is remembered (PENDING_WIPE_KEY), reported, and tried again at the
 *   next start and the next sign-in — never left silently.
 * - Signed out by the server ('expired'): the database stays, with meta.locked = true. The same person signing in
 *   again unlocks it; anyone else signing in drops it first. ('remote' = another window ended the session: that
 *   window does the work, so a wipe it is doing is never undone here by reopening the database.)
 * - The lock: only in the installed app, only when the server can't be reached. Online and signed in always
 *   unlocks it and records the server check — signed in meaning the server took the session (GET /users/me through
 *   the normal renewal, or a sync page), not just the public /config, which only gives the switch and the limit.
 *   While locked nothing cached is shown; unsent changes stay.
 * - The device clock set back never undoes the limit: the latest time the app has seen (lastSeenAt, raised at every
 *   start and check) and the last server check must not be more than 10 minutes in the future.
 * - The administrator's switch off: every database is dropped at the next online open, saving and syncing stop;
 *   on again starts from an empty copy.
 */

export const LOCKED_MESSAGE = 'Your offline copy is locked — connect to the internet to keep working.';
export const DEFAULT_MAX_DAYS = 7;
/** The administrator's choices (0 = no limit). */
export const MAX_DAY_CHOICES = [1, 7, 14, 30, 0] as const;
export const PENDING_WIPE_KEY = 'mico360.offline.pendingWipe';
/** Set while an administrator has offline use turned off (nothing is saved or synced until it is on again). */
export const OFFLINE_OFF_KEY = 'mico360.offline.off';
const DAY_MS = 24 * 3600_000;

/** Fix round 1 (M-8): an administrator has offline use turned off (this device's note of it). */
export function offlineUseOff(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(OFFLINE_OFF_KEY) === '1';
  } catch {
    return false;
  }
}
const CHECK_EVERY_MS = 5 * 60_000;
const CONFIG_WAIT_MS = 15_000;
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

interface KeyValue {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface WipeDeps {
  drop?: (userId: string) => Promise<DropResult>;
  list?: () => Promise<string[]>;
  storage?: KeyValue | null;
  report?: (e: unknown) => void;
}

function localStore(): KeyValue | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function pending(storage: KeyValue | null | undefined): string[] {
  try {
    const v = JSON.parse(storage?.getItem(PENDING_WIPE_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function setPending(storage: KeyValue | null | undefined, ids: string[]): void {
  try {
    if (ids.length) storage?.setItem(PENDING_WIPE_KEY, JSON.stringify(ids));
    else storage?.removeItem(PENDING_WIPE_KEY);
  } catch {
    /* storage unavailable: the index entry still says the database is there */
  }
}

const resolveWipe = (deps: WipeDeps = {}) => ({
  drop: deps.drop ?? ((id: string) => dropOfflineUser(id)),
  list: deps.list ?? (() => listOfflineUsers()),
  storage: deps.storage === undefined ? localStore() : deps.storage,
  report: deps.report ?? reportPageError,
});

/**
 * Drop one person's database. 'blocked' (another window would not let go): the index entry stays, the person is
 * remembered for another try, and the Error log is told — the copy is never left behind silently.
 */
export async function wipeOfflineUser(userId: string, deps: WipeDeps = {}): Promise<DropResult> {
  const w = resolveWipe(deps);
  let result: DropResult;
  try {
    result = await w.drop(userId);
  } catch {
    result = 'blocked';
  }
  const rest = pending(w.storage).filter((id) => id !== userId);
  if (result === 'blocked') {
    setPending(w.storage, [...rest, userId]);
    try {
      w.report(new Error('An offline copy could not be removed yet (another window kept it open); it is removed at the next start.'));
    } catch {
      /* reporting never breaks a sign-out */
    }
  } else {
    setPending(w.storage, rest);
  }
  return result;
}

/** Put someone on the wipe list at once (before anything is awaited): a closed app still finishes it next start. */
function markPending(userId: string, deps: WipeDeps = {}): void {
  const storage = resolveWipe(deps).storage;
  const ids = pending(storage);
  if (!ids.includes(userId)) setPending(storage, [...ids, userId]);
}

async function retryPendingWipes(deps: WipeDeps): Promise<void> {
  for (const id of pending(resolveWipe(deps).storage)) await wipeOfflineUser(id, deps);
}

/** Someone signed in: every other person's database on this device goes first. */
async function dropOtherUsers(keep: string, deps: WipeDeps): Promise<void> {
  const w = resolveWipe(deps);
  const ids = new Set([...(await w.list().catch(() => [] as string[])), ...pending(w.storage)]);
  for (const id of ids) if (id !== keep) await wipeOfflineUser(id, deps);
}

async function dropAllUsers(deps: WipeDeps): Promise<void> {
  const w = resolveWipe(deps);
  const ids = new Set([...(await w.list().catch(() => [] as string[])), ...pending(w.storage)]);
  for (const id of ids) await wipeOfflineUser(id, deps);
}

// ---------------------------------------------------------------------------------------------------------------
// The lock screen's state

export const useOfflineLockStore = create<{ locked: boolean }>(() => ({ locked: false }));
const setLocked = (locked: boolean) => {
  if (useOfflineLockStore.getState().locked !== locked) useOfflineLockStore.setState({ locked });
};

/** The account was disabled or removed (the server's answer to a renewal): its copy is dropped at sign-out. */
const goneAccounts = new Set<string>();
export function noteAccountGone(userId: string | null | undefined): void {
  if (userId) goneAccounts.add(userId);
}

// ---------------------------------------------------------------------------------------------------------------
// The guard (installed app)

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

interface Guard {
  wipe(userId: string): Promise<DropResult>;
  markLocked(userId: string): Promise<void>;
  check(): Promise<void>;
  deps: OfflineGuardDeps;
}

let active: Guard | null = null;
/** Every guard and sign-out step runs one after another (a wipe never races a reopen). */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function markLockedIn(userId: string, deps: { list?: () => Promise<string[]>; openStore: (id: string) => Promise<OfflineStore | null> }): Promise<void> {
  // Only a database that is there: never create one for someone signed out.
  const ids = await (deps.list ?? (() => listOfflineUsers()))().catch(() => [] as string[]);
  if (!ids.includes(userId)) return;
  const store = await deps.openStore(userId);
  await store?.put('meta', 'locked', true);
}

/**
 * The session ended (auth-store logout calls this after the session is gone). 'user', or an account the server
 * says is disabled/removed: drop the person's database. 'expired': keep it, locked. 'remote': nothing here.
 */
export function offlineSignedOut(userId: string | null | undefined, reason: 'user' | 'expired' | 'remote'): Promise<void> {
  if (!userId) return Promise.resolve();
  const gone = goneAccounts.delete(userId);
  if (reason === 'user' || gone) markPending(userId, active?.deps);
  return serial(async () => {
    const g = active;
    if (reason === 'user' || gone) {
      if (g) await g.wipe(userId);
      else await wipeOfflineUser(userId);
      return;
    }
    if (reason === 'expired') {
      if (g) await g.markLocked(userId);
      else await markLockedIn(userId, { openStore: (id) => openOfflineStore(id) });
    }
  }).catch(() => undefined);
}

/** The lock screen's "Try again". */
export function recheckOfflineLock(): void {
  const g = active;
  if (g) void serial(() => g.check()).catch(() => undefined);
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

  const gate = async (userId: string, store: OfflineStore) => {
    const meta = await readLockMeta(store);
    const t = now();
    const locked = isLocked(meta, limitOf(meta), t);
    await noteSeen(store, meta, t).catch(() => undefined);
    if (locked) {
      gated = userId;
      // No connection: say so before the first page renders (online, the check decides in a moment).
      if (!online()) setLocked(true);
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
    if (stopped) return;
    const userId = deps.readUserId();
    if (!userId) {
      setLocked(false);
      return;
    }
    let cfg: { offline?: { enabled: boolean; maxDays: number } } | null = null;
    if (online()) cfg = await withTimeout(deps.config(), CONFIG_WAIT_MS).catch(() => null);
    if (stopped || deps.readUserId() !== userId) return;
    // The administrator's switch comes from the public /config, signed in or not.
    if (cfg?.offline?.enabled === false) {
      if (!off || (await resolveWipe(deps).list().catch(() => [])).length) await turnOff();
      return;
    }
    // Reached the server AND the server took the session: only then is the copy unlocked.
    const confirmed = cfg ? await withTimeout(deps.confirm(userId), CONFIG_WAIT_MS).catch(() => false) : false;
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
      setLocked(true);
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
  active = guard;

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
    }).catch(() => undefined);
  };
  const unsubscribe = deps.subscribeUser(follow);

  const kick = () => void serial(check).catch(() => undefined);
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
  void serial(async () => {
    await retryPendingWipes(deps);
    const first = deps.readUserId();
    if (first) await dropOtherUsers(first, deps);
    await check();
  }).catch(() => undefined);

  return () => {
    stopped = true;
    unsubscribe();
    clearInterval(timer);
    win?.removeEventListener('online', kick);
    win?.removeEventListener('offline', kick);
    doc?.removeEventListener('visibilitychange', onVisible);
    haltCache();
    stopSync?.();
    stopSync = null;
    if (active === guard) active = null;
  };
}
