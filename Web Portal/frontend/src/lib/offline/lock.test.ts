import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { fakeIdb } from '../../test/fake-idb';
import { dropOfflineUser, listOfflineUsers, openOfflineStore, type DropResult } from './db';
import { startOfflineCache } from './persist';
import { DEFAULT_MAX_DAYS, LOCKED_MESSAGE, noteAccountGone, offlineSignedOut, PENDING_WIPE_KEY, useOfflineLockStore, wipeOfflineUser } from './lock';
import { isLocked, startOfflineGuard, type OfflineGuardDeps } from './guard';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-11T10:00:00Z');
const BUSTER = 't:1';

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** One device: a fake IndexedDB, a query cache, a signed-in person, a server that may be reachable. */
function device(over: Partial<OfflineGuardDeps> = {}) {
  const idb = fakeIdb();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const subs = new Set<(id: string | null) => void>();
  const world = {
    who: 'a' as string | null,
    net: true,
    cfg: { offline: { enabled: true, maxDays: 7 } } as { offline?: { enabled: boolean; maxDays: number } },
    clock: NOW,
    /** The session is still good at the server (GET /users/me through the normal renewal). */
    authed: true,
  };
  const setUser = (id: string | null) => {
    // as main.tsx's bindQueryCacheToSession: another person (or nobody) empties the cache
    if (id !== world.who) qc.clear();
    world.who = id;
    for (const s of [...subs]) s(id);
  };
  const subscribeUser = (cb: (id: string | null) => void) => {
    subs.add(cb);
    return () => void subs.delete(cb);
  };
  const openStore = (id: string) => openOfflineStore(id, idb);
  const syncStops: ReturnType<typeof vi.fn>[] = [];
  const startSync = vi.fn(() => {
    const stop = vi.fn();
    syncStops.push(stop);
    return stop;
  });
  const startCache = vi.fn((mayRestore: (userId: string, store: import('./db').OfflineStore) => Promise<boolean>) =>
    startOfflineCache(qc, {
      mode: () => 'installed',
      readUserId: () => world.who,
      subscribeUser,
      openStore,
      buster: BUSTER,
      mayRestore,
      restoreWaitMs: 50,
    }),
  );
  const report = vi.fn();
  const drop = vi.fn((id: string): Promise<DropResult> => dropOfflineUser(id, idb, 20));
  const storage = memStorage();
  const deps: OfflineGuardDeps = {
    mode: () => 'installed',
    readUserId: () => world.who,
    subscribeUser,
    openStore,
    config: async () => {
      if (!world.net) throw new TypeError('Failed to fetch');
      return world.cfg;
    },
    startCache,
    startSync,
    confirm: async () => world.net && world.authed,
    clearCache: () => qc.clear(),
    drop,
    list: () => listOfflineUsers(idb),
    storage,
    report,
    online: () => world.net,
    now: () => world.clock,
    ...over,
  };
  return { idb, qc, world, setUser, deps, startSync, syncStops, startCache, report, drop, storage };
}

const settle = () => vi.advanceTimersByTimeAsync(100);
/** Let the copy be saved (the persister waits 2 s). */
const saved = () => vi.advanceTimersByTimeAsync(2200);

async function savedCopy(idb: IDBFactory, id: string) {
  const s = (await openOfflineStore(id, idb))!;
  return s.get<{ state: { queries: { queryKey: unknown[] }[] } }>('queries', 'cache');
}

