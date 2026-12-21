import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildApp, type AppDeps } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createSetupService } from './setup-service';
import { createMemoryReportStore } from './memory-report-store';

const tokenService = createTokenService({
  accessSecret: 'mr-access',
  refreshSecret: 'mr-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const ROUTES: Array<[string, string, unknown?]> = [
  ['GET', '/monthly-reports/templates'],
  ['POST', '/monthly-reports/templates', { name: 'Project monthly' }],
  ['GET', '/monthly-reports/templates/t1'],
  ['PUT', '/monthly-reports/templates/t1', { name: 'X' }],
  ['DELETE', '/monthly-reports/templates/t1'],
  ['POST', '/monthly-reports/templates/t1/duplicate'],
  ['POST', '/monthly-reports/templates/t1/archive', { archived: true }],
  ['GET', '/monthly-reports/templates/t1/versions'],
  ['GET', '/monthly-reports/assignments'],
  ['POST', '/monthly-reports/assignments', {}],
  ['GET', '/monthly-reports/assignments/defaults?kind=PROJECT&id=p1'],
  ['PUT', '/monthly-reports/assignments/a1', {}],
  ['GET', '/monthly-reports/options'],
  ['GET', '/monthly-reports/settings/all'],
  ['PUT', '/monthly-reports/settings/all', {}],
  ['POST', '/monthly-reports/settings/all/preview', {}],
  ['GET', '/monthly-reports/templates/ready'],
  ['POST', '/monthly-reports/templates/ready/import', { keys: ['hr'], lang: 'en' }],
  ['PUT', '/monthly-reports/templates/t1/draft', { rev: 0 }],
  ['POST', '/monthly-reports/templates/t1/draft/discard', { rev: 0 }],
  ['POST', '/monthly-reports/templates/t1/publish', { rev: 0 }],
  ['POST', '/monthly-reports/templates/t1/versions/1/restore', { rev: 0 }],
];

let mem: ReturnType<typeof createMemoryReportStore>;
const make = async (extra: Partial<AppDeps> = {}) => {
  mem = createMemoryReportStore({
    companies: [{ id: 'co-c', name: 'Contoso', active: true }],
    projects: [{ id: 'p1', code: 'NWF', name: 'Northwind Fit-out', live: true, companyIds: ['co-c'], managerIds: ['pm'] }],
    people: [{ id: 'pm', name: 'Amal Haddad', active: true, client: false }],
  });
  const setup = createSetupService({ store: mem.store, zone: 'Asia/Muscat', now: () => new Date('2026-12-20T08:00:00Z') });
  return buildApp({ authService, tokenService, monthlyReports: { setup }, ...extra } as unknown as AppDeps);
};

let app: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  app = await make();
});
afterEach(() => app.close());

describe('Monthly reports setup routes', () => {
  it('an administrator makes a template (201), lists it, sets up an assignment and saves settings', async () => {
    const h = await bearer('admin', ['ADMIN']);
    const made = await app.inject({ method: 'POST', url: '/api/v1/monthly-reports/templates', headers: h, payload: { name: 'Project monthly' } });
    expect(made.statusCode).toBe(201);
    const t = made.json().data;
    expect(t).toMatchObject({ name: 'Project monthly', version: 1, lang: 'en' });
    const list = await app.inject({ method: 'GET', url: '/api/v1/monthly-reports/templates', headers: h });
    expect(list.json().data).toEqual([expect.objectContaining({ id: t.id, assignments: 0 })]);

    const defaults = await app.inject({ method: 'GET', url: '/api/v1/monthly-reports/assignments/defaults?kind=PROJECT&id=p1', headers: h });
    expect(defaults.json().data).toEqual({ submitterIds: ['pm'] });
    const a = await app.inject({
      method: 'POST',
      url: '/api/v1/monthly-reports/assignments',
      headers: h,
      payload: { templateId: t.id, targets: [{ kind: 'PROJECT', id: 'p1' }], submitterIds: ['pm'], startMonth: '2026-12' },
    });
    expect(a.statusCode).toBe(201);
    expect(a.json().data).toMatchObject({ openDay: 20, dueDay: 5, active: true, reviewManagers: false, submitterIds: ['pm'] });
    const past = await app.inject({
      method: 'POST',
      url: '/api/v1/monthly-reports/assignments',
      headers: h,
      payload: { templateId: t.id, targets: [{ kind: 'PROJECT', id: 'p1' }], submitterIds: ['pm'], startMonth: '2026-10' },
    });
    expect(past.statusCode).toBe(400);
    expect(past.json().message ?? past.json().error?.message).toContain('December 2026');

    const del = await app.inject({ method: 'DELETE', url: `/api/v1/monthly-reports/templates/${t.id}`, headers: h });
    expect(del.statusCode).toBe(409);

    const s = await app.inject({
      method: 'PUT',
      url: '/api/v1/monthly-reports/settings/company:co-c',
      headers: h,
      payload: { consolidationDay: 12, autoBuild: true, autoSend: false, distribution: { admins: true, managers: true, userIds: ['pm'] } },
    });
    expect(s.statusCode).toBe(200);
    expect(s.json().data).toMatchObject({ consolidationDay: 12, autoById: 'admin', distribution: { admins: true, managers: true, userIds: ['pm'] } });
    const all = await app.inject({
      method: 'PUT',
      url: '/api/v1/monthly-reports/settings/all',
      headers: h,
      payload: { consolidationDay: 12, autoBuild: true, autoSend: false, distribution: { admins: false, managers: true, userIds: [] } },
    });
    expect(all.statusCode).toBe(400);
  });

  it('the settings preview takes the form without its switches, as the page sends it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/monthly-reports/settings/all/preview',
      headers: await bearer('admin', ['ADMIN']),
      payload: { consolidationDay: 10, attachPdf: false, distribution: { admins: true, managers: false, userIds: [] }, cc: { userIds: [], emails: [] } },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data.plan ?? res.json().data).toHaveProperty('people');
  });

  it('unknown fields are refused (400)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/monthly-reports/templates', headers: await bearer('admin', ['ADMIN']), payload: { name: 'X', status: 'ARCHIVED' } });
    expect(res.statusCode).toBe(400);
  });

  it('employees and company Managers get 403, clients are refused, on every setup route', async () => {
    for (const [method, url, payload] of ROUTES) {
      for (const roles of [['EMPLOYEE'], ['MANAGER']]) {
        const res = await app.inject({ method: method as 'GET', url: `/api/v1${url}`, headers: await bearer('someone', roles), ...(payload !== undefined ? { payload: payload as object } : {}) });
        expect(res.statusCode, `${roles[0]} ${method} ${url}`).toBe(403);
      }
      const cl = await app.inject({ method: method as 'GET', url: `/api/v1${url}`, headers: await bearer('cl', ['CLIENT']), ...(payload !== undefined ? { payload: payload as object } : {}) });
      // the session guard refuses clients on staff routes first (403); the routes themselves answer 404
      expect([403, 404], `CLIENT ${method} ${url}`).toContain(cl.statusCode);
    }
  });

  it('an administrator in Manager View is refused (403)', async () => {
    await app.close();
    app = await make({ userState: async (id: string) => (id === 'admin' ? { tokenVersion: 0, active: true, roles: ['ADMIN'], managerView: true } : null) } as Partial<AppDeps>);
    for (const [method, url, payload] of ROUTES) {
      const res = await app.inject({ method: method as 'GET', url: `/api/v1${url}`, headers: await bearer('admin', ['ADMIN']), ...(payload !== undefined ? { payload: payload as object } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});
