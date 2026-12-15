import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { addPrismaLayer, canLayer, markLayer } from './prisma-layer';

/**
 * Sign in as (owner, 12 Dec 2026): while an administrator is signed in as someone else, every row the app writes
 * for that request is the person's (so the app behaves exactly as for them) and also keeps the administrator's id
 * in `actedById`. The request's holder is made when the request arrives; the sign-in check fills it in once it has
 * checked the session (markActedBy). The holder follows the request's work through awaits and timers (a
 * notification sent after the answer too), and never leaks into other requests.
 */
interface Holder {
  by: string | null;
}

const store = new AsyncLocalStorage<Holder>();
const holders = new WeakMap<FastifyRequest, Holder>();

/** The models whose new rows keep `actedById` (they all have the column: migration 20261220000000_impersonation). */
export const ACTED_BY_MODELS: ReadonlySet<string> = new Set(['AuditLog', 'Activity', 'Comment', 'ChatMessage']);

/** Every request gets its own holder (empty: nobody is signed in as anyone). */
export function registerActedBy(app: FastifyInstance): void {
  app.addHook('onRequest', (req, _reply, done) => {
    const holder: Holder = { by: null };
    holders.set(req, holder);
    store.run(holder, () => done());
  });
  // The body parser can leave the request's async context (as request-timing notes): enter it again.
  const again = (req: FastifyRequest, _reply: unknown, done: () => void) => {
    const holder = holders.get(req);
    if (!holder || store.getStore() === holder) return done();
    store.run(holder, () => done());
  };
  app.addHook('preValidation', again);
  app.addHook('preHandler', again);
}

/** The sign-in check found an administrator signed in as this request's person. */
export function markActedBy(req: FastifyRequest, adminId: string): void {
  const holder = holders.get(req) ?? store.getStore();
  if (holder) holder.by = adminId;
}

/** The administrator signed in as the person of the current work, or null. */
export function currentActedBy(): string | null {
  return store.getStore()?.by ?? null;
}

/** Run `fn` as work done by `adminId` signed in as someone (tests, and work started outside a request). */
export function actingAs<T>(adminId: string | null, fn: () => Promise<T>): Promise<T> {
  return store.run({ by: adminId }, fn);
}

const ACTED = Symbol.for('mico360.actedBy');

const withBy = (data: unknown, by: string): unknown => {
  if (Array.isArray(data)) return data.map((d) => withBy(d, by));
  return data && typeof data === 'object' ? { ...(data as Record<string, unknown>), actedById: by } : data;
};

/**
 * The server's Prisma client writes `actedById` on every new audit, task-history, comment and chat row made while
 * an administrator is signed in as someone, and returns that client — use what it returns. Prisma 6+: a client
 * extension (lib/prisma-layer), so the calls inside a transaction made with the returned client go through it too.
 * Put on a client once.
 */
export function withActedBy<C extends object>(client: C): C {
  if ((client as { [ACTED]?: true })[ACTED] || !canLayer(client)) return client;
  const out = addPrismaLayer(client, 'actedBy', async ({ model, operation, args, query }) => {
    const by = currentActedBy();
    let next = args;
    if (by && model && ACTED_BY_MODELS.has(model) && args && typeof args === 'object') {
      const a = args as Record<string, unknown>;
      if (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn') {
        next = { ...a, data: withBy(a.data, by) };
      } else if (operation === 'upsert') {
        next = { ...a, create: withBy(a.create, by) };
      }
    }
    const result = await query(next);
    // Chat rows go out as they are read (to everyone in the conversation, the person too): who really sent one is
    // never in them. It stays in the table for the record.
    return model === 'ChatMessage' ? withoutBy(result) : result;
  });
  markLayer(out, ACTED);
  return out;
}

const withoutBy = (result: unknown): unknown => {
  if (Array.isArray(result)) return result.map(withoutBy);
  if (!result || typeof result !== 'object' || !('actedById' in result)) return result;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { actedById, ...rest } = result as Record<string, unknown>;
  return rest;
};
