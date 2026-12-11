import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { ApiError } from '../api-client';
import { memoryOfflineStore, type OfflineStore } from './db';
import * as errorReporting from '../error-reporting';
import {
  ADMIN_ONLY_ROOTS,
  PERSISTED_KEY_ROOTS,
  restorePersisted,
  saveOfflineCopyNow,
  startOfflineCache,
  startPersisting,
  type OfflineCacheDeps,
} from './persist';

const BUSTER = '9.9.9:1';

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

async function readSaved(store: OfflineStore) {
  return store.get<{
    buster: string;
    state: { queries: { queryKey: unknown[] }[] };
  }>('queries', 'cache');
}

describe('offline query persistence', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('allow-listed queries saved, admin ones not', async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(['tasks', 'list'], [{ id: 't1' }]);
    qc.setQueryData(['my-tasks'], [{ id: 't2' }]);
    qc.setQueryData(['dashboard-priorities'], { rows: [] });
    qc.setQueryData(['error-log'], [{ id: 'e1' }]);
    qc.setQueryData(['audit', 1], []);
    qc.setQueryData(['users'], [{ id: 'u1' }]);
    qc.setQueryData(['system-settings'], {});
    await vi.advanceTimersByTimeAsync(2100);
    const saved = await readSaved(store);
    expect(saved?.buster).toBe(BUSTER);
    const roots = saved!.state.queries.map((q) => q.queryKey[0]).sort();
    expect(roots).toEqual(['dashboard-priorities', 'my-tasks', 'tasks']);
    stop();
  });

  it('the allow-list never contains an admin-only root', () => {
    for (const r of ADMIN_ONLY_ROOTS) expect(PERSISTED_KEY_ROOTS).not.toContain(r);
    for (const r of ['error-log', 'audit', 'system-settings', 'backups', 'users', 'ai-config', 'app-config']) {
      expect(ADMIN_ONLY_ROOTS).toContain(r);
    }
  });

  it('writes are throttled and only successful data is saved', async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const put = vi.spyOn(store, 'put');
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(['tasks', 1], 1);
    qc.setQueryData(['tasks', 2], 2);
    qc.setQueryData(['tasks', 3], 3);
    await vi.advanceTimersByTimeAsync(500);
    expect(put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1700);
    expect(put).toHaveBeenCalledTimes(1);
    stop();
    qc.setQueryData(['tasks', 4], 4);
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('restore fills cache', async () => {
    const store = memoryOfflineStore();
    const a = client();
    const stop = startPersisting(a, store, BUSTER);
    a.setQueryData(['meetings', 'list'], [{ id: 'm1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const b = client();
    expect(await restorePersisted(b, store, BUSTER)).toBe(true);
    expect(b.getQueryData(['meetings', 'list'])).toEqual([{ id: 'm1' }]);
  });

  it('new release drops old copy', async () => {
    const store = memoryOfflineStore();
    const a = client();
    const stop = startPersisting(a, store, '1.0.0:1');
    a.setQueryData(['tasks', 'x'], [1]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const b = client();
    expect(await restorePersisted(b, store, '1.1.0:1')).toBe(false);
    expect(b.getQueryData(['tasks', 'x'])).toBeUndefined();
    expect(await readSaved(store)).toBeUndefined();
  });
});

describe('startOfflineCache wiring', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function deps(over: Partial<OfflineCacheDeps> & { store: OfflineStore }): OfflineCacheDeps {
    return {
      mode: () => 'installed',
      readUserId: () => 'u1',
      subscribeUser: () => () => {},
      openStore: async () => over.store,
      buster: BUSTER,
      ...over,
    };
  }

  it('tab mode writes nothing', async () => {
    const store = memoryOfflineStore();
    const openStore = vi.fn(async () => store);
    const put = vi.spyOn(store, 'put');
    const qc = client();
    const stop = await startOfflineCache(qc, deps({ store, mode: () => 'tab', openStore }));
    qc.setQueryData(['tasks', 1], 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(openStore).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(qc.getQueryDefaults(['tasks']).networkMode).toBeUndefined();
    stop();
  });

  it('installed mode restores, saves, and offlineFirst applies to persisted roots', async () => {
    const store = memoryOfflineStore();
    const first = client();
    let stop = await startOfflineCache(first, deps({ store }));
    first.setQueryData(['projects', 'list'], [{ id: 'p1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const second = client();
    stop = await startOfflineCache(second, deps({ store }));
    expect(second.getQueryData(['projects', 'list'])).toEqual([{ id: 'p1' }]);
    expect(second.getQueryDefaults(['projects', 'list']).networkMode).toBe('offlineFirst');
    expect(second.getQueryDefaults(['error-log']).networkMode).toBeUndefined();
    stop();
  });

  it('a slow store does not hold the first render for more than the cap', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    let done = false;
    const p = startOfflineCache(
      qc,
      deps({
        store,
        openStore: () => new Promise(() => {}),
        restoreWaitMs: 1500,
      }),
    ).then((s) => {
      done = true;
      return s;
    });
    await vi.advanceTimersByTimeAsync(1400);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    (await p)();
  });

  it('restores after sign-in when nobody is known at start, and stops when they sign out', async () => {
    const store = memoryOfflineStore();
    await store.put('queries', 'cache', {
      buster: BUSTER,
      savedAt: 1,
      state: {
        mutations: [],
        queries: [
          {
            queryKey: ['tasks', 'late'],
            queryHash: '["tasks","late"]',
            state: {
              data: [7],
              dataUpdateCount: 1,
              dataUpdatedAt: 1,
              error: null,
              errorUpdateCount: 0,
              errorUpdatedAt: 0,
              fetchFailureCount: 0,
              fetchFailureReason: null,
              fetchMeta: null,
              isInvalidated: false,
              status: 'success',
              fetchStatus: 'idle',
            },
          },
        ],
      },
    });
    let cb: (id: string | null) => void = () => {};
    let who: string | null = null;
    const qc = client();
    const stop = await startOfflineCache(
      qc,
      deps({
        store,
        readUserId: () => who,
        subscribeUser: (f) => ((cb = (id) => ((who = id), f(id))), () => {}),
      }),
    );
    expect(qc.getQueryData(['tasks', 'late'])).toBeUndefined();
    cb('u1');
    await vi.advanceTimersByTimeAsync(10);
    expect(qc.getQueryData(['tasks', 'late'])).toEqual([7]);
    const put = vi.spyOn(store, 'put');
    cb(null);
    qc.setQueryData(['tasks', 'after'], 1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).not.toHaveBeenCalled();
    stop();
  });
});

describe('fix round 1', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const base = (store: OfflineStore, over: Partial<OfflineCacheDeps> = {}): OfflineCacheDeps => ({
    mode: () => 'installed',
    readUserId: () => 'u1',
    subscribeUser: () => () => {},
    openStore: async () => store,
    buster: BUSTER,
    ...over,
  });

  it("a slow read for one person never lands in the next person's cache", async () => {
    const storeA = memoryOfflineStore();
    const seed = client();
    const s = startPersisting(seed, storeA, BUSTER);
    seed.setQueryData(['tasks', 'a-secret'], [1]);
    await vi.advanceTimersByTimeAsync(2100);
    s();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const realGet = storeA.get.bind(storeA);
    storeA.get = (async (n: never, k: string) => {
      await gate;
      return realGet(n, k);
    }) as OfflineStore['get'];
    const storeB = memoryOfflineStore();
    const putB = vi.spyOn(storeB, 'put');
    let cb: (id: string | null) => void = () => {};
    const qc = client();
    const p = startOfflineCache(
      qc,
      base(storeA, { openStore: async (id) => (id === 'u1' ? storeA : storeB), subscribeUser: (f) => ((cb = f), () => {}) }),
    );
    await vi.advanceTimersByTimeAsync(1600);
    await p;
    cb('u2');
    release();
    await vi.advanceTimersByTimeAsync(3000);
    expect(qc.getQueryData(['tasks', 'a-secret'])).toBeUndefined();
    expect(putB).not.toHaveBeenCalled();
  });

  it('restores only for the same company pick', async () => {
    const store = memoryOfflineStore();
    const a = client();
    const stop = startPersisting(a, store, BUSTER, () => 'c1');
    a.setQueryData(['tasks', 'x'], [1]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const other = client();
    expect(await restorePersisted(other, store, BUSTER, 'c2')).toBe(false);
    expect(other.getQueryData(['tasks', 'x'])).toBeUndefined();
    expect(await readSaved(store)).toBeUndefined();
    const b = client();
    const s2 = startPersisting(b, store, BUSTER, () => 'c1');
    b.setQueryData(['tasks', 'x'], [1]);
    await vi.advanceTimersByTimeAsync(2100);
    s2();
    const same = client();
    expect(await restorePersisted(same, store, BUSTER, 'c1')).toBe(true);
    expect(same.getQueryData(['tasks', 'x'])).toEqual([1]);
  });

  it('persisted roots live 24 h in the cache in installed mode only', async () => {
    const qc = client();
    const stop = await startOfflineCache(qc, base(memoryOfflineStore()));
    expect(qc.getQueryDefaults(['tasks', 1]).gcTime).toBe(24 * 3600_000);
    expect(qc.getQueryDefaults(['error-log']).gcTime).toBeUndefined();
    stop();
    const tab = client();
    (await startOfflineCache(tab, base(memoryOfflineStore(), { mode: () => 'tab' })))();
    expect(tab.getQueryDefaults(['tasks', 1]).gcTime).toBeUndefined();
  });

  it('keeps the company list, drops one-off previews, skips unchanged saves', async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const put = vi.spyOn(store, 'put');
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(['me', 'companies'], { companies: [] });
    qc.setQueryData(['me'], { id: 'u1' });
    qc.setQueryData(['meeting', 'm1'], {});
    qc.setQueryData(['meeting', 'm1', 'minutes-preview'], {});
    qc.setQueryData(['meeting', 'm1', 'client-preview'], {});
    qc.setQueryData(['meeting', 'm1', 'minutes-suggestions'], {});
    await vi.advanceTimersByTimeAsync(2100);
    const keys = (await readSaved(store))!.state.queries.map((q) => q.queryKey.join('/')).sort();
    expect(keys).toEqual(['me/companies', 'meeting/m1']);
    qc.getQueryCache()
      .find({ queryKey: ['me'] })
      ?.setState({ ...qc.getQueryCache().find({ queryKey: ['me'] })!.state });
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('Task 14: who and which company the copy is restored for', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const base = (store: OfflineStore, over: Partial<OfflineCacheDeps> = {}): OfflineCacheDeps => ({
    mode: () => 'installed',
    readUserId: () => 'u1',
    subscribeUser: () => () => {},
    openStore: async () => store,
    buster: BUSTER,
    ...over,
  });
  /** A store holding u1's copy saved for company c1, whose read waits until released. */
  async function slowStore() {
    const store = memoryOfflineStore();
    const seed = client();
    const s = startPersisting(seed, store, BUSTER, () => 'c1');
    seed.setQueryData(['tasks', 'c1-only'], [1]);
    await vi.advanceTimersByTimeAsync(2100);
    s();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const realGet = store.get.bind(store);
    store.get = (async (n: never, k: string) => {
      await gate;
      return realGet(n, k);
    }) as OfflineStore['get'];
    return { store, release };
  }

  it('a company pick changed during the read never hydrates the old company', async () => {
    const { store, release } = await slowStore();
    let pick: string | null = 'c1';
    const qc = client();
    const p = startOfflineCache(qc, base(store, { companyPick: () => pick, restoreWaitMs: 10 }));
    await vi.advanceTimersByTimeAsync(20);
    pick = 'c2';
    release();
    await vi.advanceTimersByTimeAsync(50);
    (await p)();
    expect(qc.getQueryData(['tasks', 'c1-only'])).toBeUndefined();
  });

  it('stillValid: another person signed in during the read (no sign-in event here) never hydrates', async () => {
    const { store, release } = await slowStore();
    let who = 'u1';
    const qc = client();
    const p = startOfflineCache(qc, base(store, { readUserId: () => who, companyPick: () => 'c1', restoreWaitMs: 10 }));
    await vi.advanceTimersByTimeAsync(20);
    who = 'u2';
    release();
    await vi.advanceTimersByTimeAsync(50);
    (await p)();
    expect(qc.getQueryData(['tasks', 'c1-only'])).toBeUndefined();
  });

  it('the company pick is read for the person being restored (not whoever the picker last loaded)', async () => {
    const { store, release } = await slowStore();
    release();
    const asked: (string | undefined)[] = [];
    const qc = client();
    const stop = await startOfflineCache(qc, base(store, { companyPick: (id?: string) => (asked.push(id), id === 'u1' ? 'c1' : null) }));
    expect(asked).toContain('u1');
    expect(qc.getQueryData(['tasks', 'c1-only'])).toEqual([1]);
    stop();
  });

  it('mayRestore false: nothing restored and nothing saved over the copy', async () => {
    const { store, release } = await slowStore();
    release();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store, { companyPick: () => 'c1', mayRestore: async () => false }));
    expect(qc.getQueryData(['tasks', 'c1-only'])).toBeUndefined();
    qc.setQueryData(['tasks', 'other'], [2]);
    await vi.advanceTimersByTimeAsync(3000);
    const keys = (await readSaved(store))!.state.queries.map((q) => q.queryKey.join('/'));
    expect(keys).toEqual(['tasks/c1-only']);
    stop();
  });
});

describe('Task 18 (Android): an app opened with no connection', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const base = (store: OfflineStore, over: Partial<OfflineCacheDeps> = {}): OfflineCacheDeps => ({
    mode: () => 'installed',
    readUserId: () => 'u1',
    subscribeUser: () => () => {},
    openStore: async () => store,
    buster: BUSTER,
    ...over,
  });
  const noConnection = async (): Promise<never> => {
    throw new TypeError('Failed to fetch');
  };
  const savedKeys = async (store: OfflineStore) => ((await readSaved(store))?.state.queries ?? []).map((q) => JSON.stringify(q.queryKey));

  it('bug 1: a refetch that fails for want of a connection keeps the kept data on screen (not an error) and in the copy', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store));
    qc.setQueryData(['my-tasks'], [{ id: 't1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    expect(await savedKeys(store)).toContain('["my-tasks"]');
    // The page asks again (stale), with no connection.
    await qc.prefetchQuery({ queryKey: ['my-tasks'], queryFn: noConnection, staleTime: 0 });
    expect(qc.getQueryState(['my-tasks'])?.status).toBe('success');
    expect(qc.getQueryData(['my-tasks'])).toEqual([{ id: 't1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    expect(await savedKeys(store)).toContain('["my-tasks"]');
    stop();
  });

  it('bug 1: a query that failed with data still in memory (a server error) stays in the copy', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store));
    qc.setQueryData(['projects'], [{ id: 'p1' }]);
    await qc.prefetchQuery({ queryKey: ['projects'], queryFn: async () => Promise.reject(new ApiError(500, 'INTERNAL', 'boom')), staleTime: 0 });
    // The server answered: the page may say so; the kept data is still kept.
    expect(qc.getQueryState(['projects'])?.status).toBe('error');
    await vi.advanceTimersByTimeAsync(2100);
    const saved = (await readSaved(store))!.state.queries as Array<{ queryKey: unknown[]; state: { status: string; data: unknown } }>;
    const projects = saved.find((q) => JSON.stringify(q.queryKey) === '["projects"]');
    expect(projects?.state).toMatchObject({ status: 'success', data: [{ id: 'p1' }] });
    stop();
  });

  it('bug 2: back online, a page part that failed offline (nothing kept) asks again by itself', async () => {
    const qc = client();
    const stop = await startOfflineCache(qc, base(memoryOfflineStore()));
    const queryFn = vi.fn(noConnection);
    const obs = new QueryObserver(qc, { queryKey: ['dashboard-priorities'], queryFn });
    const unsub = obs.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(10);
    expect(qc.getQueryState(['dashboard-priorities'])?.status).toBe('error');
    const calls = queryFn.mock.calls.length;
    queryFn.mockImplementation(async () => [{ id: 'x' }] as never);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(queryFn.mock.calls.length).toBeGreaterThan(calls);
    expect(qc.getQueryState(['dashboard-priorities'])?.status).toBe('success');
    unsub();
    stop();
  });
});

describe('Task 18 review fixes', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const base = (store: OfflineStore): OfflineCacheDeps => ({
    mode: () => 'installed',
    readUserId: () => 'u1',
    subscribeUser: () => () => {},
    openStore: async () => store,
    buster: BUSTER,
  });
  const savedKeys = async (store: OfflineStore) => ((await readSaved(store))?.state.queries ?? []).map((q) => JSON.stringify(q.queryKey));
  const refused = (status: number) => async (): Promise<never> => {
    throw new ApiError(status, status === 403 ? 'FORBIDDEN' : 'NOT_FOUND', 'refused');
  };

  it('1: data the server now refuses (403) is neither saved nor kept in memory', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store));
    qc.setQueryData(['projects'], [{ id: 'p1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    expect(await savedKeys(store)).toContain('["projects"]');
    await qc.prefetchQuery({ queryKey: ['projects'], queryFn: refused(403), staleTime: 0 });
    expect(qc.getQueryData(['projects'])).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20_100); // at most every 20 s (final review I6)
    expect(await savedKeys(store)).not.toContain('["projects"]');
    stop();
  });

  it('1: a task that is now gone (404) is not saved', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store));
    qc.setQueryData(['task', 't1'], { id: 't1' });
    await vi.advanceTimersByTimeAsync(2100);
    await qc.prefetchQuery({ queryKey: ['task', 't1'], queryFn: refused(404), staleTime: 0 });
    await vi.advanceTimersByTimeAsync(20_100);
    expect(await savedKeys(store)).not.toContain('["task","t1"]');
    expect(qc.getQueryData(['task', 't1'])).toBeUndefined();
    stop();
  });

  it('1: a 500 with data still in memory and a connection failure are both still saved', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store));
    qc.setQueryData(['projects'], [{ id: 'p1' }]);
    qc.setQueryData(['my-tasks'], [{ id: 't1' }]);
    await qc.prefetchQuery({ queryKey: ['projects'], queryFn: async () => Promise.reject(new ApiError(500, 'INTERNAL', 'boom')), staleTime: 0 });
    await qc.prefetchQuery({ queryKey: ['my-tasks'], queryFn: async () => Promise.reject(new TypeError('Failed to fetch')), staleTime: 0 });
    await vi.advanceTimersByTimeAsync(2100);
    expect(await savedKeys(store)).toEqual(expect.arrayContaining(['["projects"]', '["my-tasks"]']));
    stop();
  });

  it('2: a plain Error (a parse failure, a bug) with the browser online stays an error', async () => {
    const qc = client();
    const stop = await startOfflineCache(qc, base(memoryOfflineStore()));
    qc.setQueryData(['my-tasks'], [{ id: 't1' }]);
    await qc.prefetchQuery({ queryKey: ['my-tasks'], queryFn: async () => Promise.reject(new Error('Unexpected token < in JSON')), staleTime: 0 });
    expect(qc.getQueryState(['my-tasks'])?.status).toBe('error');
    stop();
  });

  it('3: back online, the data kept without a connection is asked again', async () => {
    const qc = client();
    const stop = await startOfflineCache(qc, base(memoryOfflineStore()));
    qc.setQueryData(['my-tasks'], [{ id: 'old' }]);
    const queryFn = vi.fn(async (): Promise<unknown> => Promise.reject(new TypeError('Failed to fetch')));
    const obs = new QueryObserver(qc, { queryKey: ['my-tasks'], queryFn, staleTime: 0 });
    const unsub = obs.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(10);
    expect(qc.getQueryState(['my-tasks'])?.status).toBe('success');
    expect(qc.getQueryData(['my-tasks'])).toEqual([{ id: 'old' }]);
    queryFn.mockImplementation(async () => [{ id: 'new' }]);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(qc.getQueryData(['my-tasks'])).toEqual([{ id: 'new' }]);
    unsub();
    stop();
  });
});

