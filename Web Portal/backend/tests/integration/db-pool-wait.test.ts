import { describe, it, expect, afterAll } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL 8 or MariaDB 11.8 (TEST_DATABASE_URL).
// 1.39: a database that can't be reached is said within 2.5 s (lib/prisma-adapter guardedPool) — but a pool that is
// up and busy still waits its pool_timeout for a free connection, as Prisma 5/6 did.
const url = process.env.TEST_DATABASE_URL!;
const withParams = (u: string, params: string) => `${u}${u.includes('?') ? '&' : '?'}${params}`;
const client = createPrismaClient(withParams(url, 'connection_limit=1&pool_timeout=10'));

afterAll(async () => {
  await client.$disconnect();
});

describe('a busy pool waits for a free connection (it is not "the database can’t be reached")', () => {
  it('with its one connection held for 4 s, the next query waits and then runs', async () => {
    await client.$queryRaw`SELECT 1`;
    const held = client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT SLEEP(4)`;
    }, { timeout: 15_000 });
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    const rows = await client.$queryRaw<{ one: bigint | number }[]>`SELECT 1 AS one`;
    expect(Number(rows[0]!.one)).toBe(1);
    expect(Date.now() - t0).toBeGreaterThan(3000);
    await held;
  }, 20_000);
});
