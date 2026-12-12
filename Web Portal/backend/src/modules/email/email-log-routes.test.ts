import { describe, it, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import type { AuditService } from '../audit/audit-service';
import { registerEmailLogRoutes, EMAIL_LOG_PAGE, EMAIL_LOG_WORDS } from './email-log-routes';
import type { EmailLogFilter, EmailLogRow } from './prisma-email-retry-store';
import type { RetryOutcome } from './email-retry';

const tokenService = createTokenService({
  accessSecret: 'mail-access',
  refreshSecret: 'mail-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const ROW: EmailLogRow = {
  id: 'e1',
  createdAt: new Date('2026-12-19T08:00:00.000Z'),
  toAddress: 'ada@contoso.test',
  subject: 'Task assigned',
  template: 'task-assigned',
  status: 'FAILED',
  attempts: 5,
  nextAttemptAt: null,
  error: 'Gave up after 5 tries.',
  canResend: true,
};

let audited: Record<string, unknown>[];
let asked: { filter: EmailLogFilter; page: { skip: number; take: number } }[];
let resent: string[];
let outcome: RetryOutcome | null;

async function makeApp() {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.status(status).send({ error: { code: 'ERR', message: (err as Error).message } });
  });
  await app.register(
    async (api) =>
      registerEmailLogRoutes(api, {
        guard: createAuthGuard(tokenService),
        reader: {
          list: async (filter, page) => (asked.push({ filter, page }), { rows: [ROW], total: 61 }),
          templates: async () => ['mention', 'task-assigned'],
          get: async (id) => (id === 'e1' ? { id, toAddress: ROW.toAddress, template: ROW.template } : null),
        },
        retrier: { resend: async (id) => (resent.push(id), outcome) },
        timeZone: 'Asia/Muscat',
        audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as unknown as AuditService,
      }),
    { prefix: '/api/v1' },
  );
  return app;
}

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  audited = [];
  asked = [];
  resent = [];
  outcome = { status: 'SENT', reason: null };
  app = await makeApp();
});

describe('GET /email-log (administrators)', () => {
  it('pages newest first with the filters, and lists the kinds of email', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/email-log?status=FAILED,QUEUED,NOPE&template=task-assigned&from=2026-12-01&to=2026-12-19&q=contoso&page=2',
      headers: await bearer('admin', ['ADMIN']),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toEqual([{ ...ROW, createdAt: ROW.createdAt.toISOString() }]);
    expect(body.meta).toEqual({ total: 61, page: 2, pageSize: EMAIL_LOG_PAGE, types: ['mention', 'task-assigned'] });
    // Days are the company's (Muscat is UTC+4): 1 Dec 00:00 there is 30 Nov 20:00 UTC; "to" includes the whole day.
    expect(asked[0]).toEqual({
      filter: { statuses: ['FAILED', 'QUEUED'], templates: ['task-assigned'], from: new Date('2026-11-30T20:00:00.000Z'), to: new Date('2026-12-19T20:00:00.000Z'), q: 'contoso' },
      page: { skip: EMAIL_LOG_PAGE, take: EMAIL_LOG_PAGE },
    });
  });

  it('is for administrators only', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/email-log', headers: await bearer('emp', ['EMPLOYEE']) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/email-log' })).statusCode).toBe(401);
  });
});

describe('POST /email-log/:id/resend (Send again)', () => {
  it('sends a failed email again and records it in the audit log', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/email-log/e1/resend', headers: await bearer('admin', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ status: 'SENT', reason: null });
    expect(resent).toEqual(['e1']);
    expect(audited).toEqual([expect.objectContaining({ userId: 'admin', module: 'email', action: 'email.resend', entityId: 'e1', newValue: { template: 'task-assigned', to: 'ada@contoso.test', status: 'SENT' } })]);
  });

  it('says so when the email can’t be sent again (not failed, or no copy kept), and audits nothing', async () => {
    outcome = null;
    const res = await app.inject({ method: 'POST', url: '/api/v1/email-log/e1/resend', headers: await bearer('admin', ['ADMIN']) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe(EMAIL_LOG_WORDS.notResendable);
    expect((await app.inject({ method: 'POST', url: '/api/v1/email-log/nope/resend', headers: await bearer('admin', ['ADMIN']) })).statusCode).toBe(404);
    expect(audited).toEqual([]);
  });

  it('is for administrators only', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/email-log/e1/resend', headers: await bearer('emp', ['EMPLOYEE']) })).statusCode).toBe(403);
    expect(resent).toEqual([]);
  });
});
