import { describe, it, expect, vi } from 'vitest';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createWebPushTransport, encryptPayload, generateVapidKeys, vapidAuthorization } from './web-push';

const b64 = (s: string) => Buffer.from(s, 'base64url');

/** What a browser does with a push (RFC 8291 §3–4), written separately from the code under test. */
function browserDecrypt(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  expect(rs).toBe(4096);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([d.update(ciphertext.subarray(0, ciphertext.length - 16)), d.final()]);
  // The last record ends with 0x02, then optional zero padding.
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  expect(plain[end]).toBe(2);
  return plain.subarray(0, end).toString('utf8');
}

describe('web push — payload encryption (RFC 8291 aes128gcm)', () => {
  it('reproduces the RFC 8291 Appendix A example exactly', () => {
    const body = encryptPayload({
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      payload: 'When I grow up, I want to be a watermelon',
      salt: b64('DGv6ra1nlYgDCS1FRnbzlw'),
      serverPrivateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
    });
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('a browser can read what it is sent (fresh keys and salt each time)', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const payload = JSON.stringify({ title: 'Task due today', body: 'NW-12 Pour slab — مرحبا', url: '/my-tasks?task=t1' });
    const a = encryptPayload({ p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url'), payload });
    const b = encryptPayload({ p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url'), payload });
    expect(a.equals(b)).toBe(false);
    expect(browserDecrypt(a, ua.getPrivateKey(), ua.getPublicKey(), auth)).toBe(payload);
    expect(browserDecrypt(b, ua.getPrivateKey(), ua.getPublicKey(), auth)).toBe(payload);
  });

  it('refuses keys that are not a P-256 public key and a 16-byte secret', () => {
    expect(() => encryptPayload({ p256dh: 'AAAA', auth: randomBytes(16).toString('base64url'), payload: 'x' })).toThrow();
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    expect(() => encryptPayload({ p256dh: ua.getPublicKey().toString('base64url'), auth: 'AAAA', payload: 'x' })).toThrow();
  });
});

describe('web push — VAPID (RFC 8292)', () => {
  it('makes a P-256 key pair: a 65-byte public key and a 32-byte private key', () => {
    const k = generateVapidKeys();
    expect(b64(k.publicKey)).toHaveLength(65);
    expect(b64(k.publicKey)[0]).toBe(4);
    expect(b64(k.privateKey)).toHaveLength(32);
  });

  it('signs a JWT for the push service’s origin that verifies with the public key', () => {
    const keys = generateVapidKeys();
    const now = Date.parse('2026-12-03T10:00:00Z');
    const header = vapidAuthorization({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc:def', keys, subject: 'mailto:info@contoso.example', now });
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(m[2]).toBe(keys.publicKey);
    const [h, c, s] = m[1]!.split('.');
    expect(JSON.parse(b64(h!).toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(b64(c!).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'mailto:info@contoso.example' });
    const pub = b64(keys.publicKey);
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, b64(s!))).toBe(true);
  });
});

describe('web push — transport', () => {
  const keys = generateVapidKeys();
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const auth = randomBytes(16);
  const target = { endpoint: 'https://push.example.net/s/abc', p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') };

  it('posts the encrypted payload with the VAPID, TTL, urgency and topic headers', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    const t = createWebPushTransport({ keys, subject: 'mailto:info@contoso.example', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await t.send(target, { title: 'Hello' }, { ttlSeconds: 600, urgency: 'high', topic: 'meeting-m1' })).toBe('sent');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe(target.endpoint);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '600', urgency: 'high', topic: 'meeting-m1' });
    expect(init.headers.authorization).toMatch(/^vapid t=.+, k=/);
    expect(JSON.parse(browserDecrypt(Buffer.from(init.body as Uint8Array), ua.getPrivateKey(), ua.getPublicKey(), auth))).toEqual({ title: 'Hello' });
  });

  it('404 and 410 mean the subscription is gone; anything else failed', async () => {
    for (const [status, out] of [[404, 'gone'], [410, 'gone'], [413, 'failed'], [429, 'failed'], [500, 'failed']] as const) {
      const t = createWebPushTransport({ keys, subject: 'mailto:x@contoso.example', fetchImpl: (async () => new Response(null, { status })) as unknown as typeof fetch });
      expect(await t.send(target, { title: 'x' })).toBe(out);
    }
  });

  it('a network failure is "failed", never thrown', async () => {
    const t = createWebPushTransport({ keys, subject: 'mailto:x@contoso.example', fetchImpl: (async () => { throw new Error('offline'); }) as unknown as typeof fetch });
    expect(await t.send(target, { title: 'x' })).toBe('failed');
  });

  it('a topic is made safe (32 URL-safe characters at most)', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    const t = createWebPushTransport({ keys, subject: 'mailto:x@contoso.example', fetchImpl: fetchImpl as unknown as typeof fetch });
    await t.send(target, { title: 'x' }, { topic: 'meeting:cmabc/1234567890-1234567890-1234567890' });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, { headers: Record<string, string> }])[1];
    expect(init.headers.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
  });
});
