import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import type { AuditService } from '../audit/audit-service';
import { createSecretBox } from '../settings/secret-box';
import { createMemorySmsStore } from '../sms/memory-sms-store';
import { createWhatsAppConfig } from './whatsapp-config';
import { registerWhatsAppRoutes, WA_ROUTE_WORDS } from './whatsapp-routes';
import type { WaStatusEvent } from './whatsapp-webhook';

const tokenService = createTokenService({
  accessSecret: 'wa-access',
  refreshSecret: 'wa-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const NOW = new Date('2026-12-15T08:00:00Z');
const TOKEN = 'EAAGtestTOKENabcdefghijklmnop1234567890';
const DETAILS = { phoneNumberId: '1098765432', businessAccountId: '2098765432', token: TOKEN, appSecret: 'appsecret123' };

function memoryKv() {
  let v: unknown = null;
  return { read: async () => v, write: async (x: unknown) => void (v = JSON.parse(JSON.stringify(x))), erase: async () => void (v = null) };
}

let audited: Record<string, unknown>[];
let tests: string[];
let events: WaStatusEvent[];
let phones: Map<string, string | null>;

async function makeApp() {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    return reply.status((err as { statusCode?: number }).statusCode ?? 500).send({ error: { code: 'ERR', message: (err as Error).message } });
  });
  const config = createWhatsAppConfig({ kv: memoryKv(), box: createSecretBox([{ material: 'm', info: 'i' }]), webhookUrl: 'https://api.example.com/api/v1/whatsapp/webhook', now: () => NOW });
  const store = createMemorySmsStore(() => NOW);
  await store.insert({ dedupeKey: 'x', taskId: null, userId: 'u1', kind: 'BECAME', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 't', status: 'WAITING', nextAttemptAt: NOW, channel: 'WHATSAPP' });
  await store.update(store.rows[0]!.id, { status: 'SENT', acceptedAt: NOW });
  await store.insert({ dedupeKey: 'y', taskId: null, userId: 'u1', kind: 'BECAME', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 't', status: 'WAITING', nextAttemptAt: NOW, channel: 'SMS' });
  await store.update(store.rows[1]!.id, { status: 'SENT', acceptedAt: NOW });
  await app.register(
    async (api) =>
      registerWhatsAppRoutes(api, {
        guard: createAuthGuard(tokenService),
        config,
        service: {
          sendWhatsAppTest: async (phone) => (tests.push(phone), { ok: true, blocked: false, id: 't1', reason: null }),
          applyWhatsAppStatus: async (e) => (events.push(...e), e.length),
        },
        store,
        ownPhone: async (id) => phones.get(id) ?? null,
        timeZone: 'Asia/Muscat',
        audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as unknown as AuditService,
        now: () => NOW,
      }),
    { prefix: '/api/v1' },
  );
  return app;
}

beforeEach(() => {
  audited = [];
  tests = [];
  events = [];
  phones = new Map([['a1', '+96891234567']]);
});

describe('System Settings → WhatsApp (routes)', () => {
  it('administrators only', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/whatsapp/config', headers: await bearer('e1', ['EMPLOYEE']) });
    expect(res.statusCode).toBe(403);
  });

  it('saves the details: never the token back, audited without values; then a test to the admin’s own number', async () => {
    const app = await makeApp();
    const h = await bearer('a1', ['ADMIN']);
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config', headers: h, payload: DETAILS });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain(TOKEN);
    expect(saved.body).not.toContain('appsecret123');
    expect(saved.json().data).toMatchObject({ tokenSaved: true, appSecretSaved: true, status: 'OFF' });
    expect(JSON.stringify(audited)).not.toContain(TOKEN);
    expect(audited[0]).toMatchObject({ module: 'whatsapp', action: 'whatsapp.config.update' });
    const on = await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config/enabled', headers: h, payload: { enabled: true } });
    expect(on.statusCode).toBe(409);
    const test = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/test', headers: h, payload: {} });
    expect(test.json().data).toMatchObject({ ok: true, to: '+968 ••••4567', message: WA_ROUTE_WORDS.testSent('+968 ••••4567') });
    expect(tests).toEqual(['+96891234567']);
    const on2 = await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config/enabled', headers: h, payload: { enabled: true } });
    expect(on2.json().data).toMatchObject({ enabled: true, status: 'WORKING' });
  });

  it('the test needs the admin’s own number', async () => {
    const app = await makeApp();
    const h = await bearer('a2', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config', headers: h, payload: DETAILS });
    const res = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/test', headers: h, payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe(WA_ROUTE_WORDS.noOwnPhone);
  });

  it('usage counts WhatsApp messages only', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/whatsapp/usage', headers: await bearer('a1', ['ADMIN']) });
    expect(res.json().data.today).toEqual({ accepted: 1, delivered: 0, failed: 0, blocked: 0 });
  });

  it('Meta’s webhook: the subscribe check with the verify token; reports only with a good signature', async () => {
    const app = await makeApp();
    const h = await bearer('a1', ['ADMIN']);
    const view = (await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config', headers: h, payload: DETAILS })).json().data;
    const ok = await app.inject({ method: 'GET', url: `/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${view.verifyToken}&hub.challenge=987` });
    expect([ok.statusCode, ok.body]).toEqual([200, '987']);
    const bad = await app.inject({ method: 'GET', url: '/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=987' });
    expect(bad.statusCode).toBe(403);
    const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'delivered' }] } }] }] });
    const sig = `sha256=${createHmac('sha256', 'appsecret123').update(body).digest('hex')}`;
    const unsigned = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', headers: { 'content-type': 'application/json' }, payload: body });
    expect(unsigned.statusCode).toBe(401);
    const forged = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` }, payload: body });
    expect(forged.statusCode).toBe(401);
    const good = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, payload: body });
    expect(good.statusCode).toBe(200);
    expect(events).toEqual([{ id: 'wamid.1', status: 'delivered', errorCode: null, error: null }]);
  });
});
