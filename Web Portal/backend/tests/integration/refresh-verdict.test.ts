import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { buildApp } from '../../src/app';
import { createAuthService } from '../../src/modules/auth/auth-service';
import { createTokenService } from '../../src/modules/auth/token-service';
import { createPrismaRefreshTokenStore } from '../../src/modules/auth/prisma-refresh-token-store';
import { createPrismaUserRepository as createAuthUsers } from '../../src/modules/auth/prisma-user-repository';
import { hashPassword } from '../../src/lib/password';
import { testPrisma } from './test-prisma';

// Offline app (Task 14, fix round 1 I3) on the real database (MySQL 8 and MariaDB 11.8.9): a refused renewal of
// a token this server signed says whether the account is gone, after a deactivation (tokens revoked) or a
// deletion (tokens gone with the user). Only this file's people (emails ending in @rverdict.test) are made.
const prisma = testPrisma();
const DOMAIN = '@rverdict.test';
const REFRESH_SECRET = 'db-refresh-secret-long';
const store = createPrismaRefreshTokenStore(prisma);
let app: Awaited<ReturnType<typeof buildApp>>;
let userId = '';

async function clean() {
  const ids = (await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  await prisma.refreshToken.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
async function signIn(): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { identifier: `ada${DOMAIN}`, password: 'CorrectHorse1' } });
  expect(res.statusCode).toBe(200);
  return res.json().data.refreshToken as string;
}
const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken } });

beforeAll(async () => {
  await prisma.$connect();
  const tokenService = createTokenService({ accessSecret: 'db-access-secret-long', refreshSecret: REFRESH_SECRET, accessTtl: 900, refreshTtl: 3600, refreshStore: store });
  const authService = createAuthService({ users: createAuthUsers(prisma), maxAttempts: 50 });
  app = await buildApp({ authService, tokenService, rateLimitMax: 100_000, authRateLimitMax: 100_000 });
});
beforeEach(async () => {
  await clean();
  const passwordHash = await hashPassword('CorrectHorse1');
  userId = (await prisma.user.create({ data: { email: `ada${DOMAIN}`, username: 'rverdict-ada', passwordHash, firstName: 'Ada', lastName: 'V', emailVerifiedAt: new Date('2026-10-01T00:00:00Z') } })).id;
});
afterAll(async () => {
  await clean();
  await app.close();
  await prisma.$disconnect();
});

describe('refused renewal: is the account gone? (database)', () => {
  it('a disabled account (deactivated: every token revoked) → 403 ACCOUNT_INACTIVE', async () => {
    const t = await signIn();
    await prisma.user.update({ where: { id: userId }, data: { status: 'INACTIVE' } });
    await store.revokeAllForUser(userId);
    const res = await refresh(t);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('a deleted account (its tokens gone with it) → 401 INVALID_CREDENTIALS', async () => {
    const t = await signIn();
    await prisma.refreshToken.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    const res = await refresh(t);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
  });

  it('an active account whose token was revoked → 401 INVALID_REFRESH_TOKEN (unchanged)', async () => {
    const t = await signIn();
    await store.revokeAllForUser(userId);
    const res = await refresh(t);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('a bad signature → 401 INVALID_REFRESH_TOKEN, even for a disabled account (unchanged)', async () => {
    await prisma.user.update({ where: { id: userId }, data: { status: 'INACTIVE' } });
    const forged = jwt.sign({ sub: userId, type: 'refresh', jti: 'x' }, 'not-the-secret', { expiresIn: 3600, algorithm: 'HS256' });
    const res = await refresh(forged);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_REFRESH_TOKEN');
  });
});
