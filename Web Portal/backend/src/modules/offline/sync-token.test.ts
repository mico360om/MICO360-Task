import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { signSyncToken, readSyncToken } from './sync-token';

const AT = new Date('2026-12-07T08:00:00Z');

describe('sync token', () => {
  it('reads back the time it was signed for the same person', () => {
    const t = signSyncToken('u1', AT, 'secret');
    expect(readSyncToken(t, 'u1', 'secret')?.toISOString()).toBe(AT.toISOString());
  });
  it('token of another user rejected', () => {
    expect(readSyncToken(signSyncToken('u1', AT, 'secret'), 'u2', 'secret')).toBeNull();
  });
  it('a different secret, a changed time or rubbish is rejected', () => {
    const t = signSyncToken('u1', AT, 'secret');
    expect(readSyncToken(t, 'u1', 'other')).toBeNull();
    const [, sig] = t.split('.');
    const forged = `${Buffer.from(String(AT.getTime() - 86_400_000)).toString('base64url')}.${sig}`;
    expect(readSyncToken(forged, 'u1', 'secret')).toBeNull();
    expect(readSyncToken('nonsense', 'u1', 'secret')).toBeNull();
    expect(readSyncToken('', 'u1', 'secret')).toBeNull();
  });
  it('the signature is over a fixed purpose prefix (an HMAC of "<user>.<ms>" made for anything else is no token)', () => {
    const ms = String(AT.getTime());
    const time = Buffer.from(ms).toString('base64url');
    const bare = createHmac('sha256', 'secret').update(`u1.${ms}`).digest('base64url');
    expect(readSyncToken(`${time}.${bare}`, 'u1', 'secret')).toBeNull();
    const prefixed = createHmac('sha256', 'secret').update(`offline-sync.u1.${ms}`).digest('base64url');
    expect(signSyncToken('u1', AT, 'secret')).toBe(`${time}.${prefixed}`);
  });
});
