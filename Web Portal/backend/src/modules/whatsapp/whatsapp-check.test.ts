import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import { createSecretBox } from '../settings/secret-box';
import { createMemorySmsStore } from '../sms/memory-sms-store';
import { SMS_WORDS } from '../sms/sms-service';
import { createWhatsAppClient, WA_WORDS, type WaCheckResult } from './whatsapp-client';
import { createWhatsAppConfig } from './whatsapp-config';
import { registerWhatsAppRoutes, WA_ROUTE_WORDS } from './whatsapp-routes';

/**
 * System Settings → WhatsApp page (16 Dec 2026): "Check connection" (Meta reads back the phone number's name and
 * quality, and the business account's templates with their approval), the last test's result (also a failure), the
 * recent WhatsApp messages and each template's last send, and usage for the last 30 days with SMS fallbacks.
 */

const TOKEN = 'EAAGtestTOKENabcdefghijklmnop1234567890';
const DETAILS = { phoneNumberId: '1098765432', businessAccountId: '2098765432', token: TOKEN };
const NOW = new Date('2026-12-16T08:00:00Z');

function memoryKv() {
  let v: unknown = null;
  return { read: async () => v, write: async (x: unknown) => void (v = JSON.parse(JSON.stringify(x))), erase: async () => void (v = null), peek: () => v };
}
const box = () => createSecretBox([{ material: 'check-secret', info: 'wa-check' }]);

const fakeFetch = (routes: Record<string, { status: number; body: unknown }>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k));
    const r = key ? routes[key]! : { status: 404, body: { error: { code: 100, message: 'Unknown path' } } };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
};

