// A tiny hand-written IDBFactory (tests only), just enough for lib/offline/db.ts: open/upgrade, transactions,
// get/put/delete/getAll/clear, and deleteDatabase that behaves like a browser: it fires versionchange on open
// connections, fires blocked if any stay open, and only completes once they have all closed.
type Rec = Map<string, unknown>;
interface Conn { onversionchange?: () => void; closed: boolean }
interface Fdb { stores: Map<string, Rec>; conns: Set<Conn>; onClosed: Array<() => void> }

const later = (fn: () => void): void => queueMicrotask(fn);
type Fn = (() => void) | undefined;

function request<T>(run: () => T, tx?: { pending: number; done: () => void }): IDBRequest<T> {
  const r: Record<string, unknown> = { result: undefined, error: null };
  if (tx) tx.pending++;
  later(() => {
    try {
      r.result = run();
      (r.onsuccess as Fn)?.();
    } catch (e) {
      r.error = e;
      (r.onerror as Fn)?.();
    }
    if (tx && --tx.pending === 0) later(tx.done);
  });
  return r as unknown as IDBRequest<T>;
}

export function fakeIdb(opts: { failOpen?: boolean } = {}): IDBFactory {
  const dbs = new Map<string, Fdb>();
  return {
    open(name: string) {
      const req: Record<string, unknown> = { result: undefined, error: null };
      later(() => {
        if (opts.failOpen) {
          req.error = new Error('blocked');
          (req.onerror as Fn)?.();
          return;
        }
        let data = dbs.get(name);
        const fresh = !data;
        if (!data) {
          data = { stores: new Map(), conns: new Set(), onClosed: [] };
          dbs.set(name, data);
        }
        const d = data;
        const conn: Conn = { closed: false };
        d.conns.add(conn);
        const handle = {
          objectStoreNames: { contains: (n: string) => d.stores.has(n) },
          createObjectStore: (n: string) => void d.stores.set(n, new Map()),
          set onversionchange(fn: Fn) {
            conn.onversionchange = fn;
          },
          get onversionchange() {
            return conn.onversionchange;
          },
          close: () => {
            conn.closed = true;
            d.conns.delete(conn);
            for (const f of d.onClosed.splice(0)) f();
          },
          transaction() {
            const tx: Record<string, unknown> & { pending: number; done: () => void } = {
              pending: 0,
              done: () => (tx.oncomplete as Fn)?.(),
              error: null,
              objectStore(n: string) {
                const s = d.stores.get(n);
                if (!s) throw new Error('NotFoundError');
                return {
                  get: (k: string) => request(() => (s.has(k) ? structuredClone(s.get(k)) : undefined), tx),
                  put: (v: unknown, k: string) => request(() => void s.set(k, structuredClone(v)), tx),
                  delete: (k: string) => request(() => void s.delete(k), tx),
                  getAll: () =>
                    request(() => [...s.keys()].sort().map((k) => structuredClone(s.get(k))), tx),
                  clear: () => request(() => void s.clear(), tx),
                };
              },
            };
            later(() => {
              if (tx.pending === 0) later(tx.done);
            });
            return tx as unknown as IDBTransaction;
          },
        };
        req.result = handle;
        if (fresh) (req.onupgradeneeded as Fn)?.();
        (req.onsuccess as Fn)?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
    deleteDatabase(name: string) {
      const req: Record<string, unknown> = { result: undefined, error: null };
      later(() => {
        const d = dbs.get(name);
        const finish = () => {
          dbs.delete(name);
          (req.onsuccess as Fn)?.();
        };
        if (!d || d.conns.size === 0) return finish();
        for (const c of [...d.conns]) c.onversionchange?.();
        if (d.conns.size === 0) return finish();
        (req.onblocked as Fn)?.();
        const wait = () => (d.conns.size === 0 ? finish() : void d.onClosed.push(wait));
        d.onClosed.push(wait);
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}
