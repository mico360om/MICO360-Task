import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

/**
 * 1.28 Web Push for the installed website, dependency-free (design R1), like the FCM transport:
 * - VAPID (RFC 8292): an ES256 JWT for the push service's origin, signed with the server's P-256 key;
 * - the payload encrypted for one browser with `aes128gcm` (RFC 8291 / RFC 8188), one record.
 * The private key never leaves this process and is never logged.
 */

/** A VAPID key pair, base64url: the 65-byte uncompressed public point and the 32-byte private scalar. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** One browser's subscription (PushSubscription.toJSON()): where to post, and its keys. */
export interface WebPushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const b64 = (s: string) => Buffer.from(s, 'base64url');
const RECORD_SIZE = 4096;

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: ecdh.getPrivateKey().toString('base64url') };
}

/** The `Authorization: vapid t=…, k=…` header for one push service (its origin is the JWT's audience). */
export function vapidAuthorization(input: { endpoint: string; keys: VapidKeys; subject: string; now?: number; ttlSeconds?: number }): string {
  const { keys } = input;
  const pub = b64(keys.publicKey);
  const key = createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33, 65).toString('base64url') },
    format: 'jwk',
  });
  const exp = Math.floor((input.now ?? Date.now()) / 1000) + (input.ttlSeconds ?? 12 * 3600);
  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({ aud: new URL(input.endpoint).origin, exp, sub: input.subject })).toString('base64url');
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${header}.${claims}.${signature}, k=${keys.publicKey}`;
}

/**
 * The encrypted body for one browser (RFC 8291 §3.4): salt ‖ record size ‖ key id length ‖ the server's
 * one-off public key ‖ AES-128-GCM(payload ‖ 0x02). `salt` and `serverPrivateKey` are for tests only.
 */
export function encryptPayload(input: { p256dh: string; auth: string; payload: string; salt?: Buffer; serverPrivateKey?: Buffer }): Buffer {
  const uaPublic = b64(input.p256dh);
  const authSecret = b64(input.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('The browser’s push key is not a P-256 public key.');
  if (authSecret.length !== 16) throw new Error('The browser’s push secret is not 16 bytes.');
  const server = createECDH('prime256v1');
  if (input.serverPrivateKey) server.setPrivateKey(input.serverPrivateKey);
  else server.generateKeys();
  const asPublic = server.getPublicKey();
  const shared = server.computeSecret(uaPublic);
  const salt = input.salt ?? randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'latin1'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'latin1'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'latin1'), 12));

  const plain = Buffer.concat([Buffer.from(input.payload, 'utf8'), Buffer.from([2])]);
  if (plain.length + 16 + 86 > RECORD_SIZE) throw new Error('The notice is too long to push.');
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);

  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(RECORD_SIZE, 16);
  head[20] = asPublic.length;
  return Buffer.concat([head, asPublic, body]);
}

export type WebPushOutcome = 'sent' | 'gone' | 'failed';

export interface WebPushSendOptions {
  /** Seconds the push service keeps it for an offline browser (default 1 day). */
  ttlSeconds?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  /** A newer push with the same topic replaces an undelivered older one (made URL-safe, 32 characters). */
  topic?: string;
}

export interface WebPushTransportDeps {
  keys: VapidKeys;
  /** VAPID contact (mailto: or https:), so a push service can reach the site's owner. */
  subject: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** How long one push service may take to answer. Default 15 s. */
  timeoutMs?: number;
}

/** Topics: URL-safe base64 alphabet only, at most 32 characters (RFC 8030 §5.4). */
function safeTopic(topic: string): string {
  return topic.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 32);
}

/** Posts one encrypted push. 404/410: the subscription is gone (remove it). Never throws. */
export function createWebPushTransport({ keys, subject, fetchImpl = fetch, now = () => Date.now(), timeoutMs = 15_000 }: WebPushTransportDeps) {
  return {
    async send(target: WebPushTarget, payload: unknown, opts: WebPushSendOptions = {}): Promise<WebPushOutcome> {
      try {
        const body = encryptPayload({ p256dh: target.p256dh, auth: target.auth, payload: JSON.stringify(payload) });
        const headers: Record<string, string> = {
          authorization: vapidAuthorization({ endpoint: target.endpoint, keys, subject, now: now() }),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(Math.max(0, Math.round(opts.ttlSeconds ?? 24 * 3600))),
          urgency: opts.urgency ?? 'normal',
        };
        const topic = opts.topic ? safeTopic(opts.topic) : '';
        if (topic) headers.topic = topic;
        const res = await fetchImpl(target.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
        if (res.status === 404 || res.status === 410) return 'gone';
        return res.ok ? 'sent' : 'failed';
      } catch {
        return 'failed';
      }
    },
  };
}

export type WebPushTransport = ReturnType<typeof createWebPushTransport>;
