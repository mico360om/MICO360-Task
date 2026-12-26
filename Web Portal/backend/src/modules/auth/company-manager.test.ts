import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { createTokenService } from './token-service';
import { createAuthGuard, type UserState } from './auth-guard';
import { ROUTE_CLASSES } from '../companies/route-classes';
import {
  COMPANY_MANAGER_OPEN,
  COMPANY_MANAGER_ROLE,
  companyManagerRule,
  impliedRoles,
  isCompanyManagerRoles,
  leadsCompaniesRoles,
  ledByCompanyManagerWhere,
  rolesSatisfying,
} from './company-manager';
import { teamWhere } from '../companies/company-access';
import { managedProjectsWhere } from '../projects/project-managers';

// Manager role (owner, approved 10 Dec 2026): a company-wide role between Employee and Administrator. One central
// check in the auth guard refuses a Manager every administrator-only route (the companies table's `admin` class) unless
// it is reviewed into COMPANY_MANAGER_OPEN; the routes opened to them use requireRoles('ADMIN', 'MANAGER'). The source
// is scanned, so an admin-only route can't open to Managers by accident, and a Manager-opened route can't go unreviewed.

const SRC = resolve(__dirname, '..', '..');
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}
const FILES = [...sourceFiles(join(SRC, 'modules')), join(SRC, 'app.ts'), join(SRC, 'server.ts'), join(SRC, 'lib', 'web-app.ts')];
const ROUTE = /\b(?:app|api)\.(get|post|put|patch|delete)\(\s*(['`])([^'`]+)\2([\s\S]{0,200}?)(?:async|\(req|\(_req|preview\(|handler)/g;
/** Each route with the roles its own requireRoles guard admits (directly or by a named const); null: no role guard. */
const found = FILES.flatMap((file) => {
  const text = readFileSync(file, 'utf8');
  const consts = new Map([...text.matchAll(/const (\w+) = \{ preHandler: (?:deps\.)?guard\.requireRoles\(([^)]*)\)/g)].map((m) => [m[1]!, m[2]!]));
  const rolesOf = (args: string) => [...args.matchAll(/'([A-Z]+)'/g)].map((m) => m[1]!);
  return [...text.matchAll(ROUTE)].map((m) => {
    const opts = m[4] ?? '';
    const direct = /requireRoles\(([^)]*)\)/.exec(opts)?.[1];
    const named = [...consts.entries()].find(([c]) => new RegExp(`\\b${c}\\b`).test(opts))?.[1];
    const args = direct ?? named;
    return { key: `${m[1]!.toUpperCase()} ${m[3]}`, file: relative(SRC, file).split(sep).join('/'), roles: args === undefined ? null : rolesOf(args) };
  });
});
const scanned = found.map((r) => r.key);
const adminClass = Object.entries(ROUTE_CLASSES).filter(([, c]) => c === 'admin').map(([k]) => k);

describe('Manager role — who is a company Manager', () => {
  it('the role is MANAGER; an administrator with it is an administrator (wider rights), a client never', () => {
    expect(COMPANY_MANAGER_ROLE).toBe('MANAGER');
    expect(isCompanyManagerRoles(['MANAGER'])).toBe(true);
    expect(isCompanyManagerRoles(['EMPLOYEE', 'MANAGER'])).toBe(true);
    expect(isCompanyManagerRoles(['ADMIN', 'MANAGER'])).toBe(false);
    expect(isCompanyManagerRoles(['EMPLOYEE'])).toBe(false);
    expect(isCompanyManagerRoles(['ADMIN'])).toBe(false);
    expect(isCompanyManagerRoles([])).toBe(false);
    expect(isCompanyManagerRoles(undefined)).toBe(false);
    expect(leadsCompaniesRoles(['ADMIN'])).toBe(true);
    expect(leadsCompaniesRoles(['MANAGER'])).toBe(true);
    expect(leadsCompaniesRoles(['EMPLOYEE'])).toBe(false);
  });

  it('a Manager counts as an employee for rules written for employees (a room for Employees), not the other way round', () => {
    expect(impliedRoles(['MANAGER'])).toEqual(['MANAGER', 'EMPLOYEE']);
    expect(impliedRoles(['EMPLOYEE'])).toEqual(['EMPLOYEE']);
    expect(impliedRoles(['ADMIN'])).toEqual(['ADMIN']);
    expect(rolesSatisfying(['EMPLOYEE'])).toEqual(['EMPLOYEE', 'MANAGER']);
    expect(rolesSatisfying(['ADMIN'])).toEqual(['ADMIN']);
    expect(rolesSatisfying(['MANAGER'])).toEqual(['MANAGER']);
  });

  it('the team rule and the "runs the project" rule each have the Manager leg (one of its ACTIVE companies, the role held)', () => {
    const leg = ledByCompanyManagerWhere('u1');
    expect(leg).toEqual({ companies: { some: { company: { status: 'ACTIVE', members: { some: { userId: 'u1', user: { roles: { some: { role: { name: 'MANAGER' } } } } } } } } } });
    expect((teamWhere('u1').OR ?? []) as unknown[]).toContainEqual(leg);
    expect((managedProjectsWhere('u1').OR ?? []) as unknown[]).toContainEqual(leg);
    // A project's MANAGER member stays its own leg (the two never get confused).
    expect((managedProjectsWhere('u1').OR ?? []) as unknown[]).toContainEqual({ members: { some: { userId: 'u1', role: 'MANAGER' } } });
  });
});

describe('Manager role — the routes (scanned from the source)', () => {
  it('the scan finds the routes and their role guards (the scan itself works)', () => {
    expect(scanned.length).toBeGreaterThan(300);
    expect(found.find((r) => r.key === 'GET /audit-logs')?.roles).toEqual(['ADMIN']);
    expect(found.find((r) => r.key === 'GET /users')?.roles).toEqual(['ADMIN']);
    expect(found.find((r) => r.key === 'GET /reports/status')?.roles).toEqual(['ADMIN', 'MANAGER']);
  });

  it('every administrator-only route of the companies table is refused to a Manager — except the reviewed ones', () => {
    const open = adminClass.filter((k) => companyManagerRule(k) !== 'refuse' && !(k in COMPANY_MANAGER_OPEN));
    expect(open).toEqual([]);
    expect(adminClass.length).toBeGreaterThan(100);
  });

  it('the reviewed list is exactly Reports (spec item 5), Room approvals (spec item 6), Automatic rules (owner, 15 Dec 2026), Room insights (16 Dec 2026) and Management reports (owner, 26 Dec 2026), each with a reason, each a real route', () => {
    const keys = Object.keys(COMPANY_MANAGER_OPEN).sort();
    const roomInsights = ['GET /admin/room-insights', 'POST /admin/room-insights/write', 'GET /admin/room-no-shows', 'POST /admin/room-no-shows/release'];
    expect(keys.every((k) => k.startsWith('GET /reports/') || k.startsWith('GET /admin/room-approvals') || k === 'POST /admin/room-approvals/decide' || / \/automation-rules(\/|$)/.test(k) || roomInsights.includes(k) || k.includes('/management-reports/'))).toBe(true);
    // Management reports: approving stays administrators'.
    expect(keys).not.toContain('POST /management-reports/:id/approve');
    expect(keys.filter((k) => k.includes('/management-reports/'))).toHaveLength(8);
    // The monthly email switch stays administrators'.
    expect(keys).not.toContain('PUT /admin/room-insights/email');
    // Every Automatic rules route (all seven).
    expect(keys.filter((k) => k.includes('/automation-rules')).sort()).toEqual([...new Set(scanned.filter((k) => k.includes('/automation-rules')))].sort());
    // Every Reports route except Reports › Meeting rooms (rooms reports stay administrators': every building).
    const reports = scanned.filter((k) => k.startsWith('GET /reports/') && !k.startsWith('GET /reports/rooms/'));
    expect(keys.filter((k) => k.startsWith('GET /reports/'))).toEqual([...new Set(reports)].sort());
    for (const [k, why] of Object.entries(COMPANY_MANAGER_OPEN)) {
      expect(scanned, k).toContain(k);
      expect(why.length, k).toBeGreaterThan(5);
      expect(companyManagerRule(k), k).toBe('open');
    }
  });

  it('a role guard that admits Managers guards only reviewed routes; every reviewed route admits them', () => {
    const managerGuarded = found.filter((r) => r.roles?.includes(COMPANY_MANAGER_ROLE)).map((r) => r.key);
    expect(managerGuarded.filter((k) => !(k in COMPANY_MANAGER_OPEN))).toEqual([]);
    for (const k of Object.keys(COMPANY_MANAGER_OPEN)) {
      const guards = found.filter((r) => r.key === k).map((r) => r.roles);
      // Either no role guard (the service decides: Room approvals) or one that admits Managers.
      expect(guards.every((g) => g === null || g.includes(COMPANY_MANAGER_ROLE)), k).toBe(true);
    }
  });

  it('administrators-only areas stay refused (spec item 7): Users, Companies, System Settings, Notification & Scheduling, AI, backups, Error Log, Audit Logs, Clients, Guest contacts, rooms admin, door templates, Learning Hub settings', () => {
    const areas = [
      / \/users(\/|$)/,
      / \/companies(\/|$)/,
      / \/system-settings/,
      / \/settings\/dashboard-default/,
      / \/notification-settings/,
      / \/ai\/(config|models|providers|defaults)/,
      / \/backups(\/|$)/,
      / \/error-log/,
      / \/audit-logs/,
      / \/clients(\/|$)/,
      / \/guests(\/|$)/,
      / \/admin\/(rooms|buildings|room-tablets|door-templates)/,
      / \/admin\/daily-emails/,
      / \/training\/settings/,
      / \/kpis\/targets/,
      / \/imports\/:kind/,
      / \/reports\/rooms\//,
    ];
    const inAreas = adminClass.filter((k) => areas.some((a) => a.test(k)));
    expect(inAreas.length).toBeGreaterThan(80);
    for (const k of inAreas) expect(companyManagerRule(k), k).toBe('refuse');
    // Routes guarded by requireRoles('ADMIN') alone refuse a Manager at the guard too.
    for (const k of ['GET /audit-logs', 'GET /users', 'DELETE /projects/:id', 'GET /system-settings', 'POST /recycle-bin/erase']) {
      expect(found.find((r) => r.key === k)?.roles, k).toEqual(['ADMIN']);
    }
  });

  it('a route registered with its full path (GET /api/v1/metrics) is refused by its table row too', () => {
    expect(companyManagerRule('GET /metrics')).toBe('refuse');
    expect(companyManagerRule('GET /health')).toBe('open');
  });

  it('the work stays open: projects, tasks, meetings, Management, Workload, KPIs, the Recycle Bin', () => {
    for (const k of ['GET /projects', 'POST /projects', 'PUT /projects/:id', 'POST /projects/:id/archive', 'POST /projects/:id/members', 'GET /management/overview', 'GET /workload', 'GET /kpis/people/:userId', 'PUT /kpis/projects/:id/targets', 'GET /recycle-bin', 'POST /tasks/:id/approve']) {
      expect(scanned, k).toContain(k);
      expect(companyManagerRule(k), k).toBe('open');
    }
  });
});

describe('Manager role — the auth guard refuses at once', () => {
  const tokens = createTokenService({
    accessSecret: 'cm-access',
    refreshSecret: 'cm-refresh',
    accessTtl: 900,
    refreshTtl: 3600,
    refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
  });
  async function appWith(roles: string[]) {
    const state: UserState = { tokenVersion: 0, active: true, roles };
    const guard = createAuthGuard(tokens, { userState: async () => state });
    const app = Fastify();
    const ok = async () => ({ ok: true });
    app.get('/users', { preHandler: guard.authenticate }, ok);
    app.get('/companies', { preHandler: guard.authenticate }, ok);
    app.get('/admin/room-approvals', { preHandler: guard.authenticate }, ok);
    app.get('/reports/status', { preHandler: guard.requireRoles('ADMIN', 'MANAGER') }, ok);
    app.get('/projects', { preHandler: guard.authenticate }, ok);
    await app.ready();
    const { accessToken } = await tokens.issueTokens({ id: 'u1', roles });
    const get = async (url: string) => (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${accessToken}` } })).statusCode;
    return { app, get };
  }

  it('a Manager: 403 on an administrator-only route even when its handler forgot to check; Reports, approvals and the work open', async () => {
    const { app, get } = await appWith(['MANAGER']);
    expect(await get('/users')).toBe(403);
    expect(await get('/companies')).toBe(403);
    expect(await get('/admin/room-approvals')).toBe(200);
    expect(await get('/reports/status')).toBe(200);
    expect(await get('/projects')).toBe(200);
    await app.close();
  });

  it('an employee is refused Reports; an administrator (even one who also holds Manager) passes everything', async () => {
    const emp = await appWith(['EMPLOYEE']);
    expect(await emp.get('/reports/status')).toBe(403);
    await emp.app.close();
    const admin = await appWith(['ADMIN', 'MANAGER']);
    expect(await admin.get('/users')).toBe(200);
    expect(await admin.get('/reports/status')).toBe(200);
    await admin.app.close();
  });
});
