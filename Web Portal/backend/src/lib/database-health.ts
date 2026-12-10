/**
 * 1.34.1 (review 7 Dec 2026, row 59): /api/v1/health said "ok" even with the database down. It now asks the
 * database (`SELECT 1`) — at most once per `ttlMs` (10 s), so the check stays fast and cheap however often it
 * is called; callers at the same moment share one question, and one that takes over `timeoutMs` (2 s)
 * counts as down. Never throws.
 */
export type DatabaseState = 'ok' | 'down';

export interface DatabaseHealthOptions {
  ping: () => Promise<unknown>;
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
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
        timer = setTimeout(() => resolve('down'), timeoutMs);
        timer.unref?.();
      });
      return await Promise.race([Promise.resolve().then(opts.ping).then((): DatabaseState => 'ok', (): DatabaseState => 'down'), late]);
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
