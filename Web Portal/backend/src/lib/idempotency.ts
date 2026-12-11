import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';

/**
 * Idempotent POSTs for clients that retry (offline queues, flaky mobile networks).
 *
 * A client sends a unique `Idempotency-Key` header. The first request reserves the key per user
 * before the handler runs, and its response is stored when it completes. A retry with the same
 * key gets the stored response (marked `Idempotent-Replay: true`) instead of creating a duplicate;
 * a retry that arrives while the first is still running gets 409; server errors release the key
 * so a later retry can run again.
 */

export interface IdempotencyRecord {
  userId: string;
  key: string;
  method: string;
  path: string;
  /** 0 while the original request is still running. */
  statusCode: number;
  responseBody: string;
  /** When the key was reserved (a pending one older than its lease is taken over: review fix #27). */
  createdAt?: Date;
  /** When the stored answer stops being replayable; absent/null = createdAt + 24 h (the old rule). */
  expiresAt?: Date | null;
}

export interface IdempotencyStore {
  find(userId: string, key: string): Promise<IdempotencyRecord | null>;
  /** Reserve a key for a new request. Resolves false if the key already exists. */
  reserve(rec: { userId: string; key: string; method: string; path: string; expiresAt?: Date }): Promise<boolean>;
  complete(userId: string, key: string, statusCode: number, responseBody: string): Promise<void>;
  release(userId: string, key: string): Promise<void>;
  /**
   * Review fix #27: drop the key's reservation iff it is still pending and was made before `olderThan`
   * (its request can't still be running: the server stopped, or a write failed). True when it did.
   */
  reclaim?(userId: string, key: string, olderThan: Date): Promise<boolean>;
  purgeOlderThan(cutoff: Date): Promise<void>;
  /** Drop every record past its expiry (a record without one: 24 h after it was made). */
  purgeExpired(now: Date): Promise<void>;
}

export const PENDING_STATUS = 0;
/** How long a stored response stays replayable. */
export const IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a key stays replayable. A plain request: 24 h. A change made offline and sent later
 * (`X-Offline-Change: 1`) may be retried for as long as the phone can stay offline, so it keeps its key
 * for max(35 days, maxDays + 5 days); maxDays 0 (no limit) keeps it 90 days.
 */
export function retentionFor(req: Pick<FastifyRequest, 'headers'>, maxDays: number): number {
  if (String(req.headers['x-offline-change'] ?? '').trim() !== '1') return IDEMPOTENCY_RETENTION_MS;
  if (!maxDays || maxDays <= 0) return 90 * DAY_MS;
  return Math.max(35, maxDays + 5) * DAY_MS;
}

/** The moment a stored record stops being replayable. */
function expiryOf(rec: { createdAt?: Date; expiresAt?: Date | null }): number | null {
  if (rec.expiresAt) return rec.expiresAt.getTime();
  return rec.createdAt ? rec.createdAt.getTime() + IDEMPOTENCY_RETENTION_MS : null;
}
/**
 * Review fix #27 (13 Nov 2026): how long a pending key may stay "in progress". Past it, the original
 * request is taken to have died (a restart, a lost database write) and a retry runs again — otherwise the
 * website's and the extension's offline queues, which pause on 409, would wait until the 24-hour purge.
 */
export const IDEMPOTENCY_LEASE_MS = 10 * 60 * 1000;
const MAX_KEY_LENGTH = 128;

declare module 'fastify' {
  interface FastifyRequest {
    idempotency?: { userId: string; key: string } | null;
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

export function createPrismaIdempotencyStore(prisma: PrismaClient): IdempotencyStore {
  const purgeExpired = async (now: Date) => {
    await prisma.idempotencyKey.deleteMany({
      where: { OR: [{ expiresAt: { lt: now } }, { expiresAt: null, createdAt: { lt: new Date(now.getTime() - IDEMPOTENCY_RETENTION_MS) } }] },
    });
  };
  return {
    purgeExpired,
    async find(userId, key) {
      const row = await prisma.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
      return row ? { userId: row.userId, key: row.key, method: row.method, path: row.path, statusCode: row.statusCode, responseBody: row.responseBody, createdAt: row.createdAt, expiresAt: row.expiresAt } : null;
    },
    async reserve(rec) {
      try {
        await prisma.idempotencyKey.create({ data: { ...rec, path: rec.path.slice(0, 191), statusCode: PENDING_STATUS, responseBody: '' } });
      } catch (err) {
        if (isUniqueViolation(err)) return false;
        throw err;
      }
      // Opportunistic cleanup keeps the table small between the daily ones. Never this request's business:
      // a failure here mustn't fail a request whose key is already reserved (review follow-up to #27).
      if (Math.random() < 0.02) {
        await purgeExpired(new Date()).catch(() => undefined);
      }
      return true;
    },
    async complete(userId, key, statusCode, responseBody) {
      await prisma.idempotencyKey.updateMany({ where: { userId, key }, data: { statusCode, responseBody } });
    },
    async release(userId, key) {
      await prisma.idempotencyKey.deleteMany({ where: { userId, key, statusCode: PENDING_STATUS } });
    },
    async reclaim(userId, key, olderThan) {
      const { count } = await prisma.idempotencyKey.deleteMany({ where: { userId, key, statusCode: PENDING_STATUS, createdAt: { lt: olderThan } } });
      return count === 1;
    },
    async purgeOlderThan(cutoff) {
      await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: cutoff } } });
    },
  };
}

