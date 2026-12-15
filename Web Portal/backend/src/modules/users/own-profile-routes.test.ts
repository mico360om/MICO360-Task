import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createUserService } from './user-service';
import { createMemoryUserRepository } from './memory-user-repository';

// My settings v2 (Dec 2026): the profile header shows the person's job title, company and department, and lets them
// correct their own first and last name (PATCH /users/me) — nothing else of their account.
const tokenService = createTokenService({
  accessSecret: 'own-access',
  refreshSecret: 'own-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

async function world() {
  const mem = createMemoryUserRepository();
  const audits: { action: string; newValue?: unknown; oldValue?: unknown }[] = [];
  const userService = createUserService({ users: mem.repo, issueSession: (user) => tokenService.issueTokens(user) });
  const auditService = { record: async (e: { action: string; newValue?: unknown; oldValue?: unknown }) => void audits.push(e) };
  const a = await buildApp({ authService, tokenService, userService, auditService: auditService as never });
  const admin = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'boss', roles: ['ADMIN'] })).accessToken}` };
  const created = await a.inject({ method: 'POST', url: '/api/v1/users', headers: admin, payload: { email: 'sara@x.co', username: 'sara', firstName: 'Sara', lastName: 'A', password: 'Str0ng!Passw0rd', roleNames: ['EMPLOYEE'], jobTitle: 'Site engineer' } });
  const sara = created.json().data as { id: string };
  await a.inject({ method: 'PUT', url: `/api/v1/users/${sara.id}`, headers: admin, payload: { jobTitle: 'Site engineer' } });
  const me = { authorization: `Bearer ${(await tokenService.issueTokens({ id: sara.id, roles: ['EMPLOYEE'] })).accessToken}` };
  return { a, sara, me, admin, audits };
}

describe('GET /users/me: the profile header’s facts', () => {
  it('has the job title (and no company or department when there are none)', async () => {
    const { a, me } = await world();
    const data = (await a.inject({ method: 'GET', url: '/api/v1/users/me', headers: me })).json().data;
    expect(data).toMatchObject({ firstName: 'Sara', jobTitle: 'Site engineer', companyName: null, departmentName: null });
  });
});

describe('PATCH /users/me: one’s own name', () => {
  it('saves a new first and last name, trimmed, and audits it', async () => {
    const { a, me, audits } = await world();
    const res = await a.inject({ method: 'PATCH', url: '/api/v1/users/me', headers: me, payload: { firstName: '  Sarah ', lastName: 'Al Amri' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ firstName: 'Sarah', lastName: 'Al Amri' });
    expect((await a.inject({ method: 'GET', url: '/api/v1/users/me', headers: me })).json().data).toMatchObject({ firstName: 'Sarah', lastName: 'Al Amri' });
    expect(audits.find((x) => x.action === 'user.name.change')).toMatchObject({ oldValue: { firstName: 'Sara', lastName: 'A' }, newValue: { firstName: 'Sarah', lastName: 'Al Amri' } });
  });

  it('refuses an empty name, in plain words', async () => {
    const { a, me } = await world();
    const res = await a.inject({ method: 'PATCH', url: '/api/v1/users/me', headers: me, payload: { firstName: '   ' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/first name/i);
  });

  it('changes nothing else: email, username and roles are not taken', async () => {
    const { a, me } = await world();
    const res = await a.inject({ method: 'PATCH', url: '/api/v1/users/me', headers: me, payload: { firstName: 'Sara', email: 'boss@x.co', roleNames: ['ADMIN'] } });
    expect(res.statusCode).toBe(400);
    const data = (await a.inject({ method: 'GET', url: '/api/v1/users/me', headers: me })).json().data;
    expect(data).toMatchObject({ email: 'sara@x.co', roles: ['EMPLOYEE'] });
  });

  it('never changes company membership, primary company, roles, team, job title, department or any access', async () => {
    const { a, sara, me, admin } = await world();
    const account = async () => (await a.inject({ method: 'GET', url: `/api/v1/users/${sara.id}`, headers: admin })).json().data;
    const before = await account();
    for (const payload of [
      { companyIds: ['c-other'] },
      { primaryCompanyId: 'c-other' },
      { companies: [{ id: 'c-other' }] },
      { roles: ['ADMIN'] },
      { roleNames: ['MANAGER'] },
      { teamIds: ['t1'] },
      { departmentId: 'd1' },
      { jobTitle: 'Director' },
      { isActive: false },
      { firstName: 'Sara', companyIds: ['c-other'], primaryCompanyId: 'c-other', roleNames: ['ADMIN'] },
    ]) {
      const res = await a.inject({ method: 'PATCH', url: '/api/v1/users/me', headers: me, payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(await account()).toEqual(before);
  });

  it('needs a signed-in staff member', async () => {
    const { a } = await world();
    expect((await a.inject({ method: 'PATCH', url: '/api/v1/users/me', payload: { firstName: 'X' } })).statusCode).toBe(401);
  });
});
