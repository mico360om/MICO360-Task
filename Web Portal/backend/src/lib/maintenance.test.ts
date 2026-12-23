import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { createMaintenance, openWhilePaused, registerMaintenance, RESTORE_STATUS_PATH } from './maintenance';

async function site() {
  const maintenance = createMaintenance();
  const state = { restoring: false, stuck: false };
  const app = Fastify();
  registerMaintenance(app, maintenance, () => state);
  let release: (() => void) | null = null;
  app.get('/api/v1/health', async () => ({ data: { status: 'ok' } }));
  app.get('/api/v1/tasks', async () => ({ data: ['secret task'] }));
  app.post('/api/v1/auth/login', async () => ({ data: 'token' }));
  app.get('/api/v1/slow', async () => {
    await new Promise<void>((r) => (release = r));
    return { data: 'done' };
  });
  app.get('/assets/app.js', async () => 'js');
  app.get('/uploads/a.png', async () => 'png');
  await app.ready();
  return { app, maintenance, state, release: () => release?.() };
}

describe('the site paused for a restore', () => {
  it('answers as usual while not paused', async () => {
    const { app } = await site();
    expect((await app.inject({ url: '/api/v1/tasks' })).statusCode).toBe(200);
    expect((await app.inject({ url: RESTORE_STATUS_PATH })).json()).toEqual({ data: { restoring: false, stuck: false } });
  });

  it('while paused every API request gets 503 with a plain message — signed in or not, reading or writing', async () => {
    const { app, maintenance } = await site();
    maintenance.pause();
    for (const [method, url] of [['GET', '/api/v1/tasks'], ['POST', '/api/v1/auth/login'], ['GET', '/api/v1/tasks?x=/api/v1/health'], ['GET', '/api/v1/nothing-here']] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: { code: 'SITE_RESTORING', message: 'The site is being restored. Please wait a few minutes.' } });
      expect(res.headers['retry-after']).toBe('30');
      expect(res.body).not.toContain('secret');
    }
  });

  it('the liveness check, the restore status and the website’s own files still answer while paused', async () => {
    const { app, maintenance, state } = await site();
    maintenance.pause();
    expect((await app.inject({ url: '/api/v1/health' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/assets/app.js' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/uploads/a.png' })).statusCode).toBe(200);
    expect((await app.inject({ url: RESTORE_STATUS_PATH })).json()).toEqual({ data: { restoring: true, stuck: false } });
    state.stuck = true;
    expect((await app.inject({ url: `${RESTORE_STATUS_PATH}?t=1` })).json()).toEqual({ data: { restoring: true, stuck: true } });
    expect(openWhilePaused('/api/v1/healthz')).toBe(false);
    expect(openWhilePaused('/api/v1/health/../tasks')).toBe(false);
  });

  it('opens again at resume, and tells its listeners', async () => {
    const { app, maintenance } = await site();
    let told = 0;
    maintenance.onResume(() => (told += 1));
    maintenance.onResume(() => {
      throw new Error('a listener that fails');
    });
    maintenance.pause();
    maintenance.resume();
    expect(maintenance.paused).toBe(false);
    expect(told).toBe(1);
    expect((await app.inject({ url: '/api/v1/tasks' })).statusCode).toBe(200);
  });

  it('waits for the requests that began before the pause (at most the grace time)', async () => {
    const { app, maintenance, release } = await site();
    const slow = app.inject({ url: '/api/v1/slow' });
    await new Promise((r) => setTimeout(r, 30));
    expect(maintenance.inFlight).toBe(1);
    maintenance.pause();
    const started = Date.now();
    await maintenance.drained(120);
    expect(Date.now() - started).toBeGreaterThanOrEqual(100); // still in flight: the grace time ran out
    release();
    expect((await slow).statusCode).toBe(200);
    await maintenance.drained(1000);
    expect(maintenance.inFlight).toBe(0);
  });
});
