import { describe, it, expect, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { buildApp } from '../../app';
import { createAuthService } from './auth-service';
import { createTokenService } from './token-service';
import { createMemoryRefreshTokenStore } from './memory-refresh-token-store';
import { hashPassword } from '../../lib/password';
import type { AuthUser, AuthUserRepository } from './user-repository';

// Offline app (Task 14, fix round 1 I3): a refresh that fails for a token the server signed says whether the
// account itself is gone — disabled (403 ACCOUNT_INACTIVE) or removed (401 INVALID_CREDENTIALS) — so the
// installed app drops that person's offline copy. A token whose signature fails learns nothing.
const REFRESH_SECRET = 'refresh-secret-long-enough';
let hash: string;
beforeAll(async () => {
  hash = await hashPassword('CorrectHorse1');
});

function setup() {
  const people = new Map<string, AuthUser>([
    ['u1', { id: 'u1', email: 'ada@mico360.test', username: 'ada', passwordHash: hash, status: 'ACTIVE', failedLoginAttempts: 0, lockedUntil: null, roles: ['EMPLOYEE'] }],
  ]);
  const users: AuthUserRepository = {
    async findByIdentifier(id) {
      for (const u of people.values()) if (u.email === id || u.username === id) return { ...u };
      return null;
    },
    async findById(uid) {
      const u = people.get(uid);
      return u ? { ...u } : null;
    },
    async applyFailedAttempt() {
      return true;
    },
    async resetFailedAttempts() {},
  };
  let clock = Date.now();
  const store = createMemoryRefreshTokenStore();
  const tokenService = createTokenService({ accessSecret: 'access-secret-long-enough', refreshSecret: REFRESH_SECRET, accessTtl: 900, refreshTtl: 1000, refreshStore: store, now: () => new Date(clock) });
  const authService = createAuthService({ users, maxAttempts: 5 });
  const appP = buildApp({ authService, tokenService });
  return {
    people,
    store,
    tokenService,
    advance: (ms: number) => (clock += ms),
    async login() {
      const app = await appP;
      return (await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier: 'ada', password: 'CorrectHorse1' } })).json().data.refreshToken as string;
    },
    async refresh(refreshToken: string) {
      const app = await appP;
      return app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken } });
    },
    close: async () => (await appP).close(),
  };
}

describe('POST /auth/refresh: the verdict on a gone account (signature verified only)', () => {
  it('disabled after its tokens were revoked → 403 ACCOUNT_INACTIVE', async () => {
    const s = setup();
    const t = await s.login();
    await s.store.revokeAllForUser('u1');
    s.people.get('u1')!.status = 'INACTIVE';
    const res = await s.refresh(t);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('ACCOUNT_INACTIVE');
    await s.close();
  });

  it('removed → 401 INVALID_CREDENTIALS', async () => {
    const s = setup();
    const t = await s.login();
    await s.store.revokeAllForUser('u1');
    s.people.delete('u1');
    const res = await s.refresh(t);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
    await s.close();
  });

  it('still active, token revoked (signed out elsewhere) → 401 INVALID_REFRESH_TOKEN as before', async () => {
    const s = setup();
    const t = await s.login();
    await s.store.revokeAllForUser('u1');
    const res = await s.refresh(t);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_REFRESH_TOKEN');
    await s.close();
  });

  it('a long-expired token of a disabled account still gets the verdict', async () => {
    const s = setup();
    const t = await s.login();
    s.people.get('u1')!.status = 'SUSPENDED';
    const expired = jwt.sign({ sub: 'u1', type: 'refresh', jti: 'old' }, REFRESH_SECRET, { expiresIn: -3600, algorithm: 'HS256' });
    const res = await s.refresh(expired);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('ACCOUNT_INACTIVE');
    expect(t).toBeTruthy();
    await s.close();
  });

  it('a bad signature learns nothing (INVALID_REFRESH_TOKEN), even for a disabled or removed account', async () => {
    const s = setup();
    s.people.get('u1')!.status = 'INACTIVE';
    for (const sub of ['u1', 'nobody']) {
      const forged = jwt.sign({ sub, type: 'refresh', jti: 'x' }, 'not-the-secret', { expiresIn: 3600, algorithm: 'HS256' });
      const res = await s.refresh(forged);
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('INVALID_REFRESH_TOKEN');
    }
    await s.close();
  });

  it('an access token or a fingerprint key presented as a refresh token learns nothing', async () => {
    const s = setup();
    s.people.get('u1')!.status = 'INACTIVE';
    const { key } = await s.tokenService.issueBiometricKey({ id: 'u1', roles: [] });
    const access = s.tokenService.issueAccessToken({ id: 'u1', roles: [] });
    for (const t of [key, access]) {
      const res = await s.refresh(t);
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('INVALID_REFRESH_TOKEN');
    }
    await s.close();
  });
});

describe('tokenService.refreshTokenSubject', () => {
  it('the subject of a session refresh token the server signed, expired or not; null otherwise', async () => {
    const s = setup();
    const t = await s.login();
    expect(s.tokenService.refreshTokenSubject(t)).toBe('u1');
    const expired = jwt.sign({ sub: 'u1', type: 'refresh' }, REFRESH_SECRET, { expiresIn: -60, algorithm: 'HS256' });
    expect(s.tokenService.refreshTokenSubject(expired)).toBe('u1');
    expect(s.tokenService.refreshTokenSubject(jwt.sign({ sub: 'u1', type: 'refresh' }, 'nope', { algorithm: 'HS256' }))).toBeNull();
    expect(s.tokenService.refreshTokenSubject(jwt.sign({ sub: 'u1', type: 'refresh' }, REFRESH_SECRET, { algorithm: 'HS512' }))).toBeNull();
    expect(s.tokenService.refreshTokenSubject('junk')).toBeNull();
    expect(s.tokenService.refreshTokenSubject((await s.tokenService.issueBiometricKey({ id: 'u1', roles: [] })).key)).toBeNull();
    await s.close();
  });
});
