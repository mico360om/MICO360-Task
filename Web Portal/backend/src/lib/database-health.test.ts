import { describe, it, expect, vi } from 'vitest';
import { createDatabaseHealth } from './database-health';

// 1.34.1 (review 7 Dec 2026, row 59): the health check asks the database, cached and with a time limit.
describe('createDatabaseHealth', () => {
  it('says ok when the database answers, down when it fails', async () => {
    expect(await createDatabaseHealth({ ping: async () => 1 })()).toBe('ok');
    expect(await createDatabaseHealth({ ping: async () => { throw new Error("Can't reach database server"); } })()).toBe('down');
  });

  it('asks at most once per 10 seconds, and callers at the same moment share one question', async () => {
    let t = 0;
    const ping = vi.fn(async () => 1);
    const check = createDatabaseHealth({ ping, now: () => t });
    await Promise.all([check(), check(), check()]);
    expect(ping).toHaveBeenCalledTimes(1);
    t = 9_999;
    await check();
    expect(ping).toHaveBeenCalledTimes(1);
    t = 10_000;
    await check();
    expect(ping).toHaveBeenCalledTimes(2);
  });

  // 1.34.1 (final review, 10 Dec 2026): a busy pool (no free connection within 2 s) is not a database that is down.
  it('counts a database that takes over 2 seconds as busy, not down', async () => {
    vi.useFakeTimers();
    try {
      const check = createDatabaseHealth({ ping: () => new Promise(() => {}) });
      const answer = check();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await answer).toBe('busy');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a pool timeout (Prisma P2024) is busy; a connection failure (P1001, P1002, P1017, sign-in refused) is down', async () => {
    const failing = (code: string) => createDatabaseHealth({ ping: async () => { throw Object.assign(new Error(code), { code }); } })();
    expect(await failing('P2024')).toBe('busy');
    for (const code of ['P1001', 'P1002', 'P1017', 'P1000']) expect(await failing(code)).toBe('down');
    // Prisma's start-up error carries its code as errorCode.
    expect(await createDatabaseHealth({ ping: async () => { throw Object.assign(new Error('auth'), { errorCode: 'P1000' }); } })()).toBe('down');
  });
});