describe('isLocked (the admin time limit)', () => {
  it('locked after maxDays', () => {
    expect(isLocked({ lastServerCheckAt: NOW }, 7, NOW)).toBe(false);
    expect(isLocked({ lastServerCheckAt: NOW - 7 * DAY + 1000 }, 7, NOW)).toBe(false);
    expect(isLocked({ lastServerCheckAt: NOW - 7 * DAY - 1 }, 7, NOW)).toBe(true);
    expect(isLocked({ lastServerCheckAt: NOW - 2 * DAY }, 1, NOW)).toBe(true);
    expect(isLocked({ lastServerCheckAt: NOW - 29 * DAY }, 30, NOW)).toBe(false);
    // never confirmed by the server: not to be trusted
    expect(isLocked({}, 7, NOW)).toBe(true);
    expect(DEFAULT_MAX_DAYS).toBe(7);
  });

  it('no limit never locks', () => {
    expect(isLocked({ lastServerCheckAt: NOW - 400 * DAY }, 0, NOW)).toBe(false);
    expect(isLocked({}, 0, NOW)).toBe(false);
  });

  it('a copy the server signed out is locked whatever the limit', () => {
    expect(isLocked({ lastServerCheckAt: NOW, locked: true }, 0, NOW)).toBe(true);
  });

  it('says the locked words exactly', () => {
    expect(LOCKED_MESSAGE).toBe('Your offline copy is locked — connect to the internet to keep working.');
  });
});

