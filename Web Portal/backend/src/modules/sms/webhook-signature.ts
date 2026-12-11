import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * SMS alerts: Android SMS Gateway signs each webhook — `X-Signature` is the hex HMAC-SHA256 of the raw body followed by
 * `X-Timestamp` (Unix seconds), keyed with the signing key from the phone app (Settings → Webhooks). Compared in constant
 * time; a timestamp more than 5 minutes away from now is refused (a replayed call).
 */

export const WEBHOOK_MAX_SKEW_MS = 5 * 60 * 1000;

export type SignatureCheck = 'ok' | 'missing' | 'bad' | 'old';

export function verifyWebhookSignature(input: { key: string; body: string; timestamp: string | undefined; signature: string | undefined; now: Date }): SignatureCheck {
  const { key, body, timestamp, signature, now } = input;
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return 'missing';
  if (Math.abs(now.getTime() - Number(timestamp) * 1000) > WEBHOOK_MAX_SKEW_MS) return 'old';
  if (!/^[0-9a-fA-F]{64}$/.test(signature)) return 'bad';
  const expected = createHmac('sha256', key).update(body + timestamp).digest();
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? 'ok' : 'bad';
}
