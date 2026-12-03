import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { createTokenService } from './token-service';
import { createAuthGuard, type AuthGuardOptions } from './auth-guard';
import { AuthError } from './errors';

// 1.28 Your devices: a sign-in ended from the devices list stops working at once — its access tokens too.
function make(opts: AuthGuardOptions = {}) {
  const tokens = createTokenService({
    accessSecret: 'guard-access-secret',
    refreshSecret: 'guard-refresh-secret',
    accessTtl: 900,
    refreshTtl: 1000,
    refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
  });
  const guard = createAuthGuard(tokens, opts);
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    reply.status(err instanceof AuthError ? err.status : 500).send({ error: { code: err instanceof AuthError ? err.code : 'INTERNAL' } });
  });
  app.get('/me', { preHandler: guard.authenticate }, async (req) => ({ data: req.user }));
  return { app, tokens, guard };
}
const user = { id: 'u1', roles: ['EMPLOYEE'], tokenVersion: 0 };
const active = { userState: async () => ({ tokenVersion: 0, active: true, roles: ['EMPLOYEE'] }) };

describe('auth guard — ended sign-ins', () => {
  it('names the sign-in on the request (req.user.sid)', async () => {
    const { app, tokens } = make(active);
    const res = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${tokens.issueAccessToken(user, 'fam-a')}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.sid).toBe('fam-a');
  });

  it('refuses an access token whose sign-in was ended (401)', async () => {
    const ended = new Set<string>(['fam-x']);
    const { app, tokens } = make({ ...active, sessionEnded: async (sid) => ended.has(sid) });
    const bad = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${tokens.issueAccessToken(user, 'fam-x')}` } });
    expect(bad.statusCode).toBe(401);
    const good = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${tokens.issueAccessToken(user, 'fam-y')}` } });
    expect(good.statusCode).toBe(200);
  });

  it('a token without a sign-in (made before 1.28) is not asked about', async () => {
    let asked = 0;
    const { app, tokens } = make({ ...active, sessionEnded: async () => (asked++, true) });
    const res = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${tokens.issueAccessToken(user)}` } });
    expect(res.statusCode).toBe(200);
    expect(asked).toBe(0);
  });

  it('remembers the answer for a short while, and forgetSession reads it again at once', async () => {
    const ended = new Set<string>();
    let reads = 0;
    const { app, tokens, guard } = make({ ...active, sessionEnded: async (sid) => (reads++, ended.has(sid)) });
    const auth = { authorization: `Bearer ${tokens.issueAccessToken(user, 'fam-z')}` };
    expect((await app.inject({ method: 'GET', url: '/me', headers: auth })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/me', headers: auth })).statusCode).toBe(200);
    expect(reads).toBe(1);
    ended.add('fam-z');
    guard.forgetSession('fam-z');
    expect((await app.inject({ method: 'GET', url: '/me', headers: auth })).statusCode).toBe(401);
  });

  it('a failed lookup refuses (fails closed) and is not remembered', async () => {
    let fail = true;
    const { app, tokens } = make({ ...active, sessionEnded: async () => { if (fail) throw new Error('db down'); return false; } });
    const auth = { authorization: `Bearer ${tokens.issueAccessToken(user, 'fam-q')}` };
    expect((await app.inject({ method: 'GET', url: '/me', headers: auth })).statusCode).not.toBe(200);
    fail = false;
    expect((await app.inject({ method: 'GET', url: '/me', headers: auth })).statusCode).toBe(200);
  });

  it('sessionCurrent says no for an ended sign-in', async () => {
    const { tokens, guard } = make({ ...active, sessionEnded: async (sid) => sid === 'gone' });
    const req = (sid: string) => ({ headers: { authorization: `Bearer ${tokens.issueAccessToken(user, sid)}` } }) as never;
    expect(await guard.sessionCurrent(req('gone'))).toBe(false);
    expect(await guard.sessionCurrent(req('here'))).toBe(true);
  });
});
