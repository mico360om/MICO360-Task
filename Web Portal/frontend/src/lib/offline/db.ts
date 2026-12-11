/** Per-person offline store (IndexedDB). One database per user, wiped on sign-out. Never throws on open: null = online-only. */
export type StoreName = 'queries' | 'outbox' | 'blobs' | 'meta';
export const STORE_NAMES: StoreName[] = ['queries', 'outbox', 'blobs', 'meta'];

export interface OfflineStore {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  del(store: StoreName, key: string): Promise<void>;
  all<T>(store: StoreName): Promise<T[]>;
  clear(store: StoreName): Promise<void>;
  drop(): Promise<void>;
}

const INDEX_DB = 'mico360-offline-index';
const userDbName = (userId: string) => `mico360-offline:${userId}`;

function wrap<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function open(idb: IDBFactory, name: string, stores: readonly string[]): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = idb.open(name, 1);
    r.onupgradeneeded = () => {
      for (const s of stores) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    (r as IDBOpenDBRequest).onblocked = () => rej(new Error('blocked'));
  });
}

/** Run one request in its own transaction and wait for the transaction to finish. */
function run<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, make: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, mode);
    const req = make(tx.objectStore(store));
    tx.oncomplete = () => res(req.result);
    tx.onerror = () => rej(tx.error ?? req.error);
    tx.onabort = () => rej(tx.error ?? new Error('aborted'));
  });
}

function defaultIdb(): IDBFactory | undefined {
  try {
    return typeof indexedDB === 'undefined' ? undefined : indexedDB;
  } catch {
    return undefined;
  }
}

export async function openOfflineStore(userId: string, idb: IDBFactory | undefined = defaultIdb()): Promise<OfflineStore | null> {
  try {
    if (!idb || !userId) return null;
    const db = await open(idb, userDbName(userId), STORE_NAMES);
    // remember that this person has a store, so sign-out / another sign-in can wipe it
    try {
      const index = await open(idb, INDEX_DB, ['users']);
      await run(index, 'users', 'readwrite', (s) => s.put(userId, userId));
      index.close();
    } catch {
      /* index is best-effort */
    }
    return {
      get: <T>(s: StoreName, k: string) => run<T | undefined>(db, s, 'readonly', (o) => o.get(k)),
      put: async (s, k, v) => void (await run(db, s, 'readwrite', (o) => o.put(v, k))),
      del: async (s, k) => void (await run(db, s, 'readwrite', (o) => o.delete(k))),
      all: <T>(s: StoreName) => run<T[]>(db, s, 'readonly', (o) => o.getAll()),
      clear: async (s) => void (await run(db, s, 'readwrite', (o) => o.clear())),
      drop: async () => {
        db.close();
        await wrap(idb.deleteDatabase(userDbName(userId)));
        await removeFromIndex(idb, userId);
      },
    };
  } catch {
    return null;
  }
}

async function removeFromIndex(idb: IDBFactory, userId: string): Promise<void> {
  try {
    const index = await open(idb, INDEX_DB, ['users']);
    await run(index, 'users', 'readwrite', (s) => s.delete(userId));
    index.close();
  } catch {
    /* ignore */
  }
}

export async function listOfflineUsers(idb: IDBFactory | undefined = defaultIdb()): Promise<string[]> {
  try {
    if (!idb) return [];
    const index = await open(idb, INDEX_DB, ['users']);
    const ids = await run<string[]>(index, 'users', 'readonly', (s) => s.getAll());
    index.close();
    return ids;
  } catch {
    return [];
  }
}

export async function dropOfflineUser(userId: string, idb: IDBFactory | undefined = defaultIdb()): Promise<void> {
  try {
    if (!idb) return;
    await wrap(idb.deleteDatabase(userDbName(userId)));
    await removeFromIndex(idb, userId);
  } catch {
    /* nothing to wipe */
  }
}

export function memoryOfflineStore(): OfflineStore {
  const data = new Map<StoreName, Map<string, unknown>>(STORE_NAMES.map((n) => [n, new Map()]));
  return {
    get: async <T>(s: StoreName, k: string) => data.get(s)!.get(k) as T | undefined,
    put: async (s, k, v) => void data.get(s)!.set(k, v),
    del: async (s, k) => void data.get(s)!.delete(k),
    all: async <T>(s: StoreName) => [...data.get(s)!.values()] as T[],
    clear: async (s) => void data.get(s)!.clear(),
    drop: async () => {
      for (const m of data.values()) m.clear();
    },
  };
}
