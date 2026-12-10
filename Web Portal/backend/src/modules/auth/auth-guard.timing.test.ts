import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { createTokenService } from './token-service';
import { createAuthGuard } from './auth-guard';
import { registerRequestTiming } from '../../lib/request-timing';

// 1.34.2 (live Error log, 10 Dec 2026): "GET /search/saved — the server took 11.5 s · in the database 1.5 s" and
// "GET /management/access — 11.3 s · in the database 1.3 s". The sign-in check shares one account read between
// the requests that arrive together (a page's burst): only the request that started the read had its wait
// counted as the database's. Every request that waits for that read now counts the wait as database time.
describe('the sign-in check’s account read counts as database time for every request waiting on it', () => {
  it('two requests at once, one shared read: both say the database time they waited', async () => {
    const tokens = createTokenService({
      accessSecret: 'timing-access',
      refreshSecret: 'timing-refresh',
      accessTtl: 900,
      refreshTtl: 1000,
      refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
    });
    const clock = { t: 0 };
    let answer!: () => void;
    const read = new Promise<void>((r) => (answer = r));
    let reads = 0;
    const guard = createAuthGuard(tokens, {
      userState: async () => {
        reads += 1;
        await read;
        return { tokenVersion: 0, active: true, roles: ['EMPLOYEE'] };
      },
      sessionEnded: async () => false,
    });
    const app = Fastify({ logger: false });
    registerRequestTiming(app, { clock: () => clock.t, uptime: () => 1 });
    app.get('/api/v1/me', { preHandler: guard.authenticate }, async () => ({}));
    await app.ready();
    const token = tokens.issueAccessToken({ id: 'u1', roles: ['EMPLOYEE'], tokenVersion: 0 }, 'fam-a');
    const headers = { authorization: `Bearer ${token}` };
    const a = app.inject({ url: '/api/v1/me', headers });
    const b = app.inject({ url: '/api/v1/me', headers });
    await new Promise((r) => setTimeout(r, 20));
    clock.t = 9000;
    answer();
    const [ra, rb] = await Promise.all([a, b]);
    expect(reads).toBe(1);
    expect(ra.headers['server-timing']).toBe('app;dur=9000, db;dur=9000, up;dur=1');
    expect(rb.headers['server-timing']).toBe('app;dur=9000, db;dur=9000, up;dur=1');
  });
});
