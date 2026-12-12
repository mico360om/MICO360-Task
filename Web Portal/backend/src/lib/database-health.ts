import { databaseConnectionCode } from './db-connection';

/**
 * 1.34.1 (review 7 Dec 2026, row 59): /api/v1/health said "ok" even with the database down. It now asks the
 * database (`SELECT 1`) — at most once per `ttlMs` (10 s), so the check stays fast and cheap however often it
 * is called; callers at the same moment share one question. Never throws.
 *
 * 1.34.1 (final review, 10 Dec 2026): a busy pool is not a database that is down. No answer within `timeoutMs`
 * (2 s) — every connection in use — or Prisma's own pool timeout (P2024) is 'busy'; only a failure to reach the
 * database (it can't be reached, refuses the sign-in, closed the connection: P1001, P1002, P1017, …) is 'down'.
 */
export type DatabaseState = 'ok' | 'busy' | 'down';

export interface DatabaseHealthOptions {
  ping: () => Promise<unknown>;
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

/** Prisma: "Timed out fetching a new connection from the connection pool". */
const POOL_TIMEOUT = 'P2024';

/** What a failed ping says: a pool timeout is busy; anything else (no connection at all) is down. */
function stateOfFailure(err: unknown): DatabaseState {
  const e = err as { code?: unknown; errorCode?: unknown } | null;
  // Prisma 7: a pool timeout is the driver's own error (lib/db-connection names it P2024).
  return e?.code === POOL_TIMEOUT || e?.errorCode === POOL_TIMEOUT || databaseConnectionCode(err) === POOL_TIMEOUT ? 'busy' : 'down';
}

export function createDatabaseHealth(opts: DatabaseHealthOptions): () => Promise<DatabaseState> {
  const ttlMs = opts.ttlMs ?? 10_000;
  const timeoutMs = opts.timeoutMs ?? 2_000;
  const now = opts.now ?? Date.now;
  let last: { state: DatabaseState; at: number } | null = null;
  let asking: Promise<DatabaseState> | null = null;

  const ask = async (): Promise<DatabaseState> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<DatabaseState>((resolve) => {
        timer = setTimeout(() => resolve('busy'), timeoutMs);
        timer.unref?.();
      });
      return await Promise.race([Promise.resolve().then(opts.ping).then((): DatabaseState => 'ok', stateOfFailure), late]);
    } finally {
      clearTimeout(timer);
    }
  };

  return () => {
    if (last && now() - last.at < ttlMs) return Promise.resolve(last.state);
    asking ??= ask().then((state) => {
      last = { state, at: now() };
      asking = null;
      return state;
    });
    return asking;
  };
}
