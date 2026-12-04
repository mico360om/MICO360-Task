import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createWebPushService } from './web-push-service';
import type { WebPushRepository, SaveWebPushSubscription } from './web-push-repository';

const tokenService = createTokenService({
  accessSecret: 'wp-access',
  refreshSecret: 'wp-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const EP = 'https://fcm.googleapis.com/fcm/send/abc';

async function make() {
  const rows: SaveWebPushSubscription[] = [];
  const repository: WebPushRepository = {
    async save(d) { const i = rows.findIndex((r) => r.endpoint === d.endpoint); if (i >= 0) rows[i] = d; else rows.push(d); },
    async remove(u, e) { const i = rows.findIndex((r) => r.endpoint === e && r.userId === u); if (i >= 0) rows.splice(i, 1); },
    async removeEndpoint() {},
    async listForUser(u) { return rows.filter((r) => r.userId === u).map((r, i) => ({ id: `s${i}`, ...r })); },
    async removeForUser() { return 0; },
    async ownerOf(e) { const r = rows.find((x) => x.endpoint === e); return r ? { userId: r.userId, familyId: r.familyId } : null; },
    async signInLive() { return false; },
  };
  const webPush = createWebPushService({ repository, keys: async () => ({ publicKey: 'BPublicKey', privateKey: 'secret-private' }), transport: async () => ({ send: async () => 'sent' as const }) });
  const app = await buildApp({ authService, tokenService, webPush });
  const auth = { authorization: `Bearer ${tokenService.issueAccessToken({ id: 'u1', roles: ['EMPLOYEE'] }, 'fam-1')}`, 'user-agent': 'Mozilla/5.0 Chrome/131' };
  return { app, rows, auth };
}

describe('web push routes', () => {
  it('gives the public key, never the private one', async () => {
    const { app, auth } = await make();
    const res = await app.inject({ method: 'GET', url: '/api/v1/web-push/key', headers: auth });
    expect(res.json()).toEqual({ data: { publicKey: 'BPublicKey' } });
    expect(res.body).not.toContain('secret-private');
  });

  it('saves this browser for the person and their sign-in, and removes it', async () => {
    const { app, rows, auth } = await make();
    const res = await app.inject({ method: 'POST', url: '/api/v1/web-push/subscriptions', headers: auth, payload: { endpoint: EP, keys: { p256dh: 'BKey', auth: 'AuthKey' } } });
    expect(res.statusCode).toBe(201);
    expect(rows).toEqual([{ userId: 'u1', endpoint: EP, p256dh: 'BKey', auth: 'AuthKey', familyId: 'fam-1', userAgent: 'Mozilla/5.0 Chrome/131' }]);
    const del = await app.inject({ method: 'POST', url: '/api/v1/web-push/subscriptions/remove', headers: auth, payload: { endpoint: EP } });
    expect(del.statusCode).toBe(200);
    expect(rows).toEqual([]);
  });

  it('refuses a subscription that isn’t a browser push service’s, or is malformed (400)', async () => {
    const { app, auth } = await make();
    for (const payload of [{ endpoint: 'https://127.0.0.1/x', keys: { p256dh: 'k', auth: 'a' } }, { endpoint: EP }, { endpoint: EP, keys: { p256dh: '', auth: 'a' } }, {}]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/web-push/subscriptions', headers: auth, payload })).statusCode).toBe(400);
    }
  });

  it('needs a signed-in person (401)', async () => {
    const { app } = await make();
    expect((await app.inject({ method: 'GET', url: '/api/v1/web-push/key' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/web-push/subscriptions', payload: { endpoint: EP, keys: { p256dh: 'k', auth: 'a' } } })).statusCode).toBe(401);
  });
});
