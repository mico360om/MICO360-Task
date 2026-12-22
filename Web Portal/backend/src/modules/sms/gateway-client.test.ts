import { describe, expect, it, vi } from 'vitest';
import { createGatewayClient, GATEWAY_WORDS, gatewayFetch, gatewayUrl } from './gateway-client';

const cfg = { serverUrl: 'https://api.sms-gate.app/3rdparty/v1/', username: 'ABCD', password: 'p@ss' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('gateway client', () => {
  it('joins the server address and the path', () => {
    expect(gatewayUrl('https://api.sms-gate.app/3rdparty/v1/', '/messages')).toBe('https://api.sms-gate.app/3rdparty/v1/messages');
    expect(gatewayUrl('http://192.168.1.5:8080', 'messages/abc')).toBe('http://192.168.1.5:8080/messages/abc');
  });

  it('sends with Basic sign-in, our id and a delivery report (202 = accepted)', async () => {
    const fetch = vi.fn(async () => json(202, { id: 'm1', state: 'Pending', recipients: [{ phoneNumber: '+96891234567', state: 'Pending' }] }));
    const client = createGatewayClient({ fetch });
    const r = await client.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi', ttlSeconds: 3600 });
    expect(r).toEqual({ ok: true, state: 'Pending' });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.sms-gate.app/3rdparty/v1/messages');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from('ABCD:p@ss').toString('base64')}`);
    expect(JSON.parse(init.body as string)).toEqual({ id: 'm1', phoneNumbers: ['+96891234567'], textMessage: { text: 'Hi' }, withDeliveryReport: true, ttl: 3600 });
  });

  it('takes a 409 on a resend (same id) as accepted', async () => {
    const client = createGatewayClient({ fetch: async () => json(409, { message: 'already exists' }) });
    expect(await client.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' })).toEqual({ ok: true, state: 'Pending' });
  });

  it('says a refused sign-in plainly and retries it', async () => {
    const client = createGatewayClient({ fetch: async () => json(401, { message: 'unauthorized' }) });
    expect(await client.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' })).toEqual({ ok: false, retry: true, status: 401, reason: 'The gateway refused the username or password.' });
  });

  it('retries a full queue (503)', async () => {
    const client = createGatewayClient({ fetch: async () => json(503, { message: 'QueueLimitExceeded' }) });
    expect(await client.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' })).toEqual({ ok: false, retry: true, status: 503, reason: 'The gateway’s queue is full (is the phone online?).' });
  });

  it('fails a refused message at once, never repeating the number', async () => {
    const client = createGatewayClient({ fetch: async () => json(400, { message: 'invalid phone number +96891234567' }) });
    const r = await client.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' });
    expect(r).toEqual({ ok: false, retry: false, status: 400, reason: 'The gateway refused the message: invalid phone number ••••.' });
  });

  it('retries a network error and a timeout', async () => {
    const down = createGatewayClient({ fetch: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } });
    expect(await down.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' })).toEqual({ ok: false, retry: true, reason: 'Couldn’t reach the gateway (ECONNREFUSED).' });
    const slow = createGatewayClient({
      timeoutMs: 20,
      fetch: (_u, init) => new Promise((_r, reject) => (init as RequestInit).signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    });
    expect(await slow.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' })).toEqual({ ok: false, retry: true, reason: 'The gateway didn’t answer in time.' });
  });

  it('reads a message’s state, with its recipient’s error', async () => {
    const fetch = vi.fn(async () => json(200, { id: 'm1', state: 'Failed', recipients: [{ phoneNumber: '+96891234567', state: 'Failed', error: 'RESULT_ERROR_NO_SERVICE' }] }));
    const client = createGatewayClient({ fetch });
    expect(await client.status(cfg, 'm1')).toEqual({ ok: true, state: 'Failed', error: 'RESULT_ERROR_NO_SERVICE' });
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('https://api.sms-gate.app/3rdparty/v1/messages/m1');
    const missing = createGatewayClient({ fetch: async () => json(404, {}) });
    expect(await missing.status(cfg, 'm1')).toEqual({ ok: false, retry: false, status: 404, notFound: true, reason: 'The gateway doesn’t know this message.' });
  });

  it('lists and registers webhooks', async () => {
    const fetch = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(201, { id: 'w9', url: 'https://x/sms/webhook', event: 'sms:sent' }) : json(200, [{ id: 'w1', url: 'https://x/sms/webhook', event: 'sms:failed' }]),
    );
    const client = createGatewayClient({ fetch });
    expect(await client.listWebhooks(cfg)).toEqual({ ok: true, hooks: [{ id: 'w1', url: 'https://x/sms/webhook', event: 'sms:failed' }] });
    expect(await client.registerWebhook(cfg, { url: 'https://x/sms/webhook', event: 'sms:sent' })).toEqual({ ok: true, id: 'w9' });
    expect(JSON.parse((fetch.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).toEqual({ url: 'https://x/sms/webhook', event: 'sms:sent' });
  });
});

describe('gateway client: is the phone online? (12 Dec 2026)', () => {
  const at = new Date('2026-12-12T10:00:00Z');
  it('cloud / private server: GET devices — online when a phone was seen in the last 30 minutes', async () => {
    const fetch = vi.fn(async () => json(200, [{ id: 'd1', name: 'Office phone', lastSeen: '2026-12-12T09:57:00Z' }, { id: 'd2', lastSeen: '2026-12-01T09:00:00Z' }]));
    const client = createGatewayClient({ fetch });
    expect(await client.health(cfg, at)).toEqual({ ok: true, online: true, lastSeen: '2026-12-12T09:57:00.000Z', reason: null });
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('https://api.sms-gate.app/3rdparty/v1/devices');
    const stale = createGatewayClient({ fetch: async () => json(200, [{ id: 'd1', lastSeen: '2026-12-12T09:00:00Z' }]) });
    expect(await stale.health(cfg, at)).toEqual({ ok: true, online: false, lastSeen: '2026-12-12T09:00:00.000Z', reason: GATEWAY_WORDS.notSeen });
    const none = createGatewayClient({ fetch: async () => json(200, []) });
    expect(await none.health(cfg, at)).toEqual({ ok: true, online: false, lastSeen: null, reason: GATEWAY_WORDS.noPhone });
  });

  it('the phone itself (local address): GET health — a 2xx answer is online', async () => {
    const fetch = vi.fn(async () => json(200, { status: 'pass' }));
    const client = createGatewayClient({ fetch });
    expect(await client.health({ ...cfg, serverUrl: 'http://192.168.1.5:8080' }, at)).toEqual({ ok: true, online: true, lastSeen: '2026-12-12T10:00:00.000Z', reason: null });
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('http://192.168.1.5:8080/health');
  });

  it('a refused sign-in or no answer is offline with the plain reason', async () => {
    expect(await createGatewayClient({ fetch: async () => json(401, {}) }).health(cfg, at)).toMatchObject({ ok: false, reason: GATEWAY_WORDS.signIn });
    expect(await createGatewayClient({ fetch: async () => Promise.reject(Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } })) }).health(cfg, at)).toMatchObject({ ok: false, reason: GATEWAY_WORDS.unreachable('ECONNREFUSED') });
  });
});

// Security audit 1.51.1: on the live site a gateway name that points inside the hosting's network is never called.
describe('gateway address on the live site', () => {
  it('refuses a name that resolves to a private address, before connecting', async () => {
    const lookup = vi.fn(async () => [{ address: '127.0.0.1' }]);
    const client = createGatewayClient({ fetch: gatewayFetch(true, lookup) });
    const r = await client.send(cfg, { id: 'm1', phone: '+96891234567', text: 'Hi' });
    expect(r.ok).toBe(false);
    expect(lookup).toHaveBeenCalledWith('api.sms-gate.app');
  });
  it('off the live site (a gateway phone on the office network) keeps the plain fetch', () => {
    expect(gatewayFetch(false)).toBeUndefined();
  });
});
