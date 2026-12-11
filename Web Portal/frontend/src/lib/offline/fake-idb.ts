// A tiny hand-written IDBFactory, just enough for db.ts (open/upgrade, transactions, get/put/delete/getAll/clear,
// deleteDatabase). Tests only; not shipped.
type Rec = Map<string, unknown>;
interface Fdb { version: number; stores: Map<string, Rec> }

function later(fn: () => void): void {
  queueMicrotask(fn);
}

function request<T>(run: () => T, tx?: { pending: number; done: () => void }): IDBRequest<T> {
  const r: Record<string, unknown> = { result: undefined, error: null };
  if (tx) tx.pending++;
  later(() => {
    try {
      r.result = run();
      (r.onsuccess as (() => void) | undefined)?.();
    } catch (e) {
      r.error = e;
      (r.onerror as (() => void) | undefined)?.();
    }
    if (tx && --tx.pending === 0) later(tx.done);
  });
  return r as unknown as IDBRequest<T>;
}

export function fakeIdb(opts: { failOpen?: boolean } = {}): IDBFactory {
  const dbs = new Map<string, Fdb>();
  return {
    open(name: string, version = 1) {
      const req: Record<string, unknown> = { result: undefined, error: null };
      later(() => {
        if (opts.failOpen) {
          req.error = new Error('blocked');
          (req.onerror as (() => void) | undefined)?.();
          return;
        }
        let d = dbs.get(name);
        const fresh = !d;
        if (!d) {
          d = { version, stores: new Map() };
          dbs.set(name, d);
        }
        const data = d;
        const handle = {
          objectStoreNames: { contains: (n: string) => data.stores.has(n) },
          createObjectStore: (n: string) => {
            data.stores.set(n, new Map());
          },
          close: () => {},
          transaction(names: string | string[]) {
            const tx: Record<string, unknown> & { pending: number; done: () => void } = {
              pending: 0,
              done: () => (tx.oncomplete as (() => void) | undefined)?.(),
              error: null,
              objectStore(n: string) {
                const s = data.stores.get(n);
                if (!s) throw new Error('NotFoundError');
                return {
                  get: (k: string) => request(() => s.get(k), tx),
                  put: (v: unknown, k: string) => request(() => void s.set(k, v), tx),
                  delete: (k: string) => request(() => void s.delete(k), tx),
                  getAll: () => request(() => [...s.values()], tx),
                  clear: () => request(() => void s.clear(), tx),
                };
              },
            };
            void names;
            // a transaction with no requests still completes
            later(() => {
              if (tx.pending === 0) later(tx.done);
            });
            return tx as unknown as IDBTransaction;
          },
        };
        req.result = handle;
        if (fresh) (req.onupgradeneeded as (() => void) | undefined)?.();
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
    deleteDatabase(name: string) {
      return request(() => void dbs.delete(name)) as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}
