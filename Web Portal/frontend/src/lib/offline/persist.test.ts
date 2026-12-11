import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { memoryOfflineStore, type OfflineStore } from "./db";
import {
  ADMIN_ONLY_ROOTS,
  PERSISTED_KEY_ROOTS,
  restorePersisted,
  startOfflineCache,
  startPersisting,
  type OfflineCacheDeps,
} from "./persist";

const BUSTER = "9.9.9:1";

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

async function readSaved(store: OfflineStore) {
  return store.get<{
    buster: string;
    state: { queries: { queryKey: unknown[] }[] };
  }>("queries", "cache");
}

describe("offline query persistence", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("allow-listed queries saved, admin ones not", async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(["tasks", "list"], [{ id: "t1" }]);
    qc.setQueryData(["my-tasks"], [{ id: "t2" }]);
    qc.setQueryData(["dashboard-priorities"], { rows: [] });
    qc.setQueryData(["error-log"], [{ id: "e1" }]);
    qc.setQueryData(["audit", 1], []);
    qc.setQueryData(["users"], [{ id: "u1" }]);
    qc.setQueryData(["system-settings"], {});
    await vi.advanceTimersByTimeAsync(2100);
    const saved = await readSaved(store);
    expect(saved?.buster).toBe(BUSTER);
    const roots = saved!.state.queries.map((q) => q.queryKey[0]).sort();
    expect(roots).toEqual(["dashboard-priorities", "my-tasks", "tasks"]);
    stop();
  });

  it("the allow-list never contains an admin-only root", () => {
    for (const r of ADMIN_ONLY_ROOTS)
      expect(PERSISTED_KEY_ROOTS).not.toContain(r);
    for (const r of [
      "error-log",
      "audit",
      "system-settings",
      "backups",
      "users",
      "ai-config",
      "app-config",
    ]) {
      expect(ADMIN_ONLY_ROOTS).toContain(r);
    }
  });

  it("writes are throttled and only successful data is saved", async () => {
    const qc = client();
    const store = memoryOfflineStore();
    const put = vi.spyOn(store, "put");
    const stop = startPersisting(qc, store, BUSTER);
    qc.setQueryData(["tasks", 1], 1);
    qc.setQueryData(["tasks", 2], 2);
    qc.setQueryData(["tasks", 3], 3);
    await vi.advanceTimersByTimeAsync(500);
    expect(put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1700);
    expect(put).toHaveBeenCalledTimes(1);
    stop();
    qc.setQueryData(["tasks", 4], 4);
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("restore fills cache", async () => {
    const store = memoryOfflineStore();
    const a = client();
    const stop = startPersisting(a, store, BUSTER);
    a.setQueryData(["meetings", "list"], [{ id: "m1" }]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const b = client();
    expect(await restorePersisted(b, store, BUSTER)).toBe(true);
    expect(b.getQueryData(["meetings", "list"])).toEqual([{ id: "m1" }]);
  });

  it("new release drops old copy", async () => {
    const store = memoryOfflineStore();
    const a = client();
    const stop = startPersisting(a, store, "1.0.0:1");
    a.setQueryData(["tasks", "x"], [1]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const b = client();
    expect(await restorePersisted(b, store, "1.1.0:1")).toBe(false);
    expect(b.getQueryData(["tasks", "x"])).toBeUndefined();
    expect(await readSaved(store)).toBeUndefined();
  });
});

describe("startOfflineCache wiring", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function deps(
    over: Partial<OfflineCacheDeps> & { store: OfflineStore },
  ): OfflineCacheDeps {
    return {
      mode: () => "installed",
      readUserId: () => "u1",
      subscribeUser: () => () => {},
      openStore: async () => over.store,
      buster: BUSTER,
      ...over,
    };
  }

  it("tab mode writes nothing", async () => {
    const store = memoryOfflineStore();
    const openStore = vi.fn(async () => store);
    const put = vi.spyOn(store, "put");
    const qc = client();
    const stop = await startOfflineCache(
      qc,
      deps({ store, mode: () => "tab", openStore }),
    );
    qc.setQueryData(["tasks", 1], 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(openStore).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(qc.getQueryDefaults(["tasks"]).networkMode).toBeUndefined();
    stop();
  });

  it("installed mode restores, saves, and offlineFirst applies to persisted roots", async () => {
    const store = memoryOfflineStore();
    const first = client();
    let stop = await startOfflineCache(first, deps({ store }));
    first.setQueryData(["projects", "list"], [{ id: "p1" }]);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    const second = client();
    stop = await startOfflineCache(second, deps({ store }));
    expect(second.getQueryData(["projects", "list"])).toEqual([{ id: "p1" }]);
    expect(second.getQueryDefaults(["projects", "list"]).networkMode).toBe(
      "offlineFirst",
    );
    expect(second.getQueryDefaults(["error-log"]).networkMode).toBeUndefined();
    stop();
  });

  it("a slow store does not hold the first render for more than the cap", async () => {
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

  it("restores after sign-in when nobody is known at start, and stops when they sign out", async () => {
    const store = memoryOfflineStore();
    await store.put("queries", "cache", {
      buster: BUSTER,
      savedAt: 1,
      state: {
        mutations: [],
        queries: [
          {
            queryKey: ["tasks", "late"],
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
              status: "success",
              fetchStatus: "idle",
            },
          },
        ],
      },
    });
    let cb: (id: string | null) => void = () => {};
    const qc = client();
    const stop = await startOfflineCache(
      qc,
      deps({
        store,
        readUserId: () => null,
        subscribeUser: (f) => ((cb = f), () => {}),
      }),
    );
    expect(qc.getQueryData(["tasks", "late"])).toBeUndefined();
    cb("u1");
    await vi.advanceTimersByTimeAsync(10);
    expect(qc.getQueryData(["tasks", "late"])).toEqual([7]);
    const put = vi.spyOn(store, "put");
    cb(null);
    qc.setQueryData(["tasks", "after"], 1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).not.toHaveBeenCalled();
    stop();
  });
});
