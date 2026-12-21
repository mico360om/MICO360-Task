import { describe, it, expect, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { createAuthGuard } from '../auth/auth-guard';
import { createTokenService } from '../auth/token-service';
import { HttpError } from '../../lib/http-errors';
import type { AuditService } from '../audit/audit-service';
import type { KeyValue } from '../backups/drive-connection';
import { createSecretBox } from '../settings/secret-box';
import { createSmsGateways } from './sms-gateways';
import { createMemorySmsStore } from './memory-sms-store';
import { inspectXlsx } from '../../lib/xlsx-inspect';
import { registerSmsRoutes, SMS_ROUTE_WORDS, type SmsPersonSettings } from './sms-routes';
import type { GatewayWebhook } from './gateway-client';

const tokenService = createTokenService({
  accessSecret: 'sms-access',
  refreshSecret: 'sms-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const NOW = new Date('2026-12-11T08:00:00Z');

function memoryKv(): KeyValue {
  let value: unknown;
  return { read: async () => value, write: async (v) => void (value = JSON.parse(JSON.stringify(v))), erase: async () => void (value = undefined) };
}

let audited: Record<string, unknown>[];
let people: Map<string, SmsPersonSettings>;
let tests: string[];
let hooks: GatewayWebhook[];
let webhooksSeen: { event: unknown; verified: boolean }[];
let kicks: number;
let healthChecks = 0;
let waOn = false;
let healthOnline: boolean | null = null;

async function makeApp() {
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'VALIDATION' } });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.status(status).send({ error: { code: 'ERR', message: (err as Error).message } });
  });
  await app.register(rateLimit, { global: true, max: 1000, timeWindow: '1 minute' });
  const store = createMemorySmsStore(() => NOW);
  const gateways = createSmsGateways({ kv: memoryKv(), reminders: memoryKv(), countries: memoryKv(), kinds: memoryKv(), box: createSecretBox([{ material: 'm', info: 'i' }]), webhookUrl: 'https://task.example.com/api/v1/sms/webhook', now: () => NOW });
  const config = gateways.main;
  await app.register(
    async (api) =>
      registerSmsRoutes(api, {
        guard: createAuthGuard(tokenService),
        config,
        gateways,
        service: {
          sendTest: async (phone, which) => (
            tests.push(which && which !== 'main' ? `${which}:${phone}` : phone),
            phone.startsWith('+971') ? { ok: false, blocked: true, id: 'b', reason: 'Not sent: country not allowed (+971)' } : phone.endsWith('0000') ? { ok: false, blocked: false, id: 'x', reason: 'The gateway refused the username or password.' } : { ok: true, blocked: false, id: 'ok', reason: null }
          ),
          applyWebhook: async (event, verified) => (webhooksSeen.push({ event, verified }), 'applied'),
        },
        gateway: {
          listWebhooks: async () => ({ ok: true, hooks }),
          registerWebhook: async (_c, h) => {
            const id = `w${hooks.length + 1}`;
            hooks.push({ id, ...h });
            return { ok: true, id };
          },
        },
        store,
        people: { get: async (id) => people.get(id) ?? null, set: async (id, v) => void people.set(id, { ...v, ...((v.kinds ?? people.get(id)?.kinds) ? { kinds: v.kinds ?? people.get(id)?.kinds } : {}) }), setPhone: async (id, e164) => void people.set(id, { ...people.get(id)!, smsPhone: e164 }) },
        lookup: { userNames: async (ids) => new Map(ids.filter((i) => i === 'u1').map((i) => [i, 'Ada Lovelace'])), taskRefs: async (ids) => new Map(ids.filter((i) => i === 't1').map((i) => [i, { key: 'ACME-7', title: 'Fix the gate' }])), findTasks: async () => [], taskProjects: async (ids) => new Map(ids.filter((i) => i === 't1').map((i) => [i, { id: 'p1', name: 'Contoso tower' }])) },
        timeZone: 'Asia/Muscat',
        audit: { async record(d: Record<string, unknown>) { audited.push(d); return {} as never; } } as unknown as AuditService,
        kick: () => void kicks++,
        whatsappOn: async () => waOn,
        now: () => NOW,
        testsPerMinute: 3,
        health: {
          view: async () => ({ gateways: [], main: { online: healthOnline, since: null, lastSeen: null, reason: null, checkedAt: null }, stuck: 0, checkedAt: null }),
          check: async () => ((healthChecks += 1), { gateways: [{ id: 'main', name: 'Main phone', isDefault: true, usable: true, online: true, since: NOW.toISOString(), lastSeen: NOW.toISOString(), reason: null, checkedAt: NOW.toISOString() }], main: { online: true, since: NOW.toISOString(), lastSeen: NOW.toISOString(), reason: null, checkedAt: NOW.toISOString() }, stuck: 0, checkedAt: NOW.toISOString() }),
        },
      }),
    { prefix: '/api/v1' },
  );
  return { app, store, config, gateways };
}

