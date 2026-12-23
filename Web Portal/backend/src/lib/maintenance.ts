import type { FastifyInstance } from 'fastify';

/**
 * Backup and recovery (23 Dec 2026): the site pauses while a Restore replaces the data. While paused every API
 * request gets 503 with a plain message — except the liveness check and the restore status, which the "site is
 * being restored" screen asks. The website's own files (and uploaded files) are not API requests and still load.
 * One process: the pause lives in memory (the restore's own record on disk brings it back after a restart).
 */
export const SITE_RESTORING_CODE = 'SITE_RESTORING';
export const SITE_RESTORING_MESSAGE = 'The site is being restored. Please wait a few minutes.';
export const RESTORE_STATUS_PATH = '/api/v1/restore-status';
const OPEN_WHILE_PAUSED = new Set(['/api/v1/health', RESTORE_STATUS_PATH]);

/** What anyone may know about a restore: no names, no file names. */
export interface PublicRestoreStatus {
  restoring: boolean;
  /** The restore could not be undone by itself: the site stays paused until an administrator follows the guide. */
  stuck: boolean;
}

export interface Maintenance {
  readonly paused: boolean;
  pause(): void;
  resume(): void;
  /** API requests being answered right now (those that began before the pause). */
  readonly inFlight: number;
  /** Resolves when no API request is being answered any more, or after `graceMs`. */
  drained(graceMs: number): Promise<void>;
  /** Called at every resume (after a restore: forget what was remembered about people and sessions). */
  onResume(fn: () => void): void;
  /** For the request hook. */
  enter(): () => void;
}

export function createMaintenance(): Maintenance {
  let paused = false;
  let inFlight = 0;
  const listeners: (() => void)[] = [];
  return {
    get paused() {
      return paused;
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      for (const fn of listeners) {
        try {
          fn();
        } catch {
          // A listener can never keep the site paused.
        }
      }
    },
    get inFlight() {
      return inFlight;
    },
    async drained(graceMs) {
      const until = Date.now() + graceMs;
      while (inFlight > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    },
    onResume(fn) {
      listeners.push(fn);
    },
    enter() {
      inFlight += 1;
      let left = false;
      return () => {
        if (left) return;
        left = true;
        inFlight -= 1;
      };
    },
  };
}

const pathOf = (url: string) => url.split('?')[0]!;

/** Is this request answered while the site is paused? (Everything that isn't the API; the two open API paths.) */
export function openWhilePaused(url: string): boolean {
  const path = pathOf(url);
  return !path.startsWith('/api/') || OPEN_WHILE_PAUSED.has(path);
}

/**
 * The pause on every API request, and the public restore status. Registered first, so a paused site answers
 * before any sign-in check, rate limit or database read.
 */
export function registerMaintenance(app: FastifyInstance, maintenance: Maintenance, status: () => PublicRestoreStatus): void {
  app.addHook('onRequest', async (req, reply) => {
    if (openWhilePaused(req.url)) return;
    if (maintenance.paused) {
      return reply
        .status(503)
        .header('Retry-After', '30')
        .header('Cache-Control', 'no-store')
        .send({ error: { code: SITE_RESTORING_CODE, message: SITE_RESTORING_MESSAGE } });
    }
    const leave = maintenance.enter();
    reply.raw.once('close', leave);
  });
  app.get(RESTORE_STATUS_PATH, async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const s = status();
    return { data: { restoring: Boolean(s.restoring || maintenance.paused), stuck: Boolean(s.stuck) } };
  });
}
