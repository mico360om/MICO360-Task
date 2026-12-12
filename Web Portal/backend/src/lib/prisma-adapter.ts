import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { Prisma, PrismaClient } from '@prisma/client';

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
  if (sslaccept && sslaccept !== 'disable' && sslaccept !== 'disabled') {
    config.ssl = { rejectUnauthorized: sslaccept === 'strict' || sslaccept.startsWith('verify') };
  }
  if (q.get('allowPublicKeyRetrieval') === 'true') config.allowPublicKeyRetrieval = true;
  return config;
}

/** Stands in for the adapter when there is no DATABASE_URL: the client is made, its calls fail plainly. */
const missingUrl = {
  provider: 'mysql' as const,
  adapterName: '@prisma/adapter-mariadb',
  connect: async (): Promise<never> => {
    throw new Error('DATABASE_URL is not set.');
  },
};

/** The driver adapter for `new PrismaClient({ adapter })`, from a DATABASE_URL. */
export function prismaAdapter(url: string | undefined): PrismaMariaDb {
  if (!url) return missingUrl as unknown as PrismaMariaDb;
  return new PrismaMariaDb(mariadbConfig(url));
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