/** In-memory store for tests and single-process development. `clock`: its time (ms; tests). */
export function createMemoryIdempotencyStore(clock: () => number = () => Date.now()): IdempotencyStore & { size(): number } {
  const rows = new Map<string, Omit<IdempotencyRecord, 'createdAt' | 'expiresAt'> & { createdAt: number; expiresAt: number | null }>();
  const id = (userId: string, key: string) => `${userId}\u0000${key}`;
  return {
    async find(userId, key) {
      const row = rows.get(id(userId, key));
      return row ? { ...row, createdAt: new Date(row.createdAt), expiresAt: row.expiresAt === null ? null : new Date(row.expiresAt) } : null;
    },
    async reserve(rec) {
      if (rows.has(id(rec.userId, rec.key))) return false;
      rows.set(id(rec.userId, rec.key), { userId: rec.userId, key: rec.key, method: rec.method, path: rec.path, statusCode: PENDING_STATUS, responseBody: '', createdAt: clock(), expiresAt: rec.expiresAt ? rec.expiresAt.getTime() : null });
      return true;
    },
    async complete(userId, key, statusCode, responseBody) {
      const row = rows.get(id(userId, key));
      if (row) Object.assign(row, { statusCode, responseBody });
    },
    async release(userId, key) {
      const row = rows.get(id(userId, key));
      if (row && row.statusCode === PENDING_STATUS) rows.delete(id(userId, key));
    },
    async reclaim(userId, key, olderThan) {
      const row = rows.get(id(userId, key));
      if (!row || row.statusCode !== PENDING_STATUS || row.createdAt >= olderThan.getTime()) return false;
      rows.delete(id(userId, key));
      return true;
    },
    async purgeOlderThan(cutoff) {
      for (const [k, row] of rows) if (row.createdAt < cutoff.getTime()) rows.delete(k);
    },
    async purgeExpired(now) {
      for (const [k, row] of rows) if ((row.expiresAt ?? row.createdAt + IDEMPOTENCY_RETENTION_MS) < now.getTime()) rows.delete(k);
    },
    size: () => rows.size,
  };
}