describe('the offline guard', () => {
  let stops: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    useOfflineLockStore.setState({ locked: false });
    stops = [];
  });
  afterEach(() => {
    for (const s of stops) s();
    vi.useRealTimers();
  });
  const start = async (d: ReturnType<typeof device>) => {
    const stop = await startOfflineGuard(d.deps);
    stops.push(stop);
    await settle();
    return stop;
  };

  it('does nothing in a normal tab', async () => {
    const d = device({ mode: () => 'tab' });
    await start(d);
    expect(d.startCache).not.toHaveBeenCalled();
    expect(d.startSync).not.toHaveBeenCalled();
    expect(await listOfflineUsers(d.idb)).toEqual([]);
  });

  it('second user opens empty database', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'a-secret'], [1]);
    await saved();
    expect((await savedCopy(d.idb, 'a'))?.state.queries.length).toBe(1);
    // the server ended a's session: kept, locked
    d.setUser(null);
    await offlineSignedOut('a', 'expired');
    await settle();
    expect(await listOfflineUsers(d.idb)).toContain('a');
    expect(await (await openOfflineStore('a', d.idb))!.get('meta', 'locked')).toBe(true);
    // b signs in on the same device: a's database goes first, b's is empty
    d.setUser('b');
    await settle();
    expect(await listOfflineUsers(d.idb)).not.toContain('a');
    expect(await savedCopy(d.idb, 'b')).toBeUndefined();
    expect(d.qc.getQueryData(['tasks', 'a-secret'])).toBeUndefined();
    const fresh = (await openOfflineStore('a', d.idb))!;
    expect(await fresh.get('queries', 'cache')).toBeUndefined();
  });

  it('the same person signing in again unlocks the copy the server signed out', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'mine'], [1]);
    await saved();
    d.setUser(null);
    await offlineSignedOut('a', 'expired');
    await settle();
    d.qc.clear();
    d.setUser('a');
    await settle();
    expect(await (await openOfflineStore('a', d.idb))!.get('meta', 'locked')).toBe(false);
    expect(d.qc.getQueryData(['tasks', 'mine'])).toEqual([1]);
    expect(await listOfflineUsers(d.idb)).toEqual(['a']);
  });

  it('"remote" (another tab ended it) leaves the database to the tab that did', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    d.setUser(null);
    await offlineSignedOut('a', 'remote');
    await settle();
    expect(await (await openOfflineStore('a', d.idb))!.get('meta', 'locked')).not.toBe(true);
  });

  it('sign-out drops database and asks when unsent (the drop half; useSignOut asks)', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('outbox', 'o1', { id: 'o1', state: 'pending' });
    d.setUser(null);
    await offlineSignedOut('a', 'user');
    await settle();
    expect(d.drop).toHaveBeenCalledWith('a');
    expect(await listOfflineUsers(d.idb)).toEqual([]);
    const again = (await openOfflineStore('a', d.idb))!;
    expect(await again.all('outbox')).toEqual([]);
    expect(await again.get('queries', 'cache')).toBeUndefined();
  });

  it('a blocked wipe keeps the index entry, says so, and is tried again at the next start', async () => {
    const d = device();
    const results: DropResult[] = ['blocked'];
    const realDrop = d.deps.drop!;
    d.deps.drop = vi.fn(async (id: string) => results.shift() ?? realDrop(id));
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    d.setUser(null);
    await offlineSignedOut('a', 'user');
    await settle();
    expect(await listOfflineUsers(d.idb)).toContain('a');
    expect(JSON.parse(d.storage.getItem(PENDING_WIPE_KEY)!)).toEqual(['a']);
    expect(d.report).toHaveBeenCalled();
    // next start (nobody signed in): the wipe is tried again and finishes
    stops.pop()!();
    await start(d);
    expect(await listOfflineUsers(d.idb)).toEqual([]);
    expect(d.storage.getItem(PENDING_WIPE_KEY)).toBeNull();
  });

  it('wipeOfflineUser on its own: blocked is remembered, dropped is forgotten', async () => {
    const storage = memStorage();
    const report = vi.fn();
    expect(await wipeOfflineUser('z', { drop: async () => 'blocked', storage, report })).toBe('blocked');
    expect(JSON.parse(storage.getItem(PENDING_WIPE_KEY)!)).toEqual(['z']);
    expect(report).toHaveBeenCalledTimes(1);
    expect(await wipeOfflineUser('z', { drop: async () => 'dropped', storage, report })).toBe('dropped');
    expect(storage.getItem(PENDING_WIPE_KEY)).toBeNull();
  });

  it('restarts persistence for the next person after a wipe', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    const before = d.startCache.mock.calls.length;
    d.setUser(null);
    await offlineSignedOut('a', 'user');
    await settle();
    expect(d.startCache).toHaveBeenCalledTimes(before + 1);
    d.setUser('b');
    await settle();
    d.qc.setQueryData(['tasks', 'b-own'], [2]);
    await saved();
    const keys = (await savedCopy(d.idb, 'b'))!.state.queries.map((q) => q.queryKey.join('/'));
    expect(keys).toEqual(['tasks/b-own']);
  });

  it('an account disabled or removed drops that person’s database (even on an expiry sign-out)', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    noteAccountGone('a');
    d.setUser(null);
    await offlineSignedOut('a', 'expired');
    await settle();
    expect(await listOfflineUsers(d.idb)).toEqual([]);
  });

  it('locks only when the server cannot be reached: offline past the limit hides the copy and keeps unsent changes', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('outbox', 'o1', { id: 'o1', state: 'pending' });
    // 8 days later, no connection
    d.world.net = false;
    d.world.clock = NOW + 8 * DAY;
    vi.setSystemTime(d.world.clock);
    window.dispatchEvent(new Event('offline'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    expect(d.qc.getQueryData(['tasks', 'x'])).toBeUndefined();
    await saved();
    // the copy and the outbox stay on the device
    expect((await savedCopy(d.idb, 'a'))?.state.queries.length).toBe(1);
    expect(await a.all('outbox')).toHaveLength(1);
    // a reopen while still offline: nothing restored
    stops.pop()!();
    d.qc.clear();
    await start(d);
    expect(d.qc.getQueryData(['tasks', 'x'])).toBeUndefined();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    // back online and signed in: unlocked, last server check refreshed, copy back
    d.world.net = true;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(false);
    expect(await a.get('meta', 'lastServerCheckAt')).toBe(NOW + 8 * DAY);
    expect(d.qc.getQueryData(['tasks', 'x'])).toEqual([1]);
    expect(await a.all('outbox')).toHaveLength(1);
  });

  it('e2e fix 7: locked at an offline open, back online, the first check can’t reach the server: it tries again by itself and unlocks', async () => {
    let failing = 0;
    let confirms = 0;
    const d = device({
      config: async () => {
        if (!d.world.net || failing-- > 0) throw new TypeError('Failed to fetch');
        return d.world.cfg;
      },
      confirm: async () => {
        confirms++;
        return d.world.net && d.world.authed;
      },
    });
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('meta', 'lastServerCheckAt', NOW - 8 * DAY);
    d.world.net = false;
    await start(d);
    expect(useOfflineLockStore.getState().locked).toBe(true);
    // The connection comes back; the first request at that moment still fails (the network is settling).
    d.world.net = true;
    failing = 1;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    // No other event, no "Try again": within a few seconds the check runs again and the server takes the session.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(confirms).toBeGreaterThan(0);
    expect(useOfflineLockStore.getState().locked).toBe(false);
  });

  it('e2e fix 7 follow-up: an app opened while the browser says online but the server can’t be reached (the start-up check) tries again by itself — no online event comes', async () => {
    let reachable = false;
    let confirms = 0;
    const d = device({
      config: async () => {
        if (!reachable) throw new TypeError('Failed to fetch');
        return d.world.cfg;
      },
      confirm: async () => {
        confirms++;
        return reachable && d.world.authed;
      },
    });
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('meta', 'lastServerCheckAt', NOW - 8 * DAY);
    // navigator.onLine says online the whole time (it never changes: no online event).
    d.world.net = true;
    await start(d);
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    reachable = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(confirms).toBeGreaterThan(0);
    expect(useOfflineLockStore.getState().locked).toBe(false);
  });

  it('online with an old server check never locks, and refreshes lastServerCheckAt + the limit', async () => {
    const d = device();
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('meta', 'lastServerCheckAt', NOW - 90 * DAY);
    d.world.cfg = { offline: { enabled: true, maxDays: 14 } };
    await start(d);
    expect(useOfflineLockStore.getState().locked).toBe(false);
    expect(await a.get('meta', 'lastServerCheckAt')).toBe(NOW);
    expect(await a.get('meta', 'maxDays')).toBe(14);
  });

  it('offline within the limit stays open', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    d.world.net = false;
    d.world.clock = NOW + 6 * DAY;
    window.dispatchEvent(new Event('offline'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(false);
    expect(d.qc.getQueryData(['tasks', 'x'])).toEqual([1]);
  });

  it('setting off drops copy (every database), stops offline sync, and on again starts fresh', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    await openOfflineStore('someone-else', d.idb);
    expect(d.startSync).toHaveBeenCalledTimes(1);
    d.world.cfg = { offline: { enabled: false, maxDays: 7 } };
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(await listOfflineUsers(d.idb)).toEqual([]);
    expect(d.syncStops[0]).toHaveBeenCalled();
    // nothing is written again while it is off
    d.qc.setQueryData(['tasks', 'y'], [2]);
    await saved();
    expect(await listOfflineUsers(d.idb)).toEqual([]);
    // a restart while off starts neither
    stops.pop()!();
    await start(d);
    expect(d.startSync).toHaveBeenCalledTimes(1);
    expect(await listOfflineUsers(d.idb)).toEqual([]);
    // on again: sync and saving start, from an empty copy
    d.world.cfg = { offline: { enabled: true, maxDays: 7 } };
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(d.startSync).toHaveBeenCalledTimes(2);
    d.qc.setQueryData(['tasks', 'z'], [3]);
    await saved();
    const keys = (await savedCopy(d.idb, 'a'))!.state.queries.map((q) => q.queryKey.join('/')).sort();
    expect(keys).toContain('tasks/z');
  });
});

