import { describe, it, expect } from 'vitest';
import { AiBusyError, AiRateLimitedError, createAiUsageLimiter, createConcurrencyGate, createMemoryAiUsageStore, type AiDailyUsageStore } from './ai-limits';

describe('AI usage limiter (per user)', () => {
  it('allows perMinute requests, then refuses until the minute has passed', async () => {
    let t = Date.parse('2026-09-26T08:00:00Z');
    const limiter = createAiUsageLimiter({ perMinute: 2, perDay: 100 }, 'Asia/Muscat', () => new Date(t));
    await limiter.take('u1');
    await limiter.take('u1');
    await expect(limiter.take('u1')).rejects.toThrow(AiRateLimitedError);
    await limiter.take('u2'); // other users are unaffected
    t += 61_000;
    await expect(limiter.take('u1')).resolves.toBeUndefined();
  });

  it('caps requests per company-local day and resets at local midnight', async () => {
    // 19:59Z on the 26th is 23:59 in Muscat; 20:01Z is already the 27th there.
    let t = Date.parse('2026-09-26T19:00:00Z');
    const limiter = createAiUsageLimiter({ perMinute: 100, perDay: 2 }, 'Asia/Muscat', () => new Date(t));
    await limiter.take('u1');
    await limiter.take('u1');
    t = Date.parse('2026-09-26T19:59:00Z');
    await expect(limiter.take('u1')).rejects.toThrow(/today/);
    t = Date.parse('2026-09-26T20:01:00Z');
    await expect(limiter.take('u1')).resolves.toBeUndefined();
  });
});

describe('AI usage limiter: checking without counting', () => {
  it('says whether one more request would be allowed, without counting it', async () => {
    const limiter = createAiUsageLimiter({ perMinute: 100, perDay: 2 }, 'Asia/Muscat', () => new Date('2026-09-26T08:00:00Z'));
    await limiter.check('u1');
    await limiter.check('u1');
    await limiter.take('u1');
    await limiter.check('u1');
    await limiter.take('u1');
    await expect(limiter.check('u1')).rejects.toThrow(/today/);
  });
});

describe('AI usage limiter: MICO AI questions', () => {
  it('a question counts once against the minute; each of its calls counts against the day only', async () => {
    const limiter = createAiUsageLimiter({ perMinute: 2, perDay: 5 }, 'Asia/Muscat', () => new Date('2026-09-26T08:00:00Z'));
    await limiter.startQuestion('u1');
    for (let i = 0; i < 4; i++) await limiter.takeDaily('u1'); // many calls, but the minute counted the question only
    await limiter.startQuestion('u1');
    await expect(limiter.startQuestion('u1')).rejects.toThrow(/too quickly/);
    await limiter.takeDaily('u1');
    await expect(limiter.takeDaily('u1')).rejects.toThrow(/today/);
    await expect(limiter.take('u2')).resolves.toBeUndefined(); // others are unaffected
  });

  it('a question is refused up front when the day is used up', async () => {
    const limiter = createAiUsageLimiter({ perMinute: 10, perDay: 1 }, 'Asia/Muscat', () => new Date('2026-09-26T08:00:00Z'));
    await limiter.takeDaily('u1');
    await expect(limiter.startQuestion('u1')).rejects.toThrow(/today/);
  });
});

