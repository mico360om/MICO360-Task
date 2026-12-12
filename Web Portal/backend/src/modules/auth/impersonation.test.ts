import { describe, it, expect, afterEach, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from './token-service';
import { createAuthService } from './auth-service';
import { createAuthGuard, type UserState } from './auth-guard';
import { createMemoryRefreshTokenStore } from './memory-refresh-token-store';
import { createAuditService } from '../audit/audit-service';
import { createMemoryAuditRepository } from '../audit/audit-repository';
import { createMemoryManagerViewStore } from '../users/manager-view-routes';
import type { AuthUser } from './user-repository';
import { IMPERSONATION_BLOCKED, impersonationSeconds, whyNotImpersonate, type ImpersonationTarget } from './impersonation';

// Sign in as (owner, 12 Dec 2026): an administrator signs in as anyone for one hour; everything done then is the
// person's, and every row written keeps the administrator (actedById). These are the security rules.

const NOT_ALLOWED = 'Not allowed while signed in as someone else.';

interface Person {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  roles: string[];
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  tokenVersion: number;
  emailVerifiedAt: Date | null;
  lockedUntil: Date | null;
}

function world(opts: { seconds?: number } = {}) {
  const people = new Map<string, Person>();
  const add = (p: Partial<Person> & { id: string }) =>
    people.set(p.id, { username: p.id, firstName: p.id, lastName: 'Acme', roles: ['EMPLOYEE'], status: 'ACTIVE', tokenVersion: 0, emailVerifiedAt: new Date('2026-01-01'), lockedUntil: null, ...p });
  add({ id: 'admin1', firstName: 'Amal', lastName: 'Admin', roles: ['ADMIN'] });
  add({ id: 'admin2', firstName: 'Badr', lastName: 'Boss', roles: ['ADMIN'] });
  add({ id: 'salim', firstName: 'Salim', lastName: 'Contoso' });
  add({ id: 'off', status: 'INACTIVE' });
  add({ id: 'new', emailVerifiedAt: null });
  add({ id: 'locked', lockedUntil: new Date(Date.now() + 3600_000) });

  const refreshStore = createMemoryRefreshTokenStore();
  const tokenService = createTokenService({ accessSecret: 'ia-access', refreshSecret: 'ia-refresh', accessTtl: 900, refreshTtl: 30 * 86400, refreshStore });
  const authUser = (p: Person): AuthUser => ({ id: p.id, email: `${p.id}@acme.test`, username: p.username, passwordHash: 'x', status: p.status, failedLoginAttempts: 0, lockedUntil: p.lockedUntil, roles: p.roles, tokenVersion: p.tokenVersion });
  const authService = createAuthService({
    users: {
      async findByIdentifier() {
        return null;
      },
      async findById(id) {
        const p = people.get(id);
        return p ? authUser(p) : null;
      },
      async applyFailedAttempt() {},
      async resetFailedAttempts() {},
    },
    maxAttempts: 5,
  });
  const userState = async (id: string): Promise<UserState | null> => {
    const p = people.get(id);
    return p ? { active: p.status === 'ACTIVE', tokenVersion: p.tokenVersion, roles: p.roles } : null;
  };
  const ended = new Set<string>();
  const guard = createAuthGuard(tokenService, { userState, sessionEnded: async (sid) => ended.has(sid) });
  const auditRepo = createMemoryAuditRepository();
  const auditService = createAuditService({
    audit: auditRepo,
    people: async (ids) => ids.filter((id) => people.has(id)).map((id) => ({ id, firstName: people.get(id)!.firstName, lastName: people.get(id)!.lastName, username: id })),
  });
  const target = (p: Person): ImpersonationTarget => ({
    id: p.id,
    username: p.username,
    email: `${p.id}@acme.test`,
    firstName: p.firstName,
    lastName: p.lastName,
    avatarUrl: null,
    roles: p.roles,
    tokenVersion: p.tokenVersion,
    status: p.status,
    deleted: false,
    emailVerifiedAt: p.emailVerifiedAt,
    lockedUntil: p.lockedUntil,
    invitationCancelledAt: null,
  });
  const appPromise = buildApp({
    authService,
    tokenService,
    userState,
    authGuard: guard,
    auditService,
    managerViewStore: createMemoryManagerViewStore(),
    signInAs: {
      seconds: opts.seconds,
      targets: async (id) => (people.has(id) ? target(people.get(id)!) : null),
      admins: async (id) => {
        const p = people.get(id);
        return p ? { id, name: `${p.firstName} ${p.lastName}`, roles: p.roles, tokenVersion: p.tokenVersion, active: p.status === 'ACTIVE' } : null;
      },
      endedSessions: {
        async end(familyId) {
          ended.add(familyId);
        },
        async isEnded(familyId) {
          return ended.has(familyId);
        },
      },
    },
  });

  /** An administrator's own website sign-in. */
  const signIn = async (id: string) => {
    const p = people.get(id)!;
    return tokenService.issueTokens({ id, roles: p.roles, tokenVersion: p.tokenVersion });
  };
  const start = async (adminId: string, targetId: string, own?: { accessToken: string; refreshToken: string }) => {
    const app = await appPromise;
    const session = own ?? (await signIn(adminId));
    return app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${targetId}/impersonate`,
      headers: { authorization: `Bearer ${session.accessToken}` },
      payload: { refreshToken: session.refreshToken, acceptChallenge: true },
    });
  };
  const as = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });
  return { people, appPromise, signIn, start, as, auditRepo, auditService, guard, refreshStore };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Sign in as: who may start it', () => {
  it('a non-administrator gets 403', async () => {
    const w = world();
    const res = await w.start('salim', 'admin2');
    expect(res.statusCode).toBe(403);
    await (await w.appPromise).close();
  });

  it('an administrator gets a session for the person (another administrator too), audited as user.impersonate.start', async () => {
    const w = world();
    const res = await w.start('admin1', 'salim');
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.user.id).toBe('salim');
    expect(data.impersonation.target).toEqual({ id: 'salim', name: 'Salim Contoso', username: 'salim' });
    expect(new Date(data.impersonation.endsAt).getTime() - Date.now()).toBeGreaterThan(3590_000);
    const row = w.auditRepo.rows.find((r) => r.action === 'user.impersonate.start');
    expect(row).toMatchObject({ userId: 'admin1', entityId: 'salim', module: 'users' });
    expect((await w.start('admin1', 'admin2')).statusCode).toBe(200);
    await (await w.appPromise).close();
  });

  it('is refused for yourself and for inactive, unverified or locked accounts', async () => {
    const w = world();
    for (const id of ['admin1', 'off', 'new', 'locked']) {
      const res = await w.start('admin1', id);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('IMPERSONATION_NOT_OFFERED');
    }
    await (await w.appPromise).close();
  });

  it('needs the administrator’s own live website session (the app and the extension are refused)', async () => {
    const w = world();
    const app = await w.appPromise;
    const own = await w.signIn('admin1');
    const noFlag = await app.inject({ method: 'POST', url: '/api/v1/admin/users/salim/impersonate', headers: w.as(own.accessToken), payload: { refreshToken: own.refreshToken } });
    expect(noFlag.statusCode).toBe(403);
    const other = await w.signIn('admin2');
    const notTheirs = await app.inject({ method: 'POST', url: '/api/v1/admin/users/salim/impersonate', headers: w.as(own.accessToken), payload: { refreshToken: other.refreshToken, acceptChallenge: true } });
    expect(notTheirs.statusCode).toBe(403);
    await app.close();
  });

  it('a Sign in as session can’t start another (no chains)', async () => {
    const w = world();
    const first = (await w.start('admin1', 'admin2')).json().data;
    const res = await w.start('admin2', 'salim', { accessToken: first.accessToken, refreshToken: first.refreshToken });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toBe(NOT_ALLOWED);
    await (await w.appPromise).close();
  });

  it('is limited to 10 starts an hour per administrator', async () => {
    const w = world();
    const own = await w.signIn('admin1');
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await w.start('admin1', 'salim', own)).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
    await (await w.appPromise).close();
  });
});

describe('Sign in as: while signed in as someone', () => {
  it('works as the person, and audit rows keep the administrator (Admin X as User Y)', async () => {
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'admin2')).json().data;
    const me = await app.inject({ method: 'PUT', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken), payload: { on: true } });
    expect(me.statusCode).toBe(200);
    const row = w.auditRepo.rows.find((r) => r.action !== 'user.impersonate.start' && r.userId === 'admin2');
    expect(row).toBeDefined();
    expect(row!.actedById).toBe('admin1');
    const listed = (await w.auditService.list()).find((r) => r.id === row!.id)!;
    expect(listed.userName).toBe('Badr Boss');
    expect(listed.actedByName).toBe('Amal Admin');
    // The administrator's own work is theirs alone.
    const start = w.auditRepo.rows.find((r) => r.action === 'user.impersonate.start')!;
    expect(start.actedById ?? null).toBeNull();
    await app.close();
  });

  it('refuses the person’s own password, two-step, devices, notices, calendar link, offline copy and Remove personal data', async () => {
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'admin2')).json().data;
    const cases: Array<[string, string]> = [
      ['POST', '/api/v1/users/me/password'],
      ['GET', '/api/v1/users/me/devices'],
      ['POST', '/api/v1/users/me/devices/sign-out-others'],
      ['POST', '/api/v1/web-push/subscriptions'],
      ['POST', '/api/v1/device-tokens'],
      ['GET', '/api/v1/users/me/calendar-feed'],
      ['GET', '/api/v1/offline/snapshot'],
      ['POST', '/api/v1/users/salim/personal-data/remove'],
      ['POST', '/api/v1/admin/users/salim/impersonate'],
    ];
    // The guard refuses them before any route runs: register-free check through the central rule.
    for (const [method, url] of cases) {
      const res = await app.inject({ method: method as 'GET', url, headers: w.as(s.accessToken), payload: method === 'GET' ? undefined : {} });
      // Routes this test app doesn't register answer 404 before the guard; the rule itself is checked below.
      if (res.statusCode !== 404) {
        expect(res.statusCode, `${method} ${url}`).toBe(403);
        expect(res.json().error.message).toBe(NOT_ALLOWED);
      }
    }
    // And the guard itself, route by route (the same check every registered route goes through).
    const guardFor = async (method: string, url: string, params: Record<string, string> = {}) => {
      const req = { headers: { authorization: `Bearer ${s.accessToken}` }, method, url, routeOptions: { url }, params } as never;
      return w.guard.authenticate(req, {} as never).then(() => 'ok', (e: { statusCode?: number; status?: number; message: string }) => e.message);
    };
    expect(await guardFor('POST', '/api/v1/users/me/password')).toBe(NOT_ALLOWED);
    expect(await guardFor('POST', '/api/v1/auth/two-step/forget')).toBe(NOT_ALLOWED);
    // 1.39.0: the sign-in code by SMS choice (feat/sms-more) is the person's two-step too.
    expect(await guardFor('PUT', '/api/v1/auth/two-step/code-by')).toBe(NOT_ALLOWED);
    expect(await guardFor('POST', '/api/v1/web-push/subscriptions')).toBe(NOT_ALLOWED);
    expect(await guardFor('GET', '/api/v1/offline/snapshot')).toBe(NOT_ALLOWED);
    expect(await guardFor('POST', '/api/v1/users/:id/personal-data/remove', { id: 'salim' })).toBe(NOT_ALLOWED);
    // Signed in as another administrator: their own account is refused, other people's work is not.
    expect(await guardFor('POST', '/api/v1/users/:id/password', { id: 'admin2' })).toBe(NOT_ALLOWED);
    expect(await guardFor('PUT', '/api/v1/users/:id', { id: 'admin2' })).toBe(NOT_ALLOWED);
    expect(await guardFor('PUT', '/api/v1/users/:id', { id: 'salim' })).toBe('ok');
    expect(await guardFor('GET', '/api/v1/tasks')).toBe('ok');
    for (const key of ['POST /users/me/password', 'POST /auth/two-step/forget', 'PUT /auth/two-step/code-by', 'POST /users/me/devices/:id/sign-out', 'POST /web-push/subscriptions', 'DELETE /device-tokens/:token', 'GET /offline/snapshot', 'POST /users/:id/personal-data/remove', 'POST /admin/users/:id/impersonate']) {
      expect(IMPERSONATION_BLOCKED.has(key), key).toBe(true);
    }
    await app.close();
  });

  it('a renewal rotates the session but never past its hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T08:00:00Z'));
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'salim')).json().data;
    vi.setSystemTime(new Date('2026-12-12T08:50:00Z'));
    const renewed = await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: s.refreshToken, acceptChallenge: true } });
    expect(renewed.statusCode).toBe(200);
    const next = renewed.json().data;
    const claims = JSON.parse(Buffer.from(next.accessToken.split('.')[1], 'base64url').toString());
    expect(claims.actBy).toBe('admin1');
    expect(claims.exp).toBeLessThanOrEqual(Date.parse('2026-12-12T09:00:00Z') / 1000);
    vi.setSystemTime(new Date('2026-12-12T09:00:01Z'));
    const late = await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: next.refreshToken, acceptChallenge: true } });
    expect(late.statusCode).toBe(401);
    await app.close();
  });

  it('“Back to my account” ends it at once, audited once; the administrator’s own session is untouched', async () => {
    const w = world();
    const app = await w.appPromise;
    const own = await w.signIn('admin1');
    const s = (await w.start('admin1', 'salim', own)).json().data;
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(200);
    const end = await app.inject({ method: 'POST', url: '/api/v1/auth/impersonation/end', payload: { refreshToken: s.refreshToken, reason: 'back' } });
    expect(end.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: s.refreshToken, acceptChallenge: true } })).statusCode).toBe(401);
    await app.inject({ method: 'POST', url: '/api/v1/auth/impersonation/end', payload: { refreshToken: s.refreshToken } });
    const ends = w.auditRepo.rows.filter((r) => r.action === 'user.impersonate.end');
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ userId: 'admin1', entityId: 'salim' });
    // Back: the administrator renews with the refresh token the website kept aside.
    const back = await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: own.refreshToken, acceptChallenge: true } });
    expect(back.statusCode).toBe(200);
    expect(back.json().data.user.id).toBe('admin1');
    await app.close();
  });

  it('Log out while signed in as someone ends that session (as Back does), never the administrator’s', async () => {
    const w = world();
    const app = await w.appPromise;
    const own = await w.signIn('admin1');
    const s = (await w.start('admin1', 'salim', own)).json().data;
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', payload: { refreshToken: s.refreshToken } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(401);
    expect(w.auditRepo.rows.filter((r) => r.action === 'user.impersonate.end')).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: own.refreshToken, acceptChallenge: true } })).statusCode).toBe(200);
    await app.close();
  });

  it('an administrator deactivated mid-session: the session is refused on its next request and renewal', async () => {
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'salim')).json().data;
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(200);
    w.people.get('admin1')!.status = 'INACTIVE';
    w.people.get('admin1')!.tokenVersion += 1;
    w.guard.forgetUser('admin1');
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: s.refreshToken, acceptChallenge: true } })).statusCode).toBe(401);
    await app.close();
  });

  it('an administrator no longer an administrator: refused too', async () => {
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'salim')).json().data;
    w.people.get('admin1')!.roles = ['EMPLOYEE'];
    w.guard.forgetUser('admin1');
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(401);
    await app.close();
  });

  it('the person deactivated mid-session: refused', async () => {
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'salim')).json().data;
    w.people.get('salim')!.status = 'INACTIVE';
    w.people.get('salim')!.tokenVersion += 1;
    w.guard.forgetUser('salim');
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/manager-view', headers: w.as(s.accessToken) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: s.refreshToken, acceptChallenge: true } })).statusCode).not.toBe(200);
    await app.close();
  });

  it('never makes a fingerprint key for the person, and never shows in their Your devices', async () => {
    const w = world();
    const app = await w.appPromise;
    const s = (await w.start('admin1', 'salim')).json().data;
    const key = await app.inject({ method: 'POST', url: '/api/v1/auth/biometric-credential', payload: { refreshToken: s.refreshToken } });
    expect(key.statusCode).toBe(401);
    expect(w.refreshStore.rows.filter((r) => r.userId === 'salim').every((r) => r.purpose === 'impersonation')).toBe(true);
    await app.close();
  });
});

describe('Sign in as: the rules on their own', () => {
  it('the lifetime is 30 seconds to one hour (default one hour)', () => {
    expect(impersonationSeconds(undefined)).toBe(3600);
    expect(impersonationSeconds('')).toBe(3600);
    expect(impersonationSeconds('90')).toBe(90);
    expect(impersonationSeconds('7200')).toBe(3600);
    expect(impersonationSeconds('5')).toBe(3600);
  });

  it('says plainly why an account can’t be used', () => {
    const base: ImpersonationTarget = { id: 't', username: 'fatma', email: 'f@acme.test', firstName: 'Fatma', lastName: 'Northwind', avatarUrl: null, roles: [], tokenVersion: 0, status: 'ACTIVE', deleted: false, emailVerifiedAt: new Date(), lockedUntil: null, invitationCancelledAt: null };
    expect(whyNotImpersonate(base, 'a')).toBeNull();
    expect(whyNotImpersonate({ ...base, status: 'SUSPENDED' }, 'a')).toMatch(/isn’t active/);
    expect(whyNotImpersonate({ ...base, deleted: true }, 'a')).toMatch(/isn’t active/);
    expect(whyNotImpersonate({ ...base, emailVerifiedAt: null }, 'a')).toMatch(/confirmed their email/);
    expect(whyNotImpersonate({ ...base, invitationCancelledAt: new Date() }, 'a')).toMatch(/invitation was cancelled/);
    expect(whyNotImpersonate(base, 't')).toMatch(/yourself/);
  });
});