export interface IdempotencyOptions {
  store: IdempotencyStore;
  /** The verified user id of the request, or null when unauthenticated. */
  userIdOf: (req: FastifyRequest) => string | null;
  /**
   * Review fix #3: is the request's session still current (account active, token version) — the sign-in
   * check's own answer. False: the hook steps aside (no stored answer, no reservation) and the route's
   * check refuses the request (401). Absent: a verified user id is enough (as before).
   */
  sessionCurrent?: (req: FastifyRequest) => Promise<boolean>;
  /** Review fix #27: a store write that failed (logged; the answer still goes out). */
  onError?: (err: unknown, what: string) => void;
  /** The clock (ms; tests). */
  now?: () => number;
  /** Offline app: the company setting `offline.maxDays` (0 = no limit); sets how long an offline change's key is kept. */
  offlineMaxDays?: () => Promise<number>;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Register the Idempotency-Key hooks on an app (applies to every POST, PUT, PATCH and DELETE route). */
export function registerIdempotency(
  app: FastifyInstance,
  { store, userIdOf, sessionCurrent, onError, now = () => Date.now(), offlineMaxDays = () => Promise.resolve(7) }: IdempotencyOptions,
): void {
  app.decorateRequest('idempotency', null);

  /** A store write after the work is done: a failure is logged, never turned into an error answer. */
  const quietly = async (what: string, write: () => Promise<unknown>) => {
    try {
      await write();
    } catch (err) {
      onError?.(err, what);
    }
  };

  app.addHook('preHandler', async (req, reply) => {
    if (!WRITE_METHODS.has(req.method)) return;
    const raw = req.headers['idempotency-key'];
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!key) return;
    if (key.length > MAX_KEY_LENGTH) {
      return reply.status(400).send({ error: { code: 'VALIDATION', message: 'Idempotency-Key must be at most 128 characters.' } });
    }
    const userId = userIdOf(req);
    if (!userId) return; // the route's own auth check rejects the request
    // Review fix #3: a session that has ended (deactivated, password changed, signed out everywhere) is
    // neither answered from the store nor given a reservation — the route's own check answers 401.
    if (sessionCurrent && !(await sessionCurrent(req))) return;
    const path = req.url.split('?')[0] ?? req.url;

    for (let attempt = 0; attempt < 3; attempt++) {
      const existing = await store.find(userId, key);
      if (existing) {
        // Past its expiry (a plain key 24 h, an offline change's 35+ days): as if it never existed.
        const expiry = expiryOf(existing);
        if (expiry !== null && expiry < now() && existing.statusCode !== PENDING_STATUS) {
          await store.purgeExpired(new Date(now()));
          continue;
        }
        if (existing.method !== req.method || existing.path !== path.slice(0, 191)) {
          return reply.status(422).send({
            error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'This Idempotency-Key was already used for a different request.' },
          });
        }
        // Review fix #27: pending past its lease — its request died — so this retry takes the key over.
        const stale = existing.createdAt !== undefined && existing.createdAt.getTime() < now() - IDEMPOTENCY_LEASE_MS;
        if (existing.statusCode === PENDING_STATUS && stale && store.reclaim && (await store.reclaim(userId, key, new Date(now() - IDEMPOTENCY_LEASE_MS)))) continue;
        if (existing.statusCode === PENDING_STATUS) {
          return reply.status(409).send({
            error: { code: 'IDEMPOTENCY_IN_PROGRESS', message: 'The original request is still being processed. Retry shortly.' },
          });
        }
        reply.header('idempotent-replay', 'true');
        if (existing.statusCode === 204 || existing.responseBody === '') return reply.status(existing.statusCode).send();
        return reply.status(existing.statusCode).type('application/json; charset=utf-8').send(existing.responseBody);
      }
      let maxDays = 7;
      if (String(req.headers['x-offline-change'] ?? '').trim() === '1') {
        try {
          maxDays = await offlineMaxDays();
        } catch (err) {
          onError?.(err, 'reading the offline retention setting');
        }
      }
      const expiresAt = new Date(now() + retentionFor(req, maxDays));
      if (await store.reserve({ userId, key, method: req.method, path, expiresAt })) {
        req.idempotency = { userId, key };
        return;
      }
      // Lost a race with a concurrent request using the same key: look again.
    }
  });

  // Review fix #27: every store write here is quiet — the work is done (a task may be saved), so its
  // answer must reach the client whatever the store does; a key left pending is taken over after its lease.
  const SAVE = 'saving the answer to a repeated request';
  const RELEASE = 'releasing a repeated request’s key';
  app.addHook('onSend', async (req, reply, payload) => {
    const idem = req.idempotency;
    if (!idem) return payload;
    req.idempotency = null;
    const status = reply.statusCode;
    const contentType = String(reply.getHeader('content-type') ?? '');
    // Final review M1: a lost race (409 VERSION_CONFLICT) is passing too — the same key sent again must run again.
    const lostRace = status === 409 && typeof payload === 'string' && payload.includes('"VERSION_CONFLICT"');
    if (status >= 500 || status === 401 || lostRace) {
      // A 401 is never an answer to keep (review follow-up to #3): the session went stale after the hook's
      // check — the same key after signing in again must run the request, not replay the refusal.
      await quietly(RELEASE, () => store.release(idem.userId, idem.key));
    } else if (payload === undefined || payload === null || payload === '') {
      await quietly(SAVE, () => store.complete(idem.userId, idem.key, status, ''));
    } else if (typeof payload === 'string' && contentType.includes('json') && payload.includes('"temporaryPassword"')) {
      // 1.23.6: a temporary password made on the server goes back once and is never stored anywhere —
      // not here either. A retry runs the request again.
      await quietly(RELEASE, () => store.release(idem.userId, idem.key));
    } else if (typeof payload === 'string' && contentType.includes('json')) {
      await quietly(SAVE, () => store.complete(idem.userId, idem.key, status, payload));
    } else {
      // Streams / non-JSON bodies aren't stored; let a retry run the request again.
      await quietly(RELEASE, () => store.release(idem.userId, idem.key));
    }
    return payload;
  });

  // Safety net: a request that ended without onSend (aborted connection) must not keep its key reserved.
  app.addHook('onResponse', async (req) => {
    const idem = req.idempotency;
    if (!idem) return;
    req.idempotency = null;
    await quietly(RELEASE, () => store.release(idem.userId, idem.key));
  });
}