describe('WhatsApp client: Check connection', () => {
  it('reads the phone number’s name, number and quality, and the templates — the token only in the header', async () => {
    const f = fakeFetch({
      '/1098765432?': { status: 200, body: { id: '1098765432', display_phone_number: '+968 9123 4567', verified_name: 'Contoso Projects', quality_rating: 'GREEN' } },
      '/2098765432/message_templates': {
        status: 200,
        body: { data: [{ name: 'mico360_super_urgent', language: 'en', status: 'APPROVED', category: 'UTILITY' }, { name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }, { name: 'mico360_meeting_soon', language: 'en', status: 'PENDING', category: 'UTILITY' }] },
      },
    });
    const client = createWhatsAppClient({ graphUrl: 'http://meta.test/v21.0', fetchFn: f.fetchFn });
    const r = await client.checkConnection({ ...DETAILS });
    expect(r).toEqual({
      ok: true,
      displayPhoneNumber: '+968 9123 4567',
      verifiedName: 'Contoso Projects',
      qualityRating: 'GREEN',
      templates: [
        { name: 'mico360_super_urgent', language: 'en', status: 'APPROVED', category: 'UTILITY' },
        { name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' },
        { name: 'mico360_meeting_soon', language: 'en', status: 'PENDING', category: 'UTILITY' },
      ],
      templatesReason: null,
    });
    expect(f.calls.map((c) => c.url)).toEqual([
      'http://meta.test/v21.0/1098765432?fields=display_phone_number,verified_name,quality_rating',
      'http://meta.test/v21.0/2098765432/message_templates?fields=name,language,status,category&limit=200',
    ]);
    for (const c of f.calls) {
      expect(c.url).not.toContain(TOKEN);
      expect((c.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
      expect(c.init.method ?? 'GET').toBe('GET');
    }
  });

  it('a refused token, a wrong phone number ID and no answer are plain words', async () => {
    const bad = createWhatsAppClient({ graphUrl: 'http://meta.test/v21.0', fetchFn: fakeFetch({ '/1098765432?': { status: 401, body: { error: { code: 190, message: 'Invalid OAuth access token.' } } } }).fetchFn });
    expect(await bad.checkConnection(DETAILS)).toMatchObject({ ok: false, reason: WA_WORDS.token });
    const wrong = createWhatsAppClient({ graphUrl: 'http://meta.test/v21.0', fetchFn: fakeFetch({ '/1098765432?': { status: 400, body: { error: { code: 100, message: 'Unsupported get request. Object with ID does not exist' } } } }).fetchFn });
    expect(await wrong.checkConnection(DETAILS)).toMatchObject({ ok: false, reason: WA_WORDS.wrongPhoneId });
    const down = createWhatsAppClient({ graphUrl: 'http://meta.test/v21.0', fetchFn: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch });
    expect(await down.checkConnection(DETAILS)).toMatchObject({ ok: false, reason: WA_WORDS.noAnswer });
  });

  it('the phone number answers but the templates can’t be read: still connected, the templates reason says why', async () => {
    const f = fakeFetch({
      '/1098765432?': { status: 200, body: { display_phone_number: '+968 9123 4567', verified_name: 'Contoso', quality_rating: 'UNKNOWN' } },
      '/2098765432/message_templates': { status: 400, body: { error: { code: 100, message: 'Object does not exist' } } },
    });
    const r = await createWhatsAppClient({ graphUrl: 'http://meta.test/v21.0', fetchFn: f.fetchFn }).checkConnection(DETAILS);
    expect(r).toMatchObject({ ok: true, verifiedName: 'Contoso', templates: null, templatesReason: WA_WORDS.wrongBusinessId });
  });
});

describe('WhatsApp config: last check and last test', () => {
  const okCheck: WaCheckResult = { ok: true, displayPhoneNumber: '+968 9123 4567', verifiedName: 'Contoso', qualityRating: 'GREEN', templates: [], templatesReason: null };

  it('keeps the last check for the current details only; changing a detail forgets it', async () => {
    const kv = memoryKv();
    const config = createWhatsAppConfig({ kv, box: box(), webhookUrl: 'https://x.test/hook', now: () => NOW });
    await config.save(DETAILS, 'a1');
    await config.recordCheck(okCheck, await config.detailsId());
    expect((await config.view()).check).toMatchObject({ ok: true, verifiedName: 'Contoso', qualityRating: 'GREEN', at: NOW.toISOString() });
    expect(JSON.stringify(kv.peek())).not.toContain(TOKEN);
    await config.save({ ...DETAILS, phoneNumberId: '1098765433' }, 'a1');
    expect((await config.view()).check).toBeNull();
  });

  it('a check for details that changed meanwhile is not kept', async () => {
    const config = createWhatsAppConfig({ kv: memoryKv(), box: box(), webhookUrl: 'https://x.test/hook', now: () => NOW });
    await config.save(DETAILS, 'a1');
    await config.recordCheck(okCheck, 'old-details');
    expect((await config.view()).check).toBeNull();
  });

  it('remembers a failed test too (the page shows why), but only a passed one allows switching on', async () => {
    const config = createWhatsAppConfig({ kv: memoryKv(), box: box(), webhookUrl: 'https://x.test/hook', now: () => NOW });
    await config.save(DETAILS, 'a1');
    await config.recordTest(false, '+968 ••••4567', await config.detailsId(), WA_WORDS.notTestNumber);
    const v = await config.view();
    expect(v.tested).toBe(false);
    expect(v.lastTest).toEqual({ ok: false, at: NOW.toISOString(), to: '+968 ••••4567', reason: WA_WORDS.notTestNumber });
    await config.recordTest(true, '+968 ••••4567', await config.detailsId(), null);
    expect((await config.view()).lastTest).toEqual({ ok: true, at: NOW.toISOString(), to: '+968 ••••4567', reason: null });
    expect((await config.view()).tested).toBe(true);
  });

  it('the credentials for a check include the business account ID', async () => {
    const config = createWhatsAppConfig({ kv: memoryKv(), box: box(), webhookUrl: 'https://x.test/hook', now: () => NOW });
    expect(await config.checkCredentials()).toBeNull();
    await config.save(DETAILS, 'a1');
    expect(await config.checkCredentials()).toEqual(DETAILS);
  });
});

const tokenService = createTokenService({
  accessSecret: 'wa-access',
  refreshSecret: 'wa-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

async function makeApp(checkAnswer: WaCheckResult) {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    return reply.status(500).send({ error: { code: 'ERR', message: (err as Error).message } });
  });
  const config = createWhatsAppConfig({ kv: memoryKv(), box: box(), webhookUrl: 'https://x.test/hook', now: () => NOW });
  const store = createMemorySmsStore(() => NOW);
  const day = 86_400_000;
  const add = async (key: string, kind: string, status: string, at: Date, extra: Record<string, unknown> = {}) => {
    const row = await store.insert({ dedupeKey: key, taskId: null, userId: 'u1', kind: kind as never, beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'secret text', status: 'WAITING', nextAttemptAt: at, channel: 'WHATSAPP', createdAt: at });
    await store.update(row!.id, { status: status as never, ...(status === 'FAILED' ? { failedAt: at } : { acceptedAt: at }), ...extra });
  };
  await add('a', 'BECAME', 'DELIVERED', new Date(NOW.getTime() - 2 * day), { deliveredAt: NOW });
  await add('b', 'MEETING', 'FAILED', new Date(NOW.getTime() - 1 * day), { reason: SMS_WORDS.waFallback(WA_WORDS.notOnWhatsApp) });
  await add('c', 'BECAME', 'FAILED', new Date(NOW.getTime() - 3600_000), { reason: SMS_WORDS.waFailed(WA_WORDS.template('mico360_super_urgent', 'en')) });
  await add('d', 'BECAME', 'SENT', new Date(NOW.getTime() - 40 * day));
  const sms = await store.insert({ dedupeKey: 's', taskId: null, userId: 'u1', kind: 'BECAME', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 't', status: 'WAITING', nextAttemptAt: NOW, channel: 'SMS' });
  await store.update(sms!.id, { status: 'SENT', acceptedAt: NOW });
  const checks: unknown[] = [];
  const audited: Record<string, unknown>[] = [];
  await app.register(
    async (api) =>
      registerWhatsAppRoutes(api, {
        guard: createAuthGuard(tokenService),
        config,
        service: { sendWhatsAppTest: async () => ({ ok: false, blocked: false, id: 't', reason: WA_WORDS.notTestNumber }), applyWhatsAppStatus: async () => 0 },
        client: { checkConnection: async (c) => (checks.push(c), checkAnswer) },
        store,
        ownPhone: async () => '+96891234567',
        userNames: async (ids) => new Map(ids.map((id) => [id, 'Mariam Contoso'])),
        timeZone: 'Asia/Muscat',
        audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as never,
        now: () => NOW,
      }),
    { prefix: '/api/v1' },
  );
  return { app, checks, audited, config };
}

describe('System Settings → WhatsApp: check, recent messages, usage (routes)', () => {
  const ok: WaCheckResult = { ok: true, displayPhoneNumber: '+968 9123 4567', verifiedName: 'Contoso', qualityRating: 'YELLOW', templates: [{ name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }], templatesReason: null };

  it('Check connection: administrators only, needs saved details, audited without the token, kept on the page', async () => {
    const { app, checks, audited } = await makeApp(ok);
    const h = await bearer('a1', ['ADMIN']);
    expect((await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/check', headers: await bearer('e1', ['EMPLOYEE']), payload: {} })).statusCode).toBe(403);
    const before = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/check', headers: h, payload: {} });
    expect([before.statusCode, before.json().error.message]).toEqual([409, WA_ROUTE_WORDS.notSaved]);
    await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config', headers: h, payload: DETAILS });
    const res = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/check', headers: h, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(TOKEN);
    expect(res.json().data.check).toMatchObject({ ok: true, verifiedName: 'Contoso', qualityRating: 'YELLOW' });
    expect(res.json().data.view.check).toMatchObject({ ok: true, displayPhoneNumber: '+968 9123 4567' });
    expect(checks).toEqual([DETAILS]);
    expect(audited.at(-1)).toMatchObject({ module: 'whatsapp', action: 'whatsapp.check', newValue: { ok: true, reason: null } });
    expect(JSON.stringify(audited)).not.toContain(TOKEN);
  });

  it('Check connection is limited like the test (5 a minute)', async () => {
    const { app } = await makeApp(ok);
    const h = await bearer('a1', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config', headers: h, payload: DETAILS });
    for (let i = 0; i < 5; i++) expect((await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/check', headers: h, payload: {} })).statusCode).toBe(200);
    const sixth = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/check', headers: h, payload: {} });
    expect(sixth.statusCode).toBe(429);
  });

  it('a failed test is shown on the page afterwards (lastTest)', async () => {
    const { app } = await makeApp(ok);
    const h = await bearer('a1', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/whatsapp/config', headers: h, payload: DETAILS });
    await app.inject({ method: 'POST', url: '/api/v1/whatsapp/config/test', headers: h, payload: {} });
    const v = (await app.inject({ method: 'GET', url: '/api/v1/whatsapp/config', headers: h })).json().data;
    expect(v.lastTest).toMatchObject({ ok: false, to: '+968 ••••4567', reason: WA_WORDS.notTestNumber });
  });

  it('recent: the last WhatsApp messages (numbers masked, no text) and each template’s last send', async () => {
    const { app } = await makeApp(ok);
    const res = await app.inject({ method: 'GET', url: '/api/v1/whatsapp/recent', headers: await bearer('a1', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(res.body).not.toContain('91234567');
    expect(res.body).not.toContain('secret text');
    expect(d.messages).toHaveLength(4);
    expect(d.messages[0]).toMatchObject({ kind: 'BECAME', template: 'superUrgent', status: 'FAILED', userName: 'Mariam Contoso', phone: '+968 ••••4567' });
    expect(d.templates.superUrgent).toMatchObject({ ok: false, reason: SMS_WORDS.waFailed(WA_WORDS.template('mico360_super_urgent', 'en')) });
    expect(d.templates.meeting).toMatchObject({ ok: false });
    expect(d.templates.approval).toBeNull();
    expect((await app.inject({ method: 'GET', url: '/api/v1/whatsapp/recent', headers: await bearer('e1', ['EMPLOYEE']) })).statusCode).toBe(403);
  });

  it('usage: the last 30 days with failures and SMS fallbacks, WhatsApp only', async () => {
    const { app } = await makeApp(ok);
    const d = (await app.inject({ method: 'GET', url: '/api/v1/whatsapp/usage', headers: await bearer('a1', ['ADMIN']) })).json().data;
    expect(d.last30Days).toEqual({ accepted: 1, delivered: 1, failed: 2, blocked: 0, fallback: 1 });
    expect(d.thisMonth.accepted).toBe(1);
  });
});
