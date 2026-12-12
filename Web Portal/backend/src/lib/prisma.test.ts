import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// 1.23.2 — the server's one Prisma client opens a steady pool: DATABASE_URL with connection_limit=10 and
// pool_timeout=20 added when it sets none (lib/db-pool); a value in the URL is kept.
const made: unknown[] = [];
// Prisma 7: through the MariaDB driver adapter (lib/prisma-adapter), whose pool settings say the same.
const pools: unknown[] = [];
vi.mock('@prisma/adapter-mariadb', () => ({
  PrismaMariaDb: class {
    constructor(public config: unknown) {
      pools.push(config);
    }
  },
}));
// 1.23.3 — and it tells each request's timing about its database calls (lib/request-timing).
// Prisma 6+: each layer is a client extension (lib/prisma-layer): a query extension, then a $transaction of its own.
const middlewares: unknown[] = [];
vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    constructor(opts?: unknown) {
      made.push(opts);
    }
    $extends(ext: { query?: unknown }) {
      if (ext.query) middlewares.push(ext.query);
      return this;
    }
    async $transaction() {
      return null;
    }
  },
}));

describe('the server’s Prisma client', () => {
  const before = process.env.DATABASE_URL;
  beforeEach(() => {
    made.length = 0;
    pools.length = 0;
    vi.resetModules();
    delete (globalThis as { prisma?: unknown }).prisma;
  });
  afterEach(() => {
    process.env.DATABASE_URL = before;
    delete (globalThis as { prisma?: unknown }).prisma;
  });

  it('uses DATABASE_URL with the pool’s defaults', async () => {
    process.env.DATABASE_URL = 'mysql://u:p@db.example:3306/mico';
    await import('./prisma');
    expect(made).toHaveLength(1);
    expect(pools).toEqual([{ host: 'db.example', port: 3306, user: 'u', password: 'p', database: 'mico', connectionLimit: 10, acquireTimeout: 20_000, connectTimeout: 5_000 }]);
    expect((made[0] as { adapter: { config: unknown } }).adapter.config).toBe(pools[0]);
  });

  it('keeps a connection_limit set in DATABASE_URL', async () => {
    process.env.DATABASE_URL = 'mysql://u:p@db.example:3306/mico?connection_limit=4';
    await import('./prisma');
    expect(pools).toEqual([expect.objectContaining({ connectionLimit: 4, acquireTimeout: 10_000 })]);
  });

  it('measures each request’s time in the database (once, even when the module loads again)', async () => {
    middlewares.length = 0;
    process.env.DATABASE_URL = 'mysql://u:p@db.example:3306/mico';
    const first = await import('./prisma');
    vi.resetModules();
    const again = await import('./prisma'); // the same client, kept on globalThis outside production
    expect(again.prisma).toBe(first.prisma);
    expect(middlewares).toHaveLength(2); // the timing, then the save retry layer — once each
  });

  // 1.23.29 — a save conflict (MariaDB 1020, a deadlock) is tried again by lib/save-retry, added after the
  // request timing, so it runs inside it (the first extension added runs outermost).
  it('tries a save conflict again, inside the request timing', async () => {
    middlewares.length = 0;
    process.env.DATABASE_URL = 'mysql://u:p@db.example:3306/mico';
    const { prisma } = await import('./prisma');
    expect(middlewares).toHaveLength(2);
    type Query = { $allOperations: (p: { model?: string; operation: string; args: unknown; query: (args: unknown) => Promise<unknown> }) => Promise<unknown> };
    const [, retry] = middlewares as Query[];
    const conflict = Object.assign(new Error('Raw query failed. Code: `1020`.'), { code: 'P2010', meta: { code: '1020' } });
    let tries = 0;
    const out = await retry!.$allOperations({
      model: 'Task',
      operation: 'update',
      args: {},
      query: async () => {
        if (++tries === 1) throw conflict;
        return 'saved';
      },
    });
    expect(out).toBe('saved');
    expect(tries).toBe(2);
    expect(prisma).toBeDefined();
  });
});
