import { describe, it, expect } from 'vitest';
import { createTokenService, hashRefreshToken } from './token-service';
import { createMemoryRefreshTokenStore } from './memory-refresh-token-store';

// 1.28 Your devices: each sign-in remembers where it came from, and its access tokens name it (`sid`).
function make() {
  const store = createMemoryRefreshTokenStore();
  const svc = createTokenService({ accessSecret: 'a-secret', refreshSecret: 'r-secret', accessTtl: 900, refreshTtl: 3600, refreshStore: store });
  return { store, svc };
}
const user = { id: 'u1', roles: ['EMPLOYEE'], tokenVersion: 0 };

describe('token service — devices', () => {
  it('a sign-in saves the browser and address on its refresh token', async () => {
    const { store, svc } = make();
    await svc.issueTokens(user, { client: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0', ip: '203.0.113.7' } });
    expect(store.rows[0]).toMatchObject({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0', ip: '203.0.113.7' });
  });

  it('a very long user agent is cut to fit its column', async () => {
    const { store, svc } = make();
    await svc.issueTokens(user, { client: { userAgent: 'x'.repeat(600), ip: '::1' } });
    expect(store.rows[0]!.userAgent).toHaveLength(191);
  });

  it('the access token carries its sign-in (sid = the rotation family), kept through renewals', async () => {
    const { store, svc } = make();
    const first = await svc.issueTokens(user);
    const family = store.rows[0]!.familyId!;
    expect(svc.verifyAccess(first.accessToken).sid).toBe(family);
    const spent = await svc.rotateRefreshToken(first.refreshToken);
    expect(spent.ok).toBe(true);
    const next = await svc.issueTokens(user, { familyId: spent.ok ? spent.familyId : undefined });
    expect(svc.verifyAccess(next.accessToken).sid).toBe(family);
    expect(store.rows.find((r) => r.hash === hashRefreshToken(next.refreshToken))!.familyId).toBe(family);
  });

  it('an access token alone (a replayed renewal) names the sign-in it is given', () => {
    const { svc } = make();
    expect(svc.verifyAccess(svc.issueAccessToken(user, 'fam-1')).sid).toBe('fam-1');
    expect(svc.verifyAccess(svc.issueAccessToken(user)).sid).toBeUndefined();
  });

  it('a fingerprint key remembers where it was made too', async () => {
    const { store, svc } = make();
    await svc.issueBiometricKey(user, { userAgent: 'okhttp/4.12.0', ip: '198.51.100.2' });
    expect(store.rows[0]).toMatchObject({ purpose: 'biometric', userAgent: 'okhttp/4.12.0', ip: '198.51.100.2' });
  });
});
