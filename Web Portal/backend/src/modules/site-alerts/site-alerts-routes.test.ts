import { describe, it, expect, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import type { KeyValue } from '../backups/drive-connection';
import { createSiteAlerts } from './site-alerts-service';
import { registerSiteAlertRoutes } from './site-alerts-routes';

const tokenService = createTokenService({
  accessSecret: 'sa-access',
  refreshSecret: 'sa-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const memKv = (): KeyValue => {
  let v: unknown;
  return { read: async () => v, write: async (x) => void (v = x), erase: async () => void (v = undefined) };
};

let app: FastifyInstance;
let audited: Record<string, unknown>[];
let tests: string[];

beforeEach(async () => {
  audited = [];
  tests = [];
  const service = createSiteAlerts({
    settings: memKv(),
    state: memKv(),
    errors: async () => ({ server: 0, any: 0, newServer: [] }),
    watch: async () => null,
    deliver: async () => undefined,
    channels: async () => ({ sms: true, email: true }),
    test: async (userId) => {
      tests.push(userId);
      return { sms: 'sent', email: 'off' };
    },
  });
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    return reply.status((err as { statusCode?: number }).statusCode ?? 500).send({ error: { code: 'X' } });
  });
  await app.register(
    async (api) =>
      registerSiteAlertRoutes(api, {
        service,
        guard: createAuthGuard(tokenService),
        audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as never,
      }),
    { prefix: '/api/v1' },
  );
});

describe('site alert routes', () => {
  it('administrators only', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/site-alerts' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/site-alerts', headers: await bearer('u1', ['EMPLOYEE']) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/admin/site-alerts', headers: await bearer('u1', ['MANAGER']), payload: {} })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/site-alerts/test', headers: await bearer('u1', ['EMPLOYEE']) })).statusCode).toBe(403);
  });

  it('GET: the settings, the site check and the channels', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/v1/admin/site-alerts', headers: await bearer('a1', ['ADMIN']) });
    expect(r.statusCode).toBe(200);
    const d = r.json().data;
    expect(d.settings).toEqual({ on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5 });
    expect(d.watchdog.state).toBe('never');
    expect(d.watchdog.warning).toBe('The site check isn’t running — add the cron job.');
    expect(d.channels).toEqual({ sms: true, email: true });
  });

  it('PUT saves (audited, old and new values) and refuses a wrong number in plain words', async () => {
    const h = await bearer('a1', ['ADMIN']);
    const ok = await app.inject({ method: 'PUT', url: '/api/v1/admin/site-alerts', headers: h, payload: { on: false, serverErrors: 15, anyErrors: 30, newErrorRepeats: 4 } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.settings).toEqual({ on: false, serverErrors: 15, anyErrors: 30, newErrorRepeats: 4 });
    expect(audited).toEqual([
      expect.objectContaining({ userId: 'a1', module: 'settings', action: 'SITE_ALERTS_CHANGED', oldValue: { on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5 }, newValue: { on: false, serverErrors: 15, anyErrors: 30, newErrorRepeats: 4 } }),
    ]);
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/admin/site-alerts', headers: h, payload: { on: true, serverErrors: 1000, anyErrors: 30, newErrorRepeats: 4 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toBe('Server errors: a whole number from 3 to 500.');
  });

  it('POST test: to the administrator who asked, with a plain summary; a second at once is refused', async () => {
    const h = await bearer('a1', ['ADMIN']);
    const r = await app.inject({ method: 'POST', url: '/api/v1/admin/site-alerts/test', headers: h });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ sms: 'sent', email: 'off', summary: 'Test alert sent by SMS. No email: email isn’t set up on this server.' });
    expect(tests).toEqual(['a1']);
    expect(audited.at(-1)).toMatchObject({ action: 'SITE_ALERTS_TEST', userId: 'a1' });
    const again = await app.inject({ method: 'POST', url: '/api/v1/admin/site-alerts/test', headers: h });
    expect(again.statusCode).toBe(429);
    expect(again.json().error.code).toBe('TOO_SOON');
  });
});
