import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyWebhookSignature } from './webhook-signature';

const key = 'sign-me';
const body = '{"event":"sms:delivered","payload":{"messageId":"m1"}}';
const now = new Date('2026-12-11T10:00:00Z');
const ts = String(Math.floor(now.getTime() / 1000));
const sign = (b: string, t: string, k = key) => createHmac('sha256', k).update(b + t).digest('hex');

describe('webhook signature', () => {
  it('accepts a correct signature with a fresh timestamp', () => {
    expect(verifyWebhookSignature({ key, body, timestamp: ts, signature: sign(body, ts), now })).toBe('ok');
    expect(verifyWebhookSignature({ key, body, timestamp: ts, signature: sign(body, ts).toUpperCase(), now })).toBe('ok');
  });

  it('refuses a wrong key, a changed body or a non-hex signature', () => {
    expect(verifyWebhookSignature({ key, body, timestamp: ts, signature: sign(body, ts, 'other'), now })).toBe('bad');
    expect(verifyWebhookSignature({ key, body: body.replace('m1', 'm2'), timestamp: ts, signature: sign(body, ts), now })).toBe('bad');
    expect(verifyWebhookSignature({ key, body, timestamp: ts, signature: 'zz', now })).toBe('bad');
  });

  it('refuses old and far-future timestamps (more than 5 minutes)', () => {
    const old = String(Number(ts) - 301);
    expect(verifyWebhookSignature({ key, body, timestamp: old, signature: sign(body, old), now })).toBe('old');
    const future = String(Number(ts) + 301);
    expect(verifyWebhookSignature({ key, body, timestamp: future, signature: sign(body, future), now })).toBe('old');
    const edge = String(Number(ts) - 299);
    expect(verifyWebhookSignature({ key, body, timestamp: edge, signature: sign(body, edge), now })).toBe('ok');
  });

  it('refuses missing headers', () => {
    expect(verifyWebhookSignature({ key, body, timestamp: undefined, signature: sign(body, ts), now })).toBe('missing');
    expect(verifyWebhookSignature({ key, body, timestamp: ts, signature: undefined, now })).toBe('missing');
    expect(verifyWebhookSignature({ key, body, timestamp: 'soon', signature: sign(body, 'soon'), now })).toBe('missing');
  });
});
