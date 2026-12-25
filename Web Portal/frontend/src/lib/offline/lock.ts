import { create } from 'zustand';
import { reportPageError } from '../error-reporting';
import { msg } from '../i18n';
import type { DropResult, OfflineStore } from './db';

// First-load size: the offline database code is imported when a database is first touched (never by a tab that has none).
const db = () => import('./db');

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

export const LOCKED_MESSAGE = msg('Your offline copy is locked — connect to the internet to keep working.');
/** Final review I5: no copy on this device yet (e.g. the first offline open after an update). */
export const NO_COPY_MESSAGE = msg('Connect to the internet once to get your offline copy.');
export const DEFAULT_MAX_DAYS = 7;
/** The administrator's choices (0 = no limit). */
export const MAX_DAY_CHOICES = [1, 7, 14, 30, 0] as const;
export const PENDING_WIPE_KEY = 'mico360.offline.pendingWipe';
/** Set while an administrator has offline use turned off (nothing is saved or synced until it is on again). */
export const OFFLINE_OFF_KEY = 'mico360.offline.off';

/** Fix round 1 (M-8): an administrator has offline use turned off (this device's note of it). */
export function offlineUseOff(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(OFFLINE_OFF_KEY) === '1';
  } catch {
    return false;
  }
}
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

export function localStore(): KeyValue | null {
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

export const resolveWipe = (deps: WipeDeps = {}) => ({
  drop: deps.drop ?? (async (id: string) => (await db()).dropOfflineUser(id)),
  list: deps.list ?? (async () => (await db()).listOfflineUsers()),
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

export async function retryPendingWipes(deps: WipeDeps): Promise<void> {
  for (const id of pending(resolveWipe(deps).storage)) await wipeOfflineUser(id, deps);
}

/** Someone signed in: every other person's database on this device goes first. */
export async function dropOtherUsers(keep: string, deps: WipeDeps): Promise<void> {
  const w = resolveWipe(deps);
  const ids = new Set([...(await w.list().catch(() => [] as string[])), ...pending(w.storage)]);
  for (const id of ids) if (id !== keep) await wipeOfflineUser(id, deps);
}

export async function dropAllUsers(deps: WipeDeps): Promise<void> {
  const w = resolveWipe(deps);
  const ids = new Set([...(await w.list().catch(() => [] as string[])), ...pending(w.storage)]);
  for (const id of ids) await wipeOfflineUser(id, deps);
}

// ---------------------------------------------------------------------------------------------------------------
// The lock screen's state

/** `noCopy`: nothing was ever saved here (the first offline open on this build) — said so, not "locked" (final review I5). */
export const useOfflineLockStore = create<{ locked: boolean; noCopy: boolean }>(() => ({ locked: false, noCopy: false }));
export const setLocked = (locked: boolean, noCopy = false) => {
  const now = useOfflineLockStore.getState();
  const next = locked && noCopy;
  if (now.locked !== locked || now.noCopy !== next) useOfflineLockStore.setState({ locked, noCopy: next });
};

/** The account was disabled or removed (the server's answer to a renewal): its copy is dropped at sign-out. */
const goneAccounts = new Set<string>();
export function noteAccountGone(userId: string | null | undefined): void {
  if (userId) goneAccounts.add(userId);
}

// ---------------------------------------------------------------------------------------------------------------
// What the guard (guard.ts) and sign-out share

/** The running guard (guard.ts, installed app only): what sign-out and the lock screen hand their work to. */
export interface Guard {
  wipe(userId: string): Promise<DropResult>;
  markLocked(userId: string): Promise<void>;
  check(): Promise<void>;
  deps: WipeDeps;
}

let active: Guard | null = null;
export function setActiveGuard(g: Guard | null): void {
  active = g;
}
export const activeGuard = (): Guard | null => active;
/** Every guard and sign-out step runs one after another (a wipe never races a reopen). */
let chain: Promise<unknown> = Promise.resolve();
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

export async function markLockedIn(userId: string, deps: { list?: () => Promise<string[]>; openStore: (id: string) => Promise<OfflineStore | null> }): Promise<void> {
  // Only a database that is there: never create one for someone signed out.
  const ids = await (deps.list ?? (async () => (await db()).listOfflineUsers()))().catch(() => [] as string[]);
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
      else await markLockedIn(userId, { openStore: async (id) => (await db()).openOfflineStore(id) });
    }
  }).catch(() => undefined);
}

/** The lock screen's "Try again". */
export function recheckOfflineLock(): void {
  const g = active;
  if (g) void serial(() => g.check()).catch(() => undefined);
}
