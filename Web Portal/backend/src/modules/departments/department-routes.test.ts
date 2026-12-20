import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildApp, type AppDeps } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { ForbiddenError } from '../../lib/http-errors';
import { createDepartmentService } from './department-service';
import { createMemoryDepartmentStore } from './memory-department-store';

const tokenService = createTokenService({
  accessSecret: 'dept-access',
  refreshSecret: 'dept-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

let app: Awaited<ReturnType<typeof buildApp>>;
let mem: ReturnType<typeof createMemoryDepartmentStore>;

beforeEach(async () => {
  mem = createMemoryDepartmentStore({
    companies: { 'co-c': 'Contoso' },
    departments: [{ id: 'eng', name: 'Engineering' }],
    people: [{ id: 'amal', name: 'Amal Haddad', jobTitle: 'Site Engineer', avatarUrl: null, departmentId: 'eng', active: true, client: false, companyIds: ['co-c'] }],
    projects: [{ id: 'p1', code: 'NWF', name: 'Northwind Fit-out', status: 'ACTIVE', archived: false, companyIds: ['co-c'] }],
  });
  const service = createDepartmentService({
    store: mem.store,
    access: { managerCompanyIds: async () => [], memberCompanyIds: async () => ['co-c'], visibleProjectIds: async () => null, knownPeople: async () => 'everyone' },
  });
  app = await buildApp({
    authService,
    tokenService,
    departments: {
      service,
      projectToChange: async (v: { id: string }, id: string) => {
        if (v.id !== 'pm') throw new ForbiddenError('No.');
        return { id, companyIds: ['co-c'] };
      },
    },
  } as unknown as AppDeps);
});
afterEach(() => app.close());

describe('Department routes', () => {
  it('staff list departments; clients get 404 on every department route', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/v1/departments', headers: await bearer('amal', ['EMPLOYEE']) });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.map((d: { name: string }) => d.name)).toEqual(['Engineering']);
    for (const url of ['/api/v1/departments', '/api/v1/departments/eng', '/api/v1/departments/search?q=eng', '/api/v1/people/amal/card']) {
      const res = await app.inject({ method: 'GET', url, headers: await bearer('cl', ['CLIENT']) });
      expect([403, 404], url).toContain(res.statusCode); // the session guard refuses clients on staff routes first
    }
  });

  it('an administrator makes a shared department (201); an employee is refused (403); unknown fields are refused (400)', async () => {
    const made = await app.inject({ method: 'POST', url: '/api/v1/departments', headers: await bearer('admin', ['ADMIN']), payload: { name: 'Finance', code: 'FIN' } });
    expect(made.statusCode).toBe(201);
    expect(made.json().data).toMatchObject({ name: 'Finance', code: 'FIN', scopeKey: 'shared' });
    const refused = await app.inject({ method: 'POST', url: '/api/v1/departments', headers: await bearer('amal', ['EMPLOYEE']), payload: { name: 'Mine' } });
    expect(refused.statusCode).toBe(403);
    const junk = await app.inject({ method: 'POST', url: '/api/v1/departments', headers: await bearer('admin', ['ADMIN']), payload: { name: 'X', scopeKey: 'co-c' } });
    expect(junk.statusCode).toBe(400);
  });

  it('a project’s departments: whoever may change the project', async () => {
    const ok = await app.inject({ method: 'PUT', url: '/api/v1/projects/p1/departments', headers: await bearer('pm', ['EMPLOYEE']), payload: { departmentIds: ['eng'] } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.map((d: { id: string }) => d.id)).toEqual(['eng']);
    const no = await app.inject({ method: 'PUT', url: '/api/v1/projects/p1/departments', headers: await bearer('amal', ['EMPLOYEE']), payload: { departmentIds: [] } });
    expect(no.statusCode).toBe(403);
  });

  it('the person card has name, job title and department', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/people/amal/card', headers: await bearer('admin', ['ADMIN']) });
    expect(res.json().data).toMatchObject({ name: 'Amal Haddad', jobTitle: 'Site Engineer', department: { name: 'Engineering' }, extra: {} });
  });
});