beforeEach(() => {
  audited = [];
  people = new Map([['ada', { smsPhone: null, smsUrgent: false }]]);
  tests = [];
  hooks = [];
  webhooksSeen = [];
  kicks = 0;
  healthChecks = 0;
  healthOnline = null;
});

const DETAILS = { serverUrl: 'https://api.sms-gate.app/3rdparty/v1', username: 'GATEUSER', password: 'secret-pass' };

describe('SMS routes', () => {
  it('administrators only: signed out 401, an employee 403 (the person’s own settings are open to them)', async () => {
    const { app } = await makeApp();
    const emp = await bearer('ada', ['EMPLOYEE']);
    for (const [method, url] of [['GET', '/api/v1/sms/config'], ['PUT', '/api/v1/sms/config'], ['POST', '/api/v1/sms/config/test'], ['PUT', '/api/v1/sms/config/enabled'], ['POST', '/api/v1/sms/config/webhooks'], ['GET', '/api/v1/sms/reminders'], ['PUT', '/api/v1/sms/reminders'], ['GET', '/api/v1/sms/countries'], ['PUT', '/api/v1/sms/countries'], ['GET', '/api/v1/sms/log'], ['GET', '/api/v1/sms/health'], ['GET', '/api/v1/sms/usage'], ['GET', '/api/v1/sms/gateways'], ['POST', '/api/v1/sms/gateways'], ['PUT', '/api/v1/sms/gateways/main'], ['PUT', '/api/v1/sms/gateways/main/active'], ['POST', '/api/v1/sms/gateways/main/default'], ['POST', '/api/v1/sms/gateways/main/move'], ['DELETE', '/api/v1/sms/gateways/main'], ['POST', '/api/v1/sms/gateways/main/test'], ['POST', '/api/v1/sms/gateways/main/webhooks'], ['POST', '/api/v1/sms/health/check'], ['GET', '/api/v1/sms/users/ada'], ['PUT', '/api/v1/sms/users/ada']] as const) {
      expect((await app.inject({ method, url })).statusCode, `${method} ${url}`).toBe(401);
      expect((await app.inject({ method, url, headers: emp })).statusCode, `${method} ${url}`).toBe(403);
    }
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: emp })).statusCode).toBe(200);
  });

  it('saves the details without ever answering the password; switching on needs a passed test; a change switches it off again', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain('secret-pass');
    expect(saved.json().data).toMatchObject({ configured: true, passwordSaved: true, enabled: false });
    expect(JSON.stringify(audited)).not.toContain('secret-pass');

    const early = await app.inject({ method: 'PUT', url: '/api/v1/sms/config/enabled', headers: adm, payload: { enabled: true } });
    expect(early.statusCode).toBe(409);

    const bad = await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '9123 0000' } });
    expect(bad.json().data).toMatchObject({ ok: false, reason: 'The gateway refused the username or password.' });
    expect((await app.inject({ method: 'PUT', url: '/api/v1/sms/config/enabled', headers: adm, payload: { enabled: true } })).statusCode).toBe(409);

    const ok = await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '9123 4567' } });
    expect(ok.json().data).toMatchObject({ ok: true, to: '+968 ••••4567' });
    expect(tests).toEqual(['+96891230000', '+96891234567']);
    expect(audited.filter((a) => a.action === 'sms.test').map((a) => a.newValue)).toEqual([
      { to: '+968 ••••0000', ok: false, reason: 'The gateway refused the username or password.' },
      { to: '+968 ••••4567', ok: true, reason: null },
    ]);
    expect(JSON.stringify(audited)).not.toContain('91234567');

    const on = await app.inject({ method: 'PUT', url: '/api/v1/sms/config/enabled', headers: adm, payload: { enabled: true } });
    expect(on.json().data.enabled).toBe(true);
    expect(kicks).toBe(1);

    const changed = await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: { ...DETAILS, password: 'new-pass' } });
    expect(changed.json()).toMatchObject({ data: { enabled: false, tested: false }, meta: { turnedOff: true } });
  });

  it('a test to a number that isn’t valid is refused in plain words; tests are rate-limited', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '12' } });
    expect(wrong.statusCode).toBe(400);
    for (let i = 0; i < 2; i++) await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '91234567' } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '91234567' } })).statusCode).toBe(429);
  });

  it('a test to the administrator’s own number says so (12 Dec 2026)', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    people.set('admin', { smsPhone: '+96891231337', smsUrgent: true });
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    const own = await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '9123 1337', dial: '968' } });
    expect(own.json().data).toMatchObject({ ok: true, ownNumber: true, message: 'Test sent to your own number (+968 ••••1337). Check your phone.' });
    const other = await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '9123 4567', dial: '968' } });
    expect(other.json().data).toMatchObject({ ok: true, ownNumber: false, message: 'The gateway accepted the test to +968 ••••4567. Check the phone.' });
  });

  it('an administrator’s own number of a country that isn’t allowed: the note speaks to them (12 Dec 2026)', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    people.set('admin', { smsPhone: '+971501234567', smsUrgent: true });
    const self = 'SMS is only sent to numbers in: Oman. To get SMS on your number, add its country in System Settings → SMS → Allowed countries.';
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: adm })).json().data.countryNote).toBe(self);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/users/admin', headers: adm })).json().data.countryNote).toBe(self);
    expect(SMS_ROUTE_WORDS.adminSelfCountryNote('Oman')).toBe(self);
  });

  it('phone status: read it, and “Check now” (rate-limited, audited) — 12 Dec 2026', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/health', headers: adm })).json().data.main.online).toBeNull();
    const r = await app.inject({ method: 'POST', url: '/api/v1/sms/health/check', headers: adm });
    expect(r.json().data.main).toMatchObject({ online: true });
    expect(healthChecks).toBe(1);
    expect(audited.at(-1)).toMatchObject({ module: 'sms', action: 'sms.health.check', newValue: { gateways: [{ name: 'Main phone', online: true }] } });
    for (let i = 0; i < 2; i++) await app.inject({ method: 'POST', url: '/api/v1/sms/health/check', headers: adm });
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/health/check', headers: adm })).statusCode).toBe(429);
  });

  it('usage: today, this month and last month, and a month by day, person and project (12 Dec 2026)', async () => {
    const { app, store } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    const base = { taskId: 't1', userId: 'u1', kind: 'ASSIGNED' as const, beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', nextAttemptAt: NOW };
    const a = await store.insert({ ...base, dedupeKey: 'a', status: 'DELIVERED' });
    await store.update(a!.id, { acceptedAt: new Date('2026-12-11T07:00:00Z'), deliveredAt: NOW });
    const b = await store.insert({ ...base, dedupeKey: 'b', status: 'SENT', createdAt: new Date('2026-11-20T07:00:00Z') });
    await store.update(b!.id, { acceptedAt: new Date('2026-11-20T07:00:00Z') });
    await store.insert({ ...base, dedupeKey: 'c', status: 'BLOCKED' });
    const r = await app.inject({ method: 'GET', url: '/api/v1/sms/usage', headers: adm });
    expect(r.statusCode).toBe(200);
    const d = r.json().data;
    expect(d.totals.today).toEqual({ accepted: 1, delivered: 1, failed: 0, blocked: 1 });
    expect(d.totals.thisMonth).toEqual({ accepted: 1, delivered: 1, failed: 0, blocked: 1 });
    expect(d.totals.lastMonth).toEqual({ accepted: 1, delivered: 0, failed: 0, blocked: 0 });
    expect(d.month).toBe('2026-12');
    expect(d.byPerson[0]).toMatchObject({ name: 'Ada Lovelace', accepted: 1, blocked: 1 });
    expect(d.byProject[0]).toMatchObject({ name: 'Contoso tower', accepted: 1 });
    const nov = (await app.inject({ method: 'GET', url: '/api/v1/sms/usage?month=2026-11', headers: adm })).json().data;
    expect(nov.byDay).toHaveLength(30);
    expect(nov.byDay.find((x: { day: string }) => x.day === '2026-11-20').accepted).toBe(1);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/usage?month=2026-13', headers: adm })).statusCode).toBe(400);
  });

  it('gateways: add (password never answered), edit, test, switch off, move, make default, delete — all audited without secrets (12 Dec 2026)', async () => {
    const { app, gateways } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/gateways', headers: adm })).json().data).toEqual([]);
    const a = await app.inject({ method: 'POST', url: '/api/v1/sms/gateways', headers: adm, payload: { name: 'Office phone', ...DETAILS } });
    expect(a.statusCode).toBe(200);
    expect(a.json().data).toMatchObject({ name: 'Office phone', isDefault: true, tested: false });
    const b = await app.inject({ method: 'POST', url: '/api/v1/sms/gateways', headers: adm, payload: { name: 'Site phone', serverUrl: 'https://api.sms-gate.app/3rdparty/v1', username: 'SITE', password: 'site-pass' } });
    expect(b.body).not.toContain('site-pass');
    const id = b.json().data.id as string;
    expect(audited.at(-1)).toMatchObject({ action: 'sms.gateway.add', newValue: { id, name: 'Site phone' } });
    expect(JSON.stringify(audited)).not.toContain('site-pass');
    const t = await app.inject({ method: 'POST', url: `/api/v1/sms/gateways/${id}/test`, headers: adm, payload: { phone: '9123 4567', dial: '968' } });
    expect(t.json().data).toMatchObject({ ok: true, to: '+968 ••••4567' });
    expect(tests.at(-1)).toBe(`${id}:+96891234567`);
    expect(audited.at(-1)).toMatchObject({ action: 'sms.gateway.test', newValue: { id, name: 'Site phone', ok: true } });
    expect((await gateways.list()).find((g) => g.id === id)!.tested).toBe(true);
    const e = await app.inject({ method: 'PUT', url: `/api/v1/sms/gateways/${id}`, headers: adm, payload: { name: 'Yard phone', password: 'new-pass' } });
    expect(e.json().data).toMatchObject({ name: 'Yard phone', tested: false });
    expect(audited.at(-1)).toMatchObject({ action: 'sms.gateway.update', newValue: { changed: ['name', 'password'] } });
    expect(JSON.stringify(audited)).not.toContain('new-pass');
    await app.inject({ method: 'PUT', url: `/api/v1/sms/gateways/${id}/active`, headers: adm, payload: { active: false } });
    expect(audited.at(-1)).toMatchObject({ action: 'sms.gateway.off', newValue: { name: 'Yard phone' } });
    const moved = await app.inject({ method: 'POST', url: `/api/v1/sms/gateways/${id}/move`, headers: adm, payload: { direction: 'up' } });
    expect(moved.json().data.map((g: { name: string }) => g.name)).toEqual(['Yard phone', 'Office phone']);
    const def = await app.inject({ method: 'POST', url: `/api/v1/sms/gateways/${id}/default`, headers: adm });
    expect(def.json().data[0]).toMatchObject({ name: 'Yard phone', isDefault: true, active: true });
    expect(audited.at(-1)).toMatchObject({ action: 'sms.gateway.default', newValue: { name: 'Yard phone', from: 'Office phone' } });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/sms/gateways/${id}`, headers: adm })).statusCode).toBe(409);
    const office = def.json().data[1].id as string;
    const gone = await app.inject({ method: 'DELETE', url: `/api/v1/sms/gateways/${office}`, headers: adm });
    expect(gone.json().data.map((g: { name: string }) => g.name)).toEqual(['Yard phone']);
    expect(audited.at(-1)).toMatchObject({ action: 'sms.gateway.remove', newValue: { name: 'Office phone' } });
    for (let i = 0; i < 4; i++) await app.inject({ method: 'POST', url: '/api/v1/sms/gateways', headers: adm, payload: { name: `P${i}`, ...DETAILS } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/gateways', headers: adm, payload: { name: 'Six', ...DETAILS } })).statusCode).toBe(409);
  });

  it('the log says which phone sent each message (12 Dec 2026)', async () => {
    const { app, store } = await makeApp();
    const row = await store.insert({ dedupeKey: 'g', taskId: null, userId: null, kind: 'TEST', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'SENT', nextAttemptAt: NOW });
    await store.update(row!.id, { gateway: 'g2', gatewayName: 'Site phone' });
    const r = await app.inject({ method: 'GET', url: '/api/v1/sms/log', headers: await bearer('admin', ['ADMIN']) });
    expect(r.json().data[0]).toMatchObject({ gateway: 'g2', gatewayName: 'Site phone' });
  });

  it('delivery reports from any gateway: checked with its own signing key; unsigned ones are hints while one has none', async () => {
    const { app, gateways } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: { ...DETAILS, signingKey: 'main-key' } });
    const second = (await app.inject({ method: 'POST', url: '/api/v1/sms/gateways', headers: adm, payload: { name: 'Backup phone', ...DETAILS, username: 'BACKUP', signingKey: 'backup-key' } })).json().data.id as string;
    const body = JSON.stringify({ event: 'sms:delivered', payload: { messageId: 'm9' } });
    const ts = String(Math.floor(NOW.getTime() / 1000));
    const sig = createHmac('sha256', 'backup-key').update(body + ts).digest('hex');
    const signed = await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': sig }, payload: body });
    expect(signed.statusCode).toBe(200);
    expect(webhooksSeen.at(-1)).toMatchObject({ verified: true });
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json' }, payload: body })).statusCode).toBe(401);
    // The backup phone without a key: its reports can't be signed, so an unsigned one is only a hint.
    await app.inject({ method: 'PUT', url: `/api/v1/sms/gateways/${second}`, headers: adm, payload: { signingKey: null } });
    expect((await gateways.list()).find((g) => g.id === second)!.signingKeySaved).toBe(false);
    const hint = await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json' }, payload: body });
    expect(hint.statusCode).toBe(200);
    expect(webhooksSeen.at(-1)).toMatchObject({ verified: false });
  });

  it('the test limit is per administrator, not per address', async () => {
    const { app } = await makeApp();
    const one = await bearer('admin', ['ADMIN']);
    const two = await bearer('admin2', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: one, payload: DETAILS });
    for (let i = 0; i < 3; i++) await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: one, payload: { phone: '91234567' } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: one, payload: { phone: '91234567' } })).statusCode).toBe(429);
    expect((await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: two, payload: { phone: '91234567' } })).statusCode).toBe(200);
  });

  it('registers Sent, Delivered and Failed reports once (skips ones the gateway already has)', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    hooks.push({ id: 'old', url: 'https://task.example.com/api/v1/sms/webhook', event: 'sms:delivered' });
    const r = await app.inject({ method: 'POST', url: '/api/v1/sms/config/webhooks', headers: adm });
    expect(r.json().data.webhooks.map((h: GatewayWebhook) => `${h.event}=${h.id}`)).toEqual(['sms:sent=w2', 'sms:delivered=old', 'sms:failed=w3']);
    await app.inject({ method: 'POST', url: '/api/v1/sms/config/webhooks', headers: adm });
    expect(hooks).toHaveLength(3);
  });

  it('a person sets their own number (checked, kept as +968…); SMS on needs a number', async () => {
    const { app } = await makeApp();
    const ada = await bearer('ada', ['EMPLOYEE']);
    const none = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '', smsUrgent: true } });
    expect(none.json().error.message).toBe(SMS_ROUTE_WORDS.urgentNeedsPhone);
    // 12 Dec 2026: a number must say its country — picked (dial) or typed with + and the code.
    const bare = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '9123 4567', smsUrgent: true } });
    expect(bare.statusCode).toBe(400);
    expect(bare.json().error.message).toBe('Start the number with + and the country code, e.g. +968 9123 4567.');
    const ok = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '9123 4567', smsUrgent: true, dial: '968' } });
    expect(ok.json().data).toMatchObject({ smsPhone: '+96891234567', smsUrgent: true, countryNote: null });
    // A number of a country that isn't allowed is still saved, with a note (owner).
    const uae = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '050 123 4567', dial: '971', smsUrgent: true } });
    expect(uae.json().data).toMatchObject({ smsPhone: '+971501234567', smsUrgent: true, countryNote: 'SMS is only sent to numbers in: Oman. Ask an administrator to add your country.' });
    expect(people.get('ada')?.smsPhone).toBe('+971501234567');
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: ada })).json().data.countryNote).toBe(SMS_ROUTE_WORDS.countryNote('Oman'));
    expect((await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '123', smsUrgent: false } })).statusCode).toBe(400);
  });

  it('PUT /sms/me/phone (Complete your profile): the number alone — no switch or channel changes; an empty one is refused', async () => {
    const { app } = await makeApp();
    const ada = await bearer('ada', ['EMPLOYEE']);
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/v1/sms/me/phone', headers: ada, payload });
    people.set('ada', { smsPhone: null, smsUrgent: false, urgentChannel: 'WHATSAPP', whatsappFallback: false });
    const first = await put({ phone: '9123 4567', dial: '968' });
    expect(first.json().data).toMatchObject({ smsPhone: '+96891234567', smsUrgent: false, countryNote: null });
    expect(people.get('ada')).toEqual({ smsPhone: '+96891234567', smsUrgent: false, urgentChannel: 'WHATSAPP', whatsappFallback: false });
    people.set('ada', { ...people.get('ada')!, smsUrgent: true });
    const uae = await put({ phone: '050 123 4567', dial: '971' });
    expect(uae.json().data).toMatchObject({ smsPhone: '+971501234567', smsUrgent: true, countryNote: SMS_ROUTE_WORDS.countryNote('Oman') });
    expect((await put({ phone: '', dial: '968' })).statusCode).toBe(400);
    expect((await put({ phone: '123', dial: '968' })).json().error.message).toBe('An Oman mobile number has 8 digits and starts with 7 or 9.');
    expect((await put({ phone: '+96891234567', smsUrgent: false })).statusCode).toBe(400);
    expect(people.get('ada')).toMatchObject({ smsPhone: '+971501234567', smsUrgent: true });
    expect((await app.inject({ method: 'PUT', url: '/api/v1/sms/me/phone', payload: { phone: '+96891234567' } })).statusCode).toBe(401);
  });

  it('WhatsApp (15 Dec 2026): the channel is offered while WhatsApp is on; saved only when sent', async () => {
    const { app } = await makeApp();
    const ada = await bearer('ada', ['EMPLOYEE']);
    waOn = false;
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: ada })).json().data).toMatchObject({ whatsappAvailable: false, urgentChannel: 'SMS', whatsappFallback: true });
    waOn = true;
    const r = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '+96891234567', smsUrgent: true, urgentChannel: 'WHATSAPP', whatsappFallback: false } });
    expect(r.json().data).toMatchObject({ whatsappAvailable: true, urgentChannel: 'WHATSAPP', whatsappFallback: false });
    const again = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '+96891234567', smsUrgent: true } });
    expect(again.json().data).toMatchObject({ urgentChannel: 'WHATSAPP', whatsappFallback: false });
    expect((await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: ada, payload: { smsPhone: '+96891234567', smsUrgent: true, urgentChannel: 'PIGEON' } })).statusCode).toBe(400);
    waOn = false;
  });

  it('the SMS log filters by channel', async () => {
    const { app, store } = await makeApp();
    await store.insert({ dedupeKey: 'c1', taskId: null, userId: 'u1', kind: 'BECAME', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'a', status: 'SENT', nextAttemptAt: NOW, channel: 'WHATSAPP' });
    await store.insert({ dedupeKey: 'c2', taskId: null, userId: 'u1', kind: 'BECAME', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'b', status: 'SENT', nextAttemptAt: NOW });
    const adm = await bearer('admin', ['ADMIN']);
    const wa = (await app.inject({ method: 'GET', url: '/api/v1/sms/log?channel=WHATSAPP', headers: adm })).json();
    expect(wa.data.map((r: { text: string; channel: string }) => [r.text, r.channel])).toEqual([['a', 'WHATSAPP']]);
    const sms = (await app.inject({ method: 'GET', url: '/api/v1/sms/log?channel=SMS', headers: adm })).json();
    expect(sms.data.map((r: { text: string }) => r.text)).toEqual(['b']);
  });

  it('an administrator edits someone’s number (audited masked)', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    const r = await app.inject({ method: 'PUT', url: '/api/v1/sms/users/ada', headers: adm, payload: { smsPhone: '+968 9123 4567', smsUrgent: false } });
    expect(r.json().data).toMatchObject({ smsPhone: '+96891234567', smsUrgent: false, countryNote: null });
    expect(audited.at(-1)).toMatchObject({ action: 'sms.person.update', entityId: 'ada', newValue: { phone: '+968 ••••4567', smsUrgent: false } });
    const uk = await app.inject({ method: 'PUT', url: '/api/v1/sms/users/ada', headers: adm, payload: { smsPhone: '+44 7700 900123', smsUrgent: true } });
    // An administrator is told where to add the country (owner).
    expect(uk.json().data).toMatchObject({ smsPhone: '+447700900123', countryNote: 'SMS is only sent to numbers in: Oman. To text this person, add their country in System Settings → SMS → Allowed countries.' });
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/users/ada', headers: adm })).json().data.countryNote).toBe(SMS_ROUTE_WORDS.adminCountryNote('Oman'));
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/users/nobody', headers: adm })).statusCode).toBe(404);
  });

  it('the log answers masked numbers, a page at a time', async () => {
    const { app, store } = await makeApp();
    for (let i = 0; i < 3; i++) await store.insert({ dedupeKey: `k${i}`, taskId: null, userId: null, kind: 'TEST', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'SENT', nextAttemptAt: NOW });
    const r = await app.inject({ method: 'GET', url: '/api/v1/sms/log?status=SENT&from=2026-12-11&to=2026-12-11', headers: await bearer('admin', ['ADMIN']) });
    expect(r.json().meta).toMatchObject({ total: 3, page: 1 });
    expect(r.body).not.toContain('91234567');
    expect(r.json().data[0].phone).toBe('+968 ••••4567');
  });

  it('the log keeps every SMS (no date range by default) and shows the exact text sent', async () => {
    const { app, store } = await makeApp();
    const old = new Date(NOW.getTime() - 2 * 365 * 86_400_000);
    await store.insert({ dedupeKey: 'old', taskId: null, userId: null, kind: 'TEST', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'MICO360 test message — اختبار', status: 'DELIVERED', nextAttemptAt: old, createdAt: old });
    await store.insert({ dedupeKey: 'new', taskId: null, userId: null, kind: 'TEST', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'Newer', status: 'SENT', nextAttemptAt: NOW });
    const r = await app.inject({ method: 'GET', url: '/api/v1/sms/log', headers: await bearer('admin', ['ADMIN']) });
    expect(r.json().meta.total).toBe(2);
    expect(r.json().data.map((x: { text: string }) => x.text)).toEqual(['Newer', 'MICO360 test message — اختبار']);
    // 12 Dec 2026: the not-delivered follow-up (none here).
    expect(r.json().data[0]).toMatchObject({ notDeliveredAt: null, managersTold: null, emailSentAt: null });
  });

  it('Export to Excel: the filtered log, numbers masked, administrators only, audited', async () => {
    const { app, store } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    const base = { taskId: 't1', userId: 'u1', beforeMinutes: 120, dueDay: null, phone: '+96891234567', nextAttemptAt: NOW };
    await store.insert({ ...base, dedupeKey: 'a', kind: 'BEFORE', text: 'Acme-7 Fix the Contoso gate is due in 2 h', status: 'DELIVERED', createdAt: new Date('2026-12-10T06:30:00Z') });
    await store.update((await store.list({}, { skip: 0, take: 1 })).rows[0]!.id, { attempts: 2, acceptedAt: new Date('2026-12-10T06:31:00Z'), deliveredAt: new Date('2026-12-10T06:32:00Z'), gateway: 'g2', gatewayName: 'Site phone' });
    await store.insert({ ...base, dedupeKey: 'b', kind: 'OVERDUE', text: 'Failed one', status: 'FAILED', createdAt: new Date('2026-12-10T07:00:00Z') });
    const emp = await bearer('ada', ['EMPLOYEE']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/log/export.xlsx' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/log/export.xlsx', headers: emp })).statusCode).toBe(403);
    const r = await app.inject({ method: 'GET', url: '/api/v1/sms/log/export.xlsx?status=DELIVERED', headers: adm });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.headers['content-disposition']).toBe('attachment; filename="SMS log 11 Dec 2026.xlsx"');
    const { text, parts } = inspectXlsx(r.rawPayload);
    const cells = text[0]!;
    for (const h of ['Made', 'To', 'Person', 'Task', 'What', 'Message', 'Status', 'Reason', 'Attempts', 'Accepted', 'Sent', 'Delivered', 'Failed', 'Cancelled', 'Gateway']) expect(cells).toContain(h);
    expect(cells).toContain('+968 ••••4567');
    expect(cells).toContain('Ada Lovelace');
    expect(cells).toContain('ACME-7 Fix the gate');
    expect(cells).toContain('2 h before due');
    expect(cells).toContain('Acme-7 Fix the Contoso gate is due in 2 h');
    expect(cells).toContain('Delivered');
    expect(cells).toContain('Site phone');
    expect(cells).not.toContain('Failed one');
    expect(cells).toEqual(expect.arrayContaining(['Status: Delivered', 'Made 11 Dec 2026, 12:00']));
    expect([...parts.values()].join('')).not.toContain('91234567');
    expect(audited.at(-1)).toMatchObject({ module: 'sms', action: 'sms.log.export', newValue: { rows: 1, filters: { status: 'DELIVERED' } } });
  });

  it('delivery reports: with a signing key only signed ones count; without, they are hints', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    const body = JSON.stringify({ event: 'sms:delivered', payload: { messageId: 'm1' } });
    const hint = await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json' }, payload: body });
    expect(hint.statusCode).toBe(200);
    expect(webhooksSeen.at(-1)).toMatchObject({ verified: false });
    // The same answer whether or not the message is ours (nothing to learn by guessing ids).
    expect(hint.json()).toEqual({ data: { received: true } });

    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: { ...DETAILS, signingKey: 'sign-key' } });
    const unsigned = await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json' }, payload: body });
    expect(unsigned.statusCode).toBe(401);
    const ts = String(Math.floor(NOW.getTime() / 1000));
    const sig = createHmac('sha256', 'sign-key').update(body + ts).digest('hex');
    const signed = await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': sig }, payload: body });
    expect(signed.statusCode).toBe(200);
    expect(webhooksSeen.at(-1)).toMatchObject({ verified: true, event: { event: 'sms:delivered', payload: { messageId: 'm1' } } });
    const forged = await app.inject({ method: 'POST', url: '/api/v1/sms/webhook', headers: { 'content-type': 'application/json', 'x-timestamp': ts, 'x-signature': sig }, payload: body.replace('m1', 'm2') });
    expect(forged.statusCode).toBe(401);
    expect(webhooksSeen).toHaveLength(2);
  });

  it('allowed countries: Oman by default; an administrator changes them (audited); an empty list is refused', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/countries', headers: adm })).json().data).toEqual({ countries: ['OM'] });
    const empty = await app.inject({ method: 'PUT', url: '/api/v1/sms/countries', headers: adm, payload: { countries: [] } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.message).toBe('Pick at least one country.');
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/sms/countries', headers: adm, payload: { countries: ['GB', 'OM'] } });
    expect(saved.json().data).toEqual({ countries: ['OM', 'GB'] });
    expect(audited.at(-1)).toMatchObject({ module: 'sms', action: 'sms.countries.update', oldValue: { countries: ['OM'] }, newValue: { countries: ['OM', 'GB'] } });
    // Saving the same list again changes nothing and isn't audited again.
    const n = audited.length;
    await app.inject({ method: 'PUT', url: '/api/v1/sms/countries', headers: adm, payload: { countries: ['OM', 'GB'] } });
    expect(audited).toHaveLength(n);
    // A number's note names every allowed country.
    people.set('ada', { smsPhone: '+971501234567', smsUrgent: true });
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/users/ada', headers: adm })).json().data.countryNote).toBe(SMS_ROUTE_WORDS.adminCountryNote('Oman, United Kingdom'));
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: await bearer('ada', ['EMPLOYEE']) })).json().data.countryNote).toBe(SMS_ROUTE_WORDS.countryNote('Oman, United Kingdom'));
  });

  it('a test SMS to a number whose country isn’t allowed is refused in plain words (and audited)', async () => {
    const { app } = await makeApp();
    const adm = await bearer('admin', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    const r = await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '050 123 4567', dial: '971' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toBe('This number’s country isn’t allowed for SMS. Add it in Allowed countries first.');
    expect(SMS_ROUTE_WORDS.testCountry).toBe(r.json().error.message);
    expect(audited.at(-1)).toMatchObject({ action: 'sms.test', newValue: { to: '+971 ••••4567', ok: false, reason: 'Not sent: country not allowed (+971)' } });
  });
});

describe('More SMS (12 Dec 2026): what sends an SMS, and the person’s own switches', () => {
  it('administrators read and save one switch per kind (new kinds off, sign-in code on); audited; employees 403', async () => {
    const { app } = await makeApp();
    const admin = await bearer('boss', ['ADMIN']);
    const emp = await bearer('ada', ['EMPLOYEE']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/kinds', headers: emp })).statusCode).toBe(403);
    const read = await app.inject({ method: 'GET', url: '/api/v1/sms/kinds', headers: admin });
    expect(read.json().data).toEqual({ meeting: false, signIn: true, approval: false, urgentOverdue: false, system: false, rule: false, approvalHours: 24 });
    const body = { meeting: true, signIn: true, approval: true, urgentOverdue: false, system: true, rule: true, approvalHours: 8 };
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/sms/kinds', headers: admin, payload: body });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toEqual(body);
    expect(audited.at(-1)).toMatchObject({ action: 'sms.kinds.update', newValue: body });
    expect(kicks).toBe(1);
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/sms/kinds', headers: admin, payload: { ...body, approvalHours: 5 } });
    expect(bad.statusCode).toBe(400);
    // Automatic rules (16 Dec 2026): a page from before rule texts leaves "rule" out — it keeps its saved value.
    const { rule: _rule, ...older } = body;
    void _rule;
    const kept = await app.inject({ method: 'PUT', url: '/api/v1/sms/kinds', headers: admin, payload: { ...older, meeting: false } });
    expect(kept.json().data).toEqual({ ...body, meeting: false, rule: true });
  });

  it('a person turns their own kinds off and on (default on); only administrators change system alerts', async () => {
    const { app } = await makeApp();
    const emp = await bearer('ada', ['EMPLOYEE']);
    const me = await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: emp });
    expect(me.json().data.kinds).toEqual({ smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true });
    const r = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: emp, payload: { smsPhone: null, smsUrgent: false, kinds: { smsMeeting: false, smsApproval: true, smsUrgentOverdue: false, smsSystem: false, smsRule: false } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.kinds).toEqual({ smsMeeting: false, smsApproval: true, smsUrgentOverdue: false, smsSystem: true, smsRule: false });
    expect(people.get('ada')!.kinds).toEqual({ smsMeeting: false, smsApproval: true, smsUrgentOverdue: false, smsSystem: true, smsRule: false });
    // A page from before rule texts leaves smsRule out: it stays as it was.
    const older = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: emp, payload: { smsPhone: null, smsUrgent: false, kinds: { smsMeeting: false, smsApproval: true, smsUrgentOverdue: false } } });
    expect(older.json().data.kinds.smsRule).toBe(false);
    const admin = await bearer('boss', ['ADMIN']);
    people.set('boss', { smsPhone: null, smsUrgent: false });
    const a = await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: admin, payload: { smsPhone: null, smsUrgent: false, kinds: { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: false } } });
    expect(a.json().data.kinds.smsSystem).toBe(false);
    // Saving without the switches leaves them.
    await app.inject({ method: 'PUT', url: '/api/v1/sms/me', headers: emp, payload: { smsPhone: null, smsUrgent: false } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: emp })).json().data.kinds.smsMeeting).toBe(false);
  });
});

describe('GET /sms/me: what applies to this site (My settings v2, Dec 2026)', () => {
  it('says whether SMS goes out at all, and which extra kinds the administrator turned on', async () => {
    const { app } = await makeApp();
    const ada = await bearer('ada', ['EMPLOYEE']);
    const off = (await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: ada })).json().data;
    expect(off.smsAvailable).toBe(false);
    expect(off.kindsOn).toMatchObject({ meeting: expect.any(Boolean), approval: expect.any(Boolean), urgentOverdue: expect.any(Boolean) });
    const adm = await bearer('admin', ['ADMIN']);
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config', headers: adm, payload: DETAILS });
    await app.inject({ method: 'POST', url: '/api/v1/sms/config/test', headers: adm, payload: { phone: '9123 4567' } });
    await app.inject({ method: 'PUT', url: '/api/v1/sms/config/enabled', headers: adm, payload: { enabled: true } });
    await app.inject({ method: 'PUT', url: '/api/v1/sms/kinds', headers: adm, payload: { meeting: true, signIn: false, approval: false, urgentOverdue: true, system: false, rule: true, approvalHours: 8 } });
    const on = (await app.inject({ method: 'GET', url: '/api/v1/sms/me', headers: ada })).json().data;
    expect(on.smsAvailable).toBe(true);
    expect(on.kindsOn).toEqual({ meeting: true, approval: false, urgentOverdue: true, rule: true });
    // The admin's view of someone else's settings doesn't carry them.
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/users/ada', headers: adm })).json().data).not.toHaveProperty('smsAvailable');
  });
});
