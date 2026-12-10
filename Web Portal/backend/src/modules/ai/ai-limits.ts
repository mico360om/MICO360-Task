import { HttpError } from '../../lib/http-errors';
import { todayKey } from '../../lib/due-date';

export class AiRateLimitedError extends HttpError {
  constructor(message: string) {
    super(message, 'AI_RATE_LIMITED', 429);
  }
}

export class AiBusyError extends HttpError {
  constructor() {
    super('The AI model is busy right now. Try again in a moment.', 'AI_BUSY', 429);
  }
}

export interface AiUsageLimits {
  /** AI requests per user per minute. */
  perMinute: number;
  /** AI requests per user per company-local day. */
  perDay: number;
}

/**
 * Where each person's count of AI requests for a day is kept. 1.34.1 (review 7 Dec 2026, row 60): the server
 * keeps it in the database (prisma-ai-usage-store, table ai_usage_days), so a restart no longer gives everyone a
 * fresh day and two server processes share one count; tests and a server without one keep it in memory.
 */
export interface AiDailyUsageStore {
  /** How many requests the person has made on `day` (YYYY-MM-DD, company-local). */
  used(userId: string, day: string): Promise<number>;
  /**
   * Counts one request for the person's day when fewer than `limit` are counted, and says true; at the limit it
   * counts nothing and says false. Check and count are one step: two requests at once with one left never both pass.
   */
  take(userId: string, day: string, limit: number): Promise<boolean>;
}

/** The day's counts in this process only (tests, and the default when no store is given). */
export function createMemoryAiUsageStore(): AiDailyUsageStore {
  const daily = new Map<string, { day: string; count: number }>();
  const count = (userId: string, day: string): number => {
    const used = daily.get(userId);
    return used && used.day === day ? used.count : 0;
  };
  return {
    used: async (userId, day) => count(userId, day),
    take: async (userId, day, limit) => {
      const c = count(userId, day);
      if (c >= limit) return false;
      daily.set(userId, { day, count: c + 1 });
      return true;
    },
  };
}

const TOO_QUICK = 'You’re sending AI requests too quickly. Wait a minute and try again.';
const DAY_USED = 'You’ve reached today’s AI request limit. It resets tomorrow.';

/**
 * Per-user request budget: a short-term rate plus a daily cap (AI-02). The minute is kept in this process (a
 * restart forgetting the last minute is harmless); 1.34.1 (review 7 Dec 2026, row 60): the day is counted in
 * `store`. A store that cannot be reached fails the request like any other database error — never unlimited use.
 * Check and count are one atomic step in the store, so there is no "checked, then the count could not be written"
 * case: a request is either counted or refused.
 */
export function createAiUsageLimiter(
  limits: AiUsageLimits,
  timeZone: string,
  now: () => Date = () => new Date(),
  store: AiDailyUsageStore = createMemoryAiUsageStore(),
) {
  const recent = new Map<string, number[]>();

  /** The person's requests in the last minute; throws when one more would be too many (nothing is counted). */
  function minuteOpen(userId: string, t: number): number[] {
    const lastMinute = (recent.get(userId) ?? []).filter((x) => t - x < 60_000);
    if (lastMinute.length >= limits.perMinute) throw new AiRateLimitedError(TOO_QUICK);
    return lastMinute;
  }

  /**
   * Holds a place in the minute before the day is asked (an await), so two requests at once can't both take the
   * last place; the returned function gives it back when the request is refused or the store fails.
   */
  function holdMinute(userId: string, lastMinute: number[], t: number): () => void {
    lastMinute.push(t);
    recent.set(userId, lastMinute);
    return () => {
      const list = recent.get(userId);
      const i = list ? list.lastIndexOf(t) : -1;
      if (list && i >= 0) list.splice(i, 1);
    };
  }

  async function dayOpen(userId: string, at: Date): Promise<void> {
    if ((await store.used(userId, todayKey(timeZone, at))) >= limits.perDay) throw new AiRateLimitedError(DAY_USED);
  }

  async function countDay(userId: string, at: Date): Promise<void> {
    if (!(await store.take(userId, todayKey(timeZone, at), limits.perDay))) throw new AiRateLimitedError(DAY_USED);
  }

  /** Throw when one more request would be over a limit (nothing is counted). */
  async function check(userId: string): Promise<void> {
    const at = now();
    minuteOpen(userId, at.getTime());
    await dayOpen(userId, at);
  }

  /** Count one request for the user, or throw when they are over a limit. */
  async function take(userId: string): Promise<void> {
    const at = now();
    const release = holdMinute(userId, minuteOpen(userId, at.getTime()), at.getTime());
    try {
      await countDay(userId, at);
    } catch (err) {
      release();
      throw err;
    }
  }

  /**
   * MICO AI: a question counts once against the minute, before its first model call (refused up
   * front when the minute or the day is used up); its calls then count against the day (takeDaily).
   */
  async function startQuestion(userId: string): Promise<void> {
    const at = now();
    const release = holdMinute(userId, minuteOpen(userId, at.getTime()), at.getTime());
    try {
      await dayOpen(userId, at);
    } catch (err) {
      release();
      throw err;
    }
  }

  /** Count one call against the day only (a MICO AI question's model calls). */
  async function takeDaily(userId: string): Promise<void> {
    await countDay(userId, now());
  }

  return { take, startQuestion, takeDaily, check };
}

/**
 * Per-model concurrency limit (the model's `concurrencyLimit`, which used to be stored but never
 * enforced). A request waits up to `waitMs` for a free slot, then fails with AI_BUSY.
 */
export function createConcurrencyGate(waitMs = 20_000) {
  const active = new Map<string, number>();
  const waiting = new Map<string, Array<() => void>>();

  function release(key: string): void {
    active.set(key, Math.max(0, (active.get(key) ?? 1) - 1));
    const next = waiting.get(key)?.shift();
    next?.();
  }

  async function acquire(key: string, limit: number): Promise<() => void> {
    const deadline = Date.now() + waitMs;
    while ((active.get(key) ?? 0) >= Math.max(1, limit)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new AiBusyError();
      await new Promise<void>((resolve, reject) => {
        const queue = waiting.get(key) ?? [];
        waiting.set(key, queue);
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          const i = queue.indexOf(wake);
          if (i >= 0) queue.splice(i, 1);
          reject(new AiBusyError());
        }, remaining);
        queue.push(wake);
      });
    }
    active.set(key, (active.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release(key);
    };
  }

  return { acquire, activeCount: (key: string) => active.get(key) ?? 0 };
}