describe('Task 18 review, follow-ups', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const base = (store: OfflineStore): OfflineCacheDeps => ({
    mode: () => 'installed',
    readUserId: () => 'u1',
    subscribeUser: () => () => {},
    openStore: async () => store,
    buster: BUSTER,
  });
  const savedKeys = async (store: OfflineStore) => ((await readSaved(store))?.state.queries ?? []).map((q) => JSON.stringify(q.queryKey));

  it('408 and 429 are not refusals: the data is kept and saved (as a 5xx)', async () => {
    const store = memoryOfflineStore();
    const qc = client();
    const stop = await startOfflineCache(qc, base(store));
    qc.setQueryData(['projects'], [{ id: 'p1' }]);
    qc.setQueryData(['my-tasks'], [{ id: 't1' }]);
    await qc.prefetchQuery({ queryKey: ['projects'], queryFn: async () => Promise.reject(new ApiError(408, 'TIMEOUT', 'slow')), staleTime: 0 });
    await qc.prefetchQuery({ queryKey: ['my-tasks'], queryFn: async () => Promise.reject(new ApiError(429, 'RATE_LIMITED', 'busy')), staleTime: 0 });
    await vi.advanceTimersByTimeAsync(2100);
    expect(await savedKeys(store)).toEqual(expect.arrayContaining(['["projects"]', '["my-tasks"]']));
    stop();
  });

  it('a 403 on a query the copy never saves keeps its old data next to the error, as before', async () => {
    const qc = client();
    const stop = await startOfflineCache(qc, base(memoryOfflineStore()));
    qc.setQueryData(['error-log'], [{ id: 'e1' }]);
    await qc.prefetchQuery({ queryKey: ['error-log'], queryFn: async () => Promise.reject(new ApiError(403, 'FORBIDDEN', 'no')), staleTime: 0 });
    expect(qc.getQueryState(['error-log'])?.status).toBe('error');
    expect(qc.getQueryData(['error-log'])).toEqual([{ id: 'e1' }]);
    stop();
  });
});