// 1.34.1 (review 7 Dec 2026, row 60): the day's count lives in a store (the database on the server), so a restart
// or a second server process no longer gives everyone a fresh day.
describe('AI usage limiter: the day is counted in a store', () => {
  const at = () => new Date('2026-09-26T08:00:00Z');

  it('a new limiter on the same store (a restart) keeps the day’s count', async () => {
    const store = createMemoryAiUsageStore();
    const before = createAiUsageLimiter({ perMinute: 100, perDay: 2 }, 'Asia/Muscat', at, store);
    await before.take('u1');
    await before.takeDaily('u1');
    const after = createAiUsageLimiter({ perMinute: 100, perDay: 2 }, 'Asia/Muscat', at, store);
    await expect(after.take('u1')).rejects.toThrow('You’ve reached today’s AI request limit. It resets tomorrow.');
    await expect(after.check('u1')).rejects.toThrow(/today/);
    await expect(after.startQuestion('u1')).rejects.toThrow(/today/);
    await expect(after.take('u2')).resolves.toBeUndefined();
  });

  it('two requests at once with one left: exactly one passes', async () => {
    const limiter = createAiUsageLimiter({ perMinute: 100, perDay: 3 }, 'Asia/Muscat', at, createMemoryAiUsageStore());
    await limiter.take('u1');
    await limiter.take('u1');
    const both = await Promise.allSettled([limiter.take('u1'), limiter.takeDaily('u1')]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('the day is counted under the company-local day key', async () => {
    const seen: string[] = [];
    const store: AiDailyUsageStore = {
      used: async () => 0,
      take: async (_u, day) => {
        seen.push(day);
        return true;
      },
    };
    // 20:01Z on the 26th is already the 27th in Muscat.
    await createAiUsageLimiter({ perMinute: 10, perDay: 5 }, 'Asia/Muscat', () => new Date('2026-09-26T20:01:00Z'), store).take('u1');
    expect(seen).toEqual(['2026-09-27']);
  });

  it('a store that cannot be reached fails the request (never unlimited use), and the minute is not spent', async () => {
    let down = true;
    const store: AiDailyUsageStore = {
      used: async () => {
        if (down) throw new Error('database unreachable');
        return 0;
      },
      take: async () => {
        if (down) throw new Error('database unreachable');
        return true;
      },
    };
    const limiter = createAiUsageLimiter({ perMinute: 1, perDay: 5 }, 'Asia/Muscat', at, store);
    await expect(limiter.take('u1')).rejects.toThrow('database unreachable');
    await expect(limiter.takeDaily('u1')).rejects.toThrow('database unreachable');
    await expect(limiter.check('u1')).rejects.toThrow('database unreachable');
    await expect(limiter.startQuestion('u1')).rejects.toThrow('database unreachable');
    down = false;
    await expect(limiter.take('u1')).resolves.toBeUndefined(); // the failed tries did not use the minute's one request
  });

  it('a request refused for the day does not use up the minute', async () => {
    const store = createMemoryAiUsageStore();
    const limiter = createAiUsageLimiter({ perMinute: 2, perDay: 1 }, 'Asia/Muscat', at, store);
    await limiter.take('u1');
    await expect(limiter.take('u1')).rejects.toThrow(/today/);
    // Still one request left in the minute: a fresh day (another limiter, same minute) shows it.
    const other = createAiUsageLimiter({ perMinute: 2, perDay: 1 }, 'Asia/Muscat', at, createMemoryAiUsageStore());
    await other.take('u1');
    await expect(other.take('u1')).rejects.toThrow(/today/);
  });
});

describe('concurrency gate (per model)', () => {
  it('lets at most `limit` requests run at once and queues the rest', async () => {
    const gate = createConcurrencyGate(1000);
    const r1 = await gate.acquire('m1', 2);
    const r2 = await gate.acquire('m1', 2);
    expect(gate.activeCount('m1')).toBe(2);
    let third = false;
    const pending = gate.acquire('m1', 2).then((release) => {
      third = true;
      return release;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(third).toBe(false);
    r1();
    const r3 = await pending;
    expect(third).toBe(true);
    expect(gate.activeCount('m1')).toBe(2);
    r2();
    r3();
    r3(); // releasing twice is harmless
    expect(gate.activeCount('m1')).toBe(0);
  });

  it('fails with AI_BUSY when no slot frees up in time', async () => {
    const gate = createConcurrencyGate(20);
    await gate.acquire('m1', 1);
    await expect(gate.acquire('m1', 1)).rejects.toBeInstanceOf(AiBusyError);
  });
});
