import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { createMemoryIdempotencyStore, registerIdempotency, retentionFor, PENDING_STATUS } from './idempotency';
import { offlineMaxDaysOf } from '../modules/offline/offline-settings';

async function makeApp() {
  const store = createMemoryIdempotencyStore();
  const app = Fastify();
  registerIdempotency(app, { store, userIdOf: (req) => (req.headers['x-user'] as string | undefined) ?? null });
  let created = 0;
  app.post('/items', async (_req, reply) => reply.status(201).send({ data: { id: `item-${++created}` } }));
  app.post('/other', async () => ({ data: 'other' }));
  app.post('/fail', async () => {
    throw new Error('boom');
  });
  app.post('/empty', async (_req, reply) => reply.status(204).send());
  // 1.23.6: an answer carrying a one-time secret (a temporary password made on the server).
  let secrets = 0;
  app.post('/secret', async (_req, reply) => reply.status(201).send({ data: { id: `s-${++secrets}` }, meta: { temporaryPassword: `Kite-Mango-Fern-Ripple-${secrets}` } }));
  return { app, store, count: () => created };
}

const post = (app: Awaited<ReturnType<typeof makeApp>>['app'], url: string, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url, headers, payload: {} });

describe('Idempotency-Key', () => {
  it('runs a keyed request once and replays the stored response on retry', async () => {
    const { app, count } = await makeApp();
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-1' };
    const first = await post(app, '/items', h);
    const retry = await post(app, '/items', h);
    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toEqual(first.json());
    expect(retry.headers['idempotent-replay']).toBe('true');
    expect(count()).toBe(1);
  });

  it('scopes keys per user and ignores requests without a key', async () => {
    const { app, count } = await makeApp();
    await post(app, '/items', { 'x-user': 'u1', 'idempotency-key': 'same' });
    await post(app, '/items', { 'x-user': 'u2', 'idempotency-key': 'same' });
    await post(app, '/items', { 'x-user': 'u1' });
    await post(app, '/items', { 'x-user': 'u1' });
    expect(count()).toBe(4);
  });

  it('rejects a key reused for a different endpoint', async () => {
    const { app } = await makeApp();
    await post(app, '/items', { 'x-user': 'u1', 'idempotency-key': 'k-2' });
    const res = await post(app, '/other', { 'x-user': 'u1', 'idempotency-key': 'k-2' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 409 while the original request is still in progress', async () => {
    const { app, store } = await makeApp();
    await store.reserve({ userId: 'u1', key: 'busy', method: 'POST', path: '/items' });
    expect((await store.find('u1', 'busy'))?.statusCode).toBe(PENDING_STATUS);
    const res = await post(app, '/items', { 'x-user': 'u1', 'idempotency-key': 'busy' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
  });

  it('releases the key after a server error so a later retry can run', async () => {
    const { app, store } = await makeApp();
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-fail' };
    expect((await post(app, '/fail', h)).statusCode).toBe(500);
    expect(await store.find('u1', 'k-fail')).toBeNull();
  });

  // Final review M1: a lost race (409 VERSION_CONFLICT: saved by someone between the read and the write) is a passing
  // state — the offline outbox sends the same change again with the same key, and that retry must really run.
  it('a 409 VERSION_CONFLICT is not stored: the retry with the same key runs again', async () => {
    const store = createMemoryIdempotencyStore();
    const app = Fastify();
    registerIdempotency(app, { store, userIdOf: (req) => (req.headers['x-user'] as string | undefined) ?? null });
    let tries = 0;
    app.post('/save', async (_req, reply) =>
      ++tries === 1 ? reply.status(409).send({ error: { code: 'VERSION_CONFLICT', message: 'This task was changed by someone else.' } }) : reply.status(200).send({ data: { saved: tries } }),
    );
    app.post('/clash', async (_req, reply) => reply.status(409).send({ error: { code: 'EDIT_CONFLICT', message: 'Someone else changed this.' } }));
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-race' };
    expect((await post(app, '/save', h)).statusCode).toBe(409);
    expect(await store.find('u1', 'k-race')).toBeNull();
    const retry = await post(app, '/save', h);
    expect(retry.statusCode).toBe(200);
    expect(retry.headers['idempotent-replay']).toBeUndefined();
    expect(tries).toBe(2);
    // Another 409 (an offline edit's clash) is still kept and replayed.
    await post(app, '/clash', { 'x-user': 'u1', 'idempotency-key': 'k-clash' });
    expect((await post(app, '/clash', { 'x-user': 'u1', 'idempotency-key': 'k-clash' })).headers['idempotent-replay']).toBe('true');
  });
  it('replays empty 204 responses', async () => {
    const { app } = await makeApp();
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-204' };
    expect((await post(app, '/empty', h)).statusCode).toBe(204);
    const retry = await post(app, '/empty', h);
    expect(retry.statusCode).toBe(204);
    expect(retry.headers['idempotent-replay']).toBe('true');
  });

  it('rejects over-long keys', async () => {
    const { app } = await makeApp();
    const res = await post(app, '/items', { 'x-user': 'u1', 'idempotency-key': 'x'.repeat(200) });
    expect(res.statusCode).toBe(400);
  });

  it('1.23.6: an answer holding a temporary password is never stored (a retry runs again; nothing to replay)', async () => {
    const { app, store } = await makeApp();
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-secret' };
    const first = await post(app, '/secret', h);
    expect(first.statusCode).toBe(201);
    expect(await store.find('u1', 'k-secret')).toBeNull();
    const retry = await post(app, '/secret', h);
    expect(retry.headers['idempotent-replay']).toBeUndefined();
    expect(retry.json().meta.temporaryPassword).not.toBe(first.json().meta.temporaryPassword);
  });
});

// Review fix #27 (13 Nov 2026): a request key must never stay "in progress" for good.
describe('Idempotency-Key — nothing stays stuck', () => {
  async function appWith(store: ReturnType<typeof createMemoryIdempotencyStore>, opts: { now?: () => number; errors?: string[] } = {}) {
    const app = Fastify();
    registerIdempotency(app, {
      store,
      userIdOf: (req) => (req.headers['x-user'] as string | undefined) ?? null,
      ...(opts.now ? { now: opts.now } : {}),
      onError: (_err, what) => void opts.errors?.push(what),
    });
    let created = 0;
    app.post('/items', async (_req, reply) => reply.status(201).send({ data: { id: `item-${++created}` } }));
    return { app, count: () => created };
  }

  it('a key left pending longer than its 10-minute lease (a server that stopped mid-request) is taken over by the retry', async () => {
    let clock = Date.parse('2026-11-13T08:00:00Z');
    const store = createMemoryIdempotencyStore(() => clock);
    const { app, count } = await appWith(store, { now: () => clock });
    await store.reserve({ userId: 'u1', key: 'k-crash', method: 'POST', path: '/items' }); // nothing ever completed it
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-crash' };
    clock += 5 * 60_000;
    expect((await post(app, '/items', h)).statusCode).toBe(409); // still within the lease: maybe still running
    clock += 6 * 60_000;
    const retry = await post(app, '/items', h);
    expect(retry.statusCode).toBe(201);
    expect(count()).toBe(1);
    // …and from then on it replays like any finished request.
    const again = await post(app, '/items', h);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(count()).toBe(1);
  });

  it('a finished request is never taken over, however old', async () => {
    let clock = Date.parse('2026-11-13T08:00:00Z');
    const store = createMemoryIdempotencyStore(() => clock);
    const { app, count } = await appWith(store, { now: () => clock });
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-done' };
    await post(app, '/items', h);
    clock += 60 * 60_000;
    expect((await post(app, '/items', h)).headers['idempotent-replay']).toBe('true');
    expect(count()).toBe(1);
  });

  it('a store that fails while saving the answer: the saved work still reaches the client (logged), never a 5xx', async () => {
    const mem = createMemoryIdempotencyStore();
    const errors: string[] = [];
    let fail = true;
    const store = {
      ...mem,
      async complete(u: string, k: string, s: number, b: string) {
        if (fail) {
          fail = false;
          throw Object.assign(new Error('Connection lost'), { code: 'P1017' });
        }
        return mem.complete(u, k, s, b);
      },
    };
    const { app, count } = await appWith(store as typeof mem, { errors });
    const res = await post(app, '/items', { 'x-user': 'u1', 'idempotency-key': 'k-blip' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ data: { id: 'item-1' } });
    expect(count()).toBe(1);
    expect(errors).toEqual(['saving the answer to a repeated request']);
  });

  it('a store that fails while letting a failed request go: the 5xx answer still goes out (logged)', async () => {
    const mem = createMemoryIdempotencyStore();
    const errors: string[] = [];
    const store = { ...mem, release: async () => { throw new Error('Connection lost'); } };
    const app = Fastify();
    registerIdempotency(app, { store, userIdOf: () => 'u1', onError: (_e, what) => void errors.push(what) });
    app.post('/fail', async () => {
      throw new Error('boom');
    });
    const res = await app.inject({ method: 'POST', url: '/fail', headers: { 'idempotency-key': 'k-x' }, payload: {} });
    expect(res.statusCode).toBe(500);
    expect(errors).toEqual(['releasing a repeated request’s key']);
  });

  // Reviewer follow-ups (13 Nov 2026).
  it('a 401 answer is never stored: after signing in again, the same key runs the request', async () => {
    const store = createMemoryIdempotencyStore();
    const app = Fastify();
    registerIdempotency(app, { store, userIdOf: () => 'u1' });
    let ok = false;
    app.post('/items', async (_req, reply) => (ok ? reply.status(201).send({ data: 'made' }) : reply.status(401).send({ error: { code: 'UNAUTHORIZED' } })));
    const h = { 'idempotency-key': 'k-401' };
    expect((await app.inject({ method: 'POST', url: '/items', headers: h, payload: {} })).statusCode).toBe(401);
    expect(await store.find('u1', 'k-401')).toBeNull();
    ok = true;
    const again = await app.inject({ method: 'POST', url: '/items', headers: h, payload: {} });
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replay']).toBeUndefined();
  });

  it('the store’s occasional clean-up failing never fails the request it rode on (Prisma store, stand-in client)', async () => {
    const { vi } = await import('vitest');
    const { createPrismaIdempotencyStore } = await import('./idempotency');
    const create = vi.fn(async () => ({}));
    const deleteMany = vi.fn(async () => {
      throw new Error('Connection lost');
    });
    const store = createPrismaIdempotencyStore({ idempotencyKey: { create, deleteMany } } as never);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      await expect(store.reserve({ userId: 'u1', key: 'k', method: 'POST', path: '/x' })).resolves.toBe(true);
    } finally {
      random.mockRestore();
    }
    expect(deleteMany).toHaveBeenCalled();
  });

  it('purgeOlderThan removes old records of every kind (the daily clean-up)', async () => {
    let clock = Date.parse('2026-11-13T08:00:00Z');
    const store = createMemoryIdempotencyStore(() => clock);
    await store.reserve({ userId: 'u1', key: 'old', method: 'POST', path: '/items' });
    clock += 25 * 60 * 60_000;
    await store.reserve({ userId: 'u1', key: 'new', method: 'POST', path: '/items' });
    await store.purgeOlderThan(new Date(clock - 24 * 60 * 60_000));
    expect(await store.find('u1', 'old')).toBeNull();
    expect(await store.find('u1', 'new')).not.toBeNull();
  });
});
describe('Idempotency-Key on every write (offline app)', () => {
  const DAY = 24 * 60 * 60_000;
  async function writeApp() {
    const store = createMemoryIdempotencyStore();
    const app = Fastify();
    registerIdempotency(app, { store, userIdOf: (req) => (req.headers['x-user'] as string | undefined) ?? null });
    let runs = 0;
    for (const m of ['put', 'patch', 'delete', 'get'] as const) {
      app[m]('/x', async (_req, reply) => reply.status(200).send({ data: { run: ++runs } }));
    }
    return { app, store, runs: () => runs };
  }
  for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
    it(`${method} replay returns stored answer`, async () => {
      const { app, runs } = await writeApp();
      const h = { 'x-user': 'u1', 'idempotency-key': 'k-w' };
      const first = await app.inject({ method, url: '/x', headers: h, payload: {} });
      const second = await app.inject({ method, url: '/x', headers: h, payload: {} });
      expect(runs()).toBe(1);
      expect(second.json()).toEqual(first.json());
      expect(second.headers['idempotent-replay']).toBe('true');
    });
  }
  it('GET ignores key', async () => {
    const { app, runs } = await writeApp();
    const h = { 'x-user': 'u1', 'idempotency-key': 'k-g' };
    await app.inject({ method: 'GET', url: '/x', headers: h });
    const second = await app.inject({ method: 'GET', url: '/x', headers: h });
    expect(runs()).toBe(2);
    expect(second.headers['idempotent-replay']).toBeUndefined();
  });
  it('retentionFor: 24 h without the header, 35 d / 35 d / 90 d with it', () => {
    const plain = { headers: {} } as never;
    const off = { headers: { 'x-offline-change': '1' } } as never;
    expect(retentionFor(plain, 7)).toBe(DAY);
    expect(retentionFor(off, 7)).toBe(35 * DAY);
    expect(retentionFor(off, 30)).toBe(35 * DAY);
    expect(retentionFor(off, 14)).toBe(35 * DAY);
    expect(retentionFor(off, 0)).toBe(90 * DAY);
  });
  it('an offline change keeps its key 30 days; a plain one only 24 h', async () => {
    let clock = Date.parse('2026-12-11T08:00:00Z');
    const store = createMemoryIdempotencyStore(() => clock);
    const app = Fastify();
    registerIdempotency(app, { store, userIdOf: () => 'u1', now: () => clock });
    let runs = 0;
    app.put('/x', async () => ({ data: ++runs }));
    const call = (key: string, offline: boolean) =>
      app.inject({ method: 'PUT', url: '/x', headers: { 'idempotency-key': key, ...(offline ? { 'x-offline-change': '1' } : {}) }, payload: {} });
    await call('off', true);
    await call('on', false);
    clock += 30 * DAY;
    const offReplay = await call('off', true);
    expect(offReplay.headers['idempotent-replay']).toBe('true');
    const onAgain = await call('on', false);
    expect(onAgain.headers['idempotent-replay']).toBeUndefined();
    expect(runs).toBe(3);
    clock += 6 * DAY;
    await store.purgeExpired(new Date(clock));
    expect(await store.find('u1', 'off')).toBeNull();
  });
});

describe('Idempotency-Key — the offline.maxDays setting sets an offline change’s retention (Task 10 wiring)', () => {
  const DAY = 86_400_000;
  async function keptFor(read: () => Promise<{ enabled: boolean; maxDays: number }>): Promise<number> {
    const clock = Date.parse('2026-12-11T08:00:00Z');
    const store = createMemoryIdempotencyStore(() => clock);
    const app = Fastify();
    registerIdempotency(app, { store, userIdOf: () => 'u1', now: () => clock, offlineMaxDays: offlineMaxDaysOf(read), onError: () => {} });
    app.put('/x', async () => ({ data: 1 }));
    await app.inject({ method: 'PUT', url: '/x', headers: { 'idempotency-key': 'k', 'x-offline-change': '1' }, payload: {} });
    const rec = await store.find('u1', 'k');
    return Math.round((rec!.expiresAt!.getTime() - clock) / DAY);
  }
  it('no limit (0) keeps an offline change’s key 90 days; 30 days keeps it 35', async () => {
    expect(await keptFor(async () => ({ enabled: true, maxDays: 0 }))).toBe(90);
    expect(await keptFor(async () => ({ enabled: true, maxDays: 30 }))).toBe(35);
  });
  it('a settings read that throws falls back to 7 days (35-day retention)', async () => {
    expect(await keptFor(async () => { throw new Error('database down'); })).toBe(35);
    expect(await offlineMaxDaysOf(undefined)()).toBe(7);
  });
});
