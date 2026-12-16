import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { Prisma, PrismaClient } from '@prisma/client';
import { createPool, type Pool, type PoolConnection } from 'mariadb';

/**
 * Prisma 7 — the server talks to the database through a driver adapter: @prisma/adapter-mariadb (the `mariadb`
 * Node.js driver), which works with both MariaDB (the live site, 11.8) and MySQL 8. DATABASE_URL keeps its form
 * (mysql://user:password@host:port/database?…); this turns it into the driver's settings:
 *
 * - connection_limit → the pool's size (the driver's default is 10; lib/db-pool adds 10 to the server's URL);
 * - pool_timeout (s) → the longest wait for a free connection (Prisma 5/6's default: 10 s);
 * - connect_timeout (s) → the longest wait to open a connection (Prisma 5/6's default: 5 s);
 * - socket → a Unix socket path instead of host and port;
 * - sslaccept / sslmode → TLS: `strict` (or verify-*) checks the server's certificate, any other value uses TLS
 *   without checking it (Prisma 5/6's default when TLS was asked for); none → no TLS, as before;
 * - allowPublicKeyRetrieval=true → MySQL 8's caching_sha2_password over a plain connection (off unless asked).
 *
 * 1.39: a database that can't be reached is said within CONNECT_FAIL_MS (guardedPool), not after the pool's whole
 * wait; a pool that is up but busy still waits up to pool_timeout for a free connection.
 *
 * The URL is read, never printed or logged. Without one, the client is made but every call fails with a plain
 * "DATABASE_URL is not set" (Prisma 5 said the same at its first call).
 */
type PoolConfig = Exclude<ConstructorParameters<typeof PrismaMariaDb>[0], string | { getConnection: unknown }>;

const seconds = (params: URLSearchParams, key: string): number | undefined => {
  if (!params.has(key)) return undefined;
  const n = Number(params.get(key));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** The `mariadb` driver's pool settings for a DATABASE_URL. */
export function mariadbConfig(url: string): PoolConfig {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error('DATABASE_URL is not a valid address (expected mysql://user:password@host:port/database).');
  }
  if (u.protocol !== 'mysql:' && u.protocol !== 'mariadb:') throw new Error('DATABASE_URL must start with mysql:// (MySQL 8 or MariaDB).');
  const q = u.searchParams;
  const limit = Number(q.get('connection_limit'));
  const socket = q.get('socket');
  const sslaccept = (q.get('sslaccept') ?? q.get('sslmode') ?? '').toLowerCase();
  const config: PoolConfig = {
    ...(socket ? { socketPath: socket } : { host: decodeURIComponent(u.hostname) || 'localhost', port: u.port ? Number(u.port) : 3306 }),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || undefined,
    connectionLimit: Number.isInteger(limit) && limit > 0 ? limit : 10,
    acquireTimeout: (seconds(q, 'pool_timeout') ?? 10) * 1000,
    connectTimeout: (seconds(q, 'connect_timeout') ?? 5) * 1000,
  };
  // A connect that fails is retried for this long before the pool says so (its default: the whole pool_timeout).
  config.initializationTimeout = Math.min(config.connectTimeout ?? CONNECT_FAIL_MS, CONNECT_FAIL_MS - 500);
  // Connections are opened when needed, as Prisma 5/6 did (the driver's default opens connection_limit at once).
  config.minimumIdle = 0;
  // 1.41.1 Every connection (and every reset of one) says its character set and collation itself: the tables'
  // utf8mb4_unicode_ci. Prisma 7 sends `col LIKE CONCAT(?, '%')` as a prepared statement; on MariaDB its text
  // parameter takes the collation of character_set_client and the '%' literal takes collation_connection, so a
  // connection that starts with the two different (MariaDB 12.3 on the live site) failed every LIKE with a value
  // ("Illegal mix of collations … (utf8mb4_bin,NONE) for operation 'like'"). SET NAMES sets client, connection
  // and results together, on MySQL 8 and MariaDB alike (tests/integration/connection-collation).
  config.initSql = SESSION_CHARSET_SQL;
  if (sslaccept && sslaccept !== 'disable' && sslaccept !== 'disabled') {
    config.ssl = { rejectUnauthorized: sslaccept === 'strict' || sslaccept.startsWith('verify') };
  }
  if (q.get('allowPublicKeyRetrieval') === 'true') config.allowPublicKeyRetrieval = true;
  return config;
}

/** Run on every new connection: one character set and collation for the session (the tables' own). */
export const SESSION_CHARSET_SQL = 'SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci';

/** The longest a request waits when the database can't be reached (1.39 battery: v1.38.0 answered at once). */
export const CONNECT_FAIL_MS = 2500;

/** The driver's "no connection from the pool" (45028), with the connect's own failure as its cause (lib/driver-error). */
function cantConnect(cause: unknown): Error {
  const message = 'pool failed to retrieve a connection from pool (the database could not be reached)';
  return Object.assign(new Error(message), { errno: 45028, code: 'ER_GET_CONNECTION_TIMEOUT', sqlState: 'HY000', sqlMessage: message, fatal: false, cause });
}

