import { describe, it, expect, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import { createUsageService } from './usage-service';
import { registerUsageRoutes } from './usage-routes';

const tokenService = createTokenService({
  accessSecret: 'su-access',
  refreshSecret: 'su-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const GB = 1024 ** 3;

let app: FastifyInstance;
let audited: Record<string, unknown>[];
let asked: unknown[];

beforeEach(async () => {
  audited = [];
  asked = [];
  let state: unknown;
  const service = createUsageService({
    data: {
      fileSums: async (r) => { asked.push(r); return [{ module: 'tasks', userId: 'u1', bytes: GB, files: 4 }]; },
      people: async () => [{ id: 'u1', name: 'Hana Test', companyId: 'c1', companyName: 'Contoso' }],
      databaseBytes: async () => GB,
      days: async () => [],
      saveDay: async () => undefined,
    },
    folders: { files: async () => 2 * GB, backups: async () => 0, application: async () => 0, free: async () => null },
    kv: { read: async () => state, write: async (v) => void (state = v) },
    alertAdmins: async () => undefined,
    today: () => '2026-12-23',
  });
  app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    return reply.status((err as { statusCode?: number }).statusCode ?? 500).send({ error: { code: 'X' } });
  });
  await app.register(
    async (api) =>
      registerUsageRoutes(api, {
        service,
        guard: createAuthGuard(tokenService),
        audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as never,
      }),
    { prefix: '/api/v1' },
  );
});

describe('System Usage routes', () => {
  it('are for administrators only: nobody signed out, no manager, no employee', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/system-usage' })).statusCode).toBe(401);
    for (const roles of [['MANAGER'], ['EMPLOYEE'], ['PROJECT_MANAGER'], ['CLIENT']]) {
      expect((await app.inject({ method: 'GET', url: '/api/v1/system-usage', headers: await bearer('x', roles) })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url: '/api/v1/system-usage/plan', headers: await bearer('x', roles), payload: { planGb: 5 } })).statusCode).toBe(403);
    }
    expect(audited).toHaveLength(0);
  });

  it('an administrator reads the overview', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/system-usage', headers: await bearer('a1', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.totals.totalBytes).toBe(3 * GB);
    expect(d.modules.map((m: { module: string }) => m.module).sort()).toEqual(['database', 'other', 'tasks']);
    expect(d.plan.level).toBe('none');
  });

  it('passes the filters on, and refuses bad ones', async () => {
    const h = await bearer('a1', ['ADMIN']);
    const ok = await app.inject({ method: 'GET', url: '/api/v1/system-usage?companyId=c1&module=tasks&from=2026-12-01&to=2026-12-05', headers: h });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.filtered).toBe(true);
    expect(asked.at(-1)).toEqual({ from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-06T00:00:00Z') });
    for (const q of ['module=database', 'module=nope', 'from=yesterday', 'from=2026-13-45', 'from=2026-12-10&to=2026-12-01', `userId=${'x'.repeat(300)}`]) {
      expect((await app.inject({ method: 'GET', url: `/api/v1/system-usage?${q}`, headers: h })).statusCode, q).toBe(400);
    }
  });

  it('saves the plan size (and clears it), with a line in the audit log', async () => {
    const h = await bearer('a1', ['ADMIN']);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/system-usage/plan', headers: h, payload: { planGb: 4 } })).statusCode).toBe(200);
    const d = (await app.inject({ method: 'GET', url: '/api/v1/system-usage', headers: h })).json().data;
    expect(d.plan).toMatchObject({ planGb: 4, percent: 75, level: 'ok', leftBytes: GB });
    expect(audited[0]).toMatchObject({ module: 'system-usage', action: 'system-usage.plan', userId: 'a1', oldValue: { planGb: null }, newValue: { planGb: 4 } });
    expect((await app.inject({ method: 'PUT', url: '/api/v1/system-usage/plan', headers: h, payload: { planGb: null } })).statusCode).toBe(200);
    for (const planGb of [0, -1, 1e7, '5', undefined]) {
      expect((await app.inject({ method: 'PUT', url: '/api/v1/system-usage/plan', headers: h, payload: { planGb } })).statusCode, String(planGb)).toBe(400);
    }
  });
});