describe('Task 14 fix round 1', () => {
  let stops: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    useOfflineLockStore.setState({ locked: false });
    stops = [];
  });
  afterEach(() => {
    for (const s of stops) s();
    vi.useRealTimers();
  });
  const start = async (d: ReturnType<typeof device>, settleAfter = true) => {
    stops.push(await startOfflineGuard(d.deps));
    if (settleAfter) await settle();
  };
  async function lockedCopy() {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    d.world.net = false;
    d.world.clock = NOW + 8 * DAY;
    vi.setSystemTime(d.world.clock);
    window.dispatchEvent(new Event('offline'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    return d;
  }

  it('I2: /config answers but the session is refused (/users/me 401): stays locked, copy not restored, no new server check', async () => {
    const d = await lockedCopy();
    const a = (await openOfflineStore('a', d.idb))!;
    const before = await a.get('meta', 'lastServerCheckAt');
    d.world.net = true;
    d.world.authed = false;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    expect(d.qc.getQueryData(['tasks', 'x'])).toBeUndefined();
    expect(await a.get('meta', 'lastServerCheckAt')).toBe(before);
    // the session good again: unlocked
    d.world.authed = true;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(false);
    expect(d.qc.getQueryData(['tasks', 'x'])).toEqual([1]);
  });

  it('I2: the admin switch still comes from /config even when the session is refused', async () => {
    const d = device();
    d.world.authed = false;
    d.world.cfg = { offline: { enabled: false, maxDays: 7 } };
    await openOfflineStore('a', d.idb);
    await start(d);
    expect(await listOfflineUsers(d.idb)).toEqual([]);
  });

  it('I4: lock if now is more than 10 minutes before the last time seen or the last server check', () => {
    const MIN = 60_000;
    expect(isLocked({ lastServerCheckAt: NOW - DAY, lastSeenAt: NOW + 11 * MIN }, 7, NOW)).toBe(true);
    expect(isLocked({ lastServerCheckAt: NOW - DAY, lastSeenAt: NOW + 9 * MIN }, 7, NOW)).toBe(false);
    expect(isLocked({ lastServerCheckAt: NOW + 11 * MIN }, 7, NOW)).toBe(true);
    expect(isLocked({ lastServerCheckAt: NOW + 9 * MIN }, 7, NOW)).toBe(false);
  });

  it('I4: setting the device clock back does not undo the time limit (high-water lastSeenAt)', async () => {
    const d = device();
    await start(d);
    d.qc.setQueryData(['tasks', 'x'], [1]);
    await saved();
    // offline for 6 days: still open, and the app has seen that time
    d.world.net = false;
    d.world.clock = NOW + 6 * DAY;
    window.dispatchEvent(new Event('offline'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(false);
    const a = (await openOfflineStore('a', d.idb))!;
    expect(await a.get('meta', 'lastSeenAt')).toBe(NOW + 6 * DAY);
    // clock set back to just after the last server check: locked
    d.world.clock = NOW + 1000;
    window.dispatchEvent(new Event('offline'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(true);
    expect(d.qc.getQueryData(['tasks', 'x'])).toBeUndefined();
    // the high-water mark never goes down
    expect(await a.get('meta', 'lastSeenAt')).toBe(NOW + 6 * DAY);
    // back online and signed in: the server check resets it
    d.world.net = true;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(useOfflineLockStore.getState().locked).toBe(false);
    expect(await a.get('meta', 'lastSeenAt')).toBe(NOW + 1000);
  });

  it('I4: lastSeenAt is also raised at app start (the restore gate)', async () => {
    const d = device();
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('meta', 'lastServerCheckAt', NOW - DAY);
    d.world.net = false;
    await start(d);
    expect(await a.get('meta', 'lastSeenAt')).toBe(NOW);
  });

  it('M1: a sign-out puts the person on the pending-wipe list at once (before any await)', async () => {
    const d = device();
    await start(d);
    d.setUser(null);
    const p = offlineSignedOut('a', 'user');
    expect(JSON.parse(d.storage.getItem(PENDING_WIPE_KEY)!)).toEqual(['a']);
    await p;
    await settle();
    expect(d.storage.getItem(PENDING_WIPE_KEY)).toBeNull();
  });

  // Final review (I5): the first offline open on this build has no copy at all: said so, not "locked".
  it('offline with no copy yet (never reached the server): the screen says to connect once', async () => {
    const d = device();
    d.world.net = false;
    await start(d, false);
    expect(useOfflineLockStore.getState()).toMatchObject({ locked: true, noCopy: true });
  });

  it('a copy past its limit is locked as before (not "no copy")', async () => {
    const d = device();
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('meta', 'lastServerCheckAt', NOW - 9 * DAY);
    d.world.net = false;
    await start(d, false);
    expect(useOfflineLockStore.getState()).toMatchObject({ locked: true, noCopy: false });
  });

  it('M3: offline and the gate refused: locked before the first render', async () => {
    const d = device();
    const a = (await openOfflineStore('a', d.idb))!;
    await a.put('meta', 'lastServerCheckAt', NOW - 9 * DAY);
    d.world.net = false;
    await start(d, false);
    expect(useOfflineLockStore.getState().locked).toBe(true);
  });
});