// Final review (I6): the cost of saving the copy on a big account (e.g. an admin with ~2,000 tasks).
describe('final review I6: saving the copy costs less', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('saved at most every 20 s (the first change after a quiet spell still within 2 s)', async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const put = vi.spyOn(store, 'put');
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(['tasks', 1], 1);
    await vi.advanceTimersByTimeAsync(2100);
    expect(put).toHaveBeenCalledTimes(1);
    qc.setQueryData(['tasks', 2], 2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(put).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(put).toHaveBeenCalledTimes(2);
    stop();
  });

  it('a change waiting to be saved is saved at once when the page is hidden or closed', async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const put = vi.spyOn(store, 'put');
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
    const stop = startPersisting(qc, store, BUSTER, () => null, { win, doc });
    qc.setQueryData(['tasks', 1], 1);
    await vi.advanceTimersByTimeAsync(2100);
    qc.setQueryData(['tasks', 2], 2);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(put).toHaveBeenCalledTimes(2);
    qc.setQueryData(['tasks', 3], 3);
    win.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    expect(put).toHaveBeenCalledTimes(3);
    // Nothing waiting: no extra write.
    win.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    expect(put).toHaveBeenCalledTimes(3);
    stop();
  });

  it('the copy just restored is not written back unchanged: the first real change still saves within 2 s', async () => {
    const store = memoryOfflineStore();
    const seed = client();
    const s = startPersisting(seed, store, BUSTER);
    seed.setQueryData(['tasks', 'all'], [{ id: 't1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    s();
    const qc = client();
    const put = vi.spyOn(store, 'put');
    let sig: string | undefined;
    expect(await restorePersisted(qc, store, BUSTER, null, () => true, (x) => (sig = x))).toBe(true);
    const stop = startPersisting(qc, store, BUSTER, () => null, { savedSig: sig });
    qc.setQueryData(['projects'], [{ id: 'p0' }]);
    qc.removeQueries({ queryKey: ['projects'] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(put).not.toHaveBeenCalled();
    qc.setQueryData(['projects'], [{ id: 'p1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    expect(put).toHaveBeenCalledTimes(1);
    stop();
  });
  it('a finished sync is saved at once (saveOfflineCopyNow), inside the 20 s spacing too', async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const put = vi.spyOn(store, 'put');
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(['tasks', 1], 1);
    await vi.advanceTimersByTimeAsync(2100);
    expect(put).toHaveBeenCalledTimes(1);
    qc.setQueryData(['tasks', 2], 2);
    saveOfflineCopyNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(put).toHaveBeenCalledTimes(2);
    stop();
    saveOfflineCopyNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(put).toHaveBeenCalledTimes(2);
  });
  it('chat is not saved', async () => {
    expect(PERSISTED_KEY_ROOTS).not.toContain('chat');
    const qc = client();
    const store = memoryOfflineStore();
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(['chat', 'rooms'], [{ id: 'r1' }]);
    qc.setQueryData(['tasks', 'all'], [{ id: 't1' }]);
    await vi.advanceTimersByTimeAsync(2100);
    expect((await readSaved(store))!.state.queries.map((q) => q.queryKey[0])).toEqual(['tasks']);
    stop();
  });

  it('over the size limit: the least important parts are left out, and that is reported once', async () => {
    const reported = vi.spyOn(errorReporting, 'reportPageError').mockImplementation(() => {});
    const qc = client();
    const store = memoryOfflineStore();
    const stop = startPersisting(qc, store, BUSTER, () => null, { maxBytes: 2_000 });
    qc.setQueryData(['tasks', 'all'], Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, title: 'Pump check' })));
    qc.setQueryData(['task-activity', 't1'], 'x'.repeat(4_000));
    qc.setQueryData(['notifications'], 'y'.repeat(2_000));
    await vi.advanceTimersByTimeAsync(2100);
    expect((await readSaved(store))!.state.queries.map((q) => q.queryKey[0])).toEqual(['tasks']);
    qc.setQueryData(['notifications'], 'z'.repeat(2_000));
    await vi.advanceTimersByTimeAsync(21_000);
    expect(reported).toHaveBeenCalledTimes(1);
    stop();
  });
});