/**
 * The `mariadb` pool, for the adapter, with one change: while the database can't be reached (the pool's connects
 * fail and it has no connection open), a request fails after at most CONNECT_FAIL_MS instead of waiting the whole
 * acquireTimeout — at once while the last connect failed and none has worked since. A busy pool (connections open, all in use) waits as before. Queries take a connection and give it
 * back, so nothing runs after its caller was told it failed; a connection that arrives late is given straight back.
 */
export function guardedPool(pool: Pool, failMs = CONNECT_FAIL_MS): Pool {
  const events = pool as unknown as NodeJS.EventEmitter;
  // One listener per waiting request (removed when it is answered): as many as the pool has waiting.
  events.setMaxListeners(0);
  let failure: { error: unknown; at: number } | null = null;
  events.on('error', (err: Error & { cause?: unknown }) => {
    failure = { error: err.cause ?? err, at: Date.now() };
  });
  events.on('connection', () => {
    failure = null;
  });
  const unreachable = () => failure !== null && pool.totalConnections() === 0;

  const getConnection = (): Promise<PoolConnection> =>
    new Promise<PoolConnection>((resolve, reject) => {
      let settled = false;
      const stop = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        events.off('error', onPoolError);
        reject(cantConnect(error));
      };
      const onPoolError = (err: Error & { cause?: unknown }) => {
        if (pool.totalConnections() === 0) stop(err.cause ?? err);
      };
      const timer = setTimeout(() => {
        if (unreachable()) stop(failure!.error);
      }, failMs);
      timer.unref?.();
      events.on('error', onPoolError);
      // The request always goes to the pool, even when it is answered at once below: a waiting request is what
      // makes the pool try to connect again, so it finds the database as soon as it is back.
      const asked = pool.getConnection();
      if (unreachable()) stop(failure!.error);
      asked.then(
        (conn) => {
          if (settled) {
            void conn.release().catch(() => undefined);
            return;
          }
          settled = true;
          clearTimeout(timer);
          events.off('error', onPoolError);
          resolve(conn);
        },
        (err: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          events.off('error', onPoolError);
          reject(err);
        },
      );
    });

  const withConnection =
    (method: 'query' | 'execute') =>
    async (...args: unknown[]): Promise<unknown> => {
      const conn = await getConnection();
      try {
        return await (conn[method] as (...a: unknown[]) => Promise<unknown>)(...args);
      } finally {
        await conn.release().catch(() => undefined);
      }
    };

  return new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'getConnection') return getConnection;
      if (prop === 'query') return withConnection('query');
      if (prop === 'execute') return withConnection('execute');
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** Stands in for the adapter when there is no DATABASE_URL: the client is made, its calls fail plainly. */
const missingUrl = {
  provider: 'mysql' as const,
  adapterName: '@prisma/adapter-mariadb',
  connect: async (): Promise<never> => {
    throw new Error('DATABASE_URL is not set.');
  },
};

type AdapterFactory = NonNullable<Prisma.PrismaClientOptions['adapter']>;

/**
 * The driver adapter for `new PrismaClient({ adapter })`, from a DATABASE_URL. Each connect (the client's first
 * query, and again after $disconnect) makes a new guarded pool; $disconnect ends it.
 */
export function prismaAdapter(url: string | undefined): AdapterFactory {
  if (!url) return missingUrl as unknown as AdapterFactory;
  const config = mariadbConfig(url);
  return {
    provider: 'mysql',
    adapterName: '@prisma/adapter-mariadb',
    /** The pool's settings (read by tests; never logged: it holds the password). */
    config,
    connect: () => new PrismaMariaDb(guardedPool(createPool({ ...config, prepareCacheLength: 0 })), { disposeExternalPool: true }).connect(),
  } as AdapterFactory;
}

/**
 * A Prisma client on DATABASE_URL-style `url` (the server's own is lib/prisma.ts; scripts and tests make theirs here).
 * Typed as the plain `PrismaClient`: `new PrismaClient({ adapter })` alone would be a PrismaClient of its own
 * options, and every place that takes a `PrismaClient` would then compare the two whole clients — Prisma 6+'s
 * types made that the bulk of the type check's time and memory.
 */
export function createPrismaClient(url: string | undefined, options: Omit<Prisma.PrismaClientOptions, 'adapter' | 'accelerateUrl'> = {}): PrismaClient {
  return new PrismaClient<Prisma.PrismaClientOptions>({ ...options, adapter: prismaAdapter(url) });
}

/** A client that reports each statement it sends (`$on('query', …)`), for tests that count them; typed as above. */
export type QueryLoggingClient = PrismaClient & { $on(event: 'query', listener: (e: Prisma.QueryEvent) => void): void };
export function createQueryLoggingClient(url: string | undefined): QueryLoggingClient {
  return createPrismaClient(url, { log: [{ emit: 'event', level: 'query' }] }) as QueryLoggingClient;
}
