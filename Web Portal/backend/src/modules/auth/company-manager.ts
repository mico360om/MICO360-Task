import type { Prisma, PrismaClient } from '@prisma/client';
import { ROUTE_CLASSES } from '../companies/route-classes';
import { ForbiddenError } from './errors';

/**
 * The company-wide Manager role (owner, approved 10 Dec 2026). Not to be confused with a project's MANAGER member
 * (project_members.role, "runs this one project"): this is a ROLE on the account (roles.name = 'MANAGER', shown as
 * "Manager"), between Employee and Administrator.
 *
 * A Manager's extra rights reach the projects of the companies they belong to (company_members, ACTIVE companies)
 * and nothing else — like an administrator's, but limited to those companies:
 *   - every project in their companies is visible to them, and they run it (`canManage`): the team rule and the
 *     "runs the project" rule each have a Manager leg (company-access teamWhere, project-managers
 *     managedProjectsWhere) read from the database, so every place built on those rules follows at once;
 *   - Management, Reports, Workload and other people's KPIs, scoped to their companies' projects and people;
 *   - their companies' management reports: build, edit and send (an administrator approves them);
 *   - room approvals for rooms in their companies' buildings.
 * Everything else that is administrators' stays administrators' (Users, Companies, System Settings, AI, backups,
 * the Error Log, Audit Logs, Clients, Guest contacts, Appreciations admin, rooms admin, door templates, Learning
 * Hub management, Manager View): the auth guard refuses every `admin`-class route to a Manager unless it is
 * reviewed into COMPANY_MANAGER_OPEN below (company-manager.test.ts scans the source).
 */

/** The role's name in the roles table. */
export const COMPANY_MANAGER_ROLE = 'MANAGER';

export const COMPANY_MANAGER_WORDS = {
  label: 'Manager',
  refused: 'Only administrators can do this.',
} as const;

/** A company Manager: holds the Manager role and is not an administrator (an administrator's rights are wider). */
export const isCompanyManagerRoles = (roles: readonly string[] | undefined | null): boolean =>
  !!roles && roles.includes(COMPANY_MANAGER_ROLE) && !roles.includes('ADMIN');

/** Administrators or company Managers: the people who lead companies (each Manager only their own). */
export const leadsCompaniesRoles = (roles: readonly string[] | undefined | null): boolean => !!roles && (roles.includes('ADMIN') || isCompanyManagerRoles(roles));

/**
 * A role that also counts as another for rules written before the Manager role (a room's "who may book: roles",
 * an import's role column): a Manager can do everything an employee can.
 */
export function impliedRoles(roles: readonly string[]): string[] {
  return roles.includes(COMPANY_MANAGER_ROLE) && !roles.includes('EMPLOYEE') ? [...roles, 'EMPLOYEE'] : [...roles];
}

/** The role names that meet a rule written for these roles (impliedRoles the other way round: a rule for EMPLOYEE takes MANAGER too). */
export function rolesSatisfying(names: readonly string[]): string[] {
  return names.includes('EMPLOYEE') && !names.includes(COMPANY_MANAGER_ROLE) ? [...names, COMPANY_MANAGER_ROLE] : [...names];
}

/** The person holds the Manager role (as a filter on users). */
export const COMPANY_MANAGER_USER_WHERE: Prisma.UserWhereInput = { roles: { some: { role: { name: COMPANY_MANAGER_ROLE } } } };

/**
 * Projects a company Manager leads: one of the project's ACTIVE companies has this person as a member, and the
 * person holds the Manager role. Read from the database inside each query (never cached), like the rest of access,
 * so a role or membership change counts on the next request. For anyone without the role it matches nothing.
 */
export function ledByCompanyManagerWhere(userId: string): Prisma.ProjectWhereInput {
  return { companies: { some: { company: { status: 'ACTIVE', members: { some: { userId, user: COMPANY_MANAGER_USER_WHERE } } } } } };
}

/** People who belong to one of these companies (any of them). */
export function inCompaniesUserWhere(companyIds: readonly string[]): Prisma.UserWhereInput {
  return { companies: { some: { companyId: { in: [...companyIds] } } } };
}

/**
 * The ACTIVE companies a company Manager leads (their own active companies); [] for anyone else (administrators are
 * asked first by the callers: they lead every company).
 */
export async function managerCompanyIds(db: Pick<PrismaClient, 'companyMember'>, viewer: { id: string; roles: readonly string[] }): Promise<string[]> {
  if (!isCompanyManagerRoles(viewer.roles)) return [];
  const rows = await db.companyMember.findMany({
    where: { userId: viewer.id, company: { status: 'ACTIVE' } },
    select: { companyId: true },
    orderBy: [{ addedAt: 'asc' }, { companyId: 'asc' }],
  });
  return rows.map((r) => r.companyId);
}

/** May this person lead this company (administrators: any; a Manager: one of their active companies)? */
export async function canLeadCompany(db: Pick<PrismaClient, 'companyMember'>, viewer: { id: string; roles: readonly string[] }, companyId: string): Promise<boolean> {
  if (viewer.roles.includes('ADMIN')) return true;
  return (await managerCompanyIds(db, viewer)).includes(companyId);
}

/**
 * Administrator-only routes (the companies table's `admin` class, or a requireRoles('ADMIN') guard) that are opened
 * to company Managers, each with why. Each is scoped to the Manager's companies by its own service. Everything else
 * of the `admin` class is refused to a Manager by the auth guard (403), whatever its handler does.
 */
export const COMPANY_MANAGER_OPEN: Readonly<Record<string, string>> = {
  'GET /reports/status': 'Reports (spec item 5): their companies’ projects only',
  'GET /reports/projects': 'Reports (spec item 5): their companies’ projects only',
  'GET /reports/workload': 'Reports (spec item 5): their companies’ projects only',
  'GET /reports/departments': 'Reports → Departments: their companies’ departments, projects and people only',
  'GET /reports/departments.${format}': 'Reports → Departments export: the same rows',
  'GET /reports/completion': 'Reports (spec item 5): their companies’ projects only',
  'GET /reports/activity': 'Reports (owner, 21 Dec 2026): the number of changes, their companies’ projects only',
  'GET /reports/timeseries': 'Reports (spec item 5): their companies’ projects only',
  'GET /reports/timeseries.csv': 'Reports export (spec item 5)',
  'GET /reports/timeseries.xls': 'Reports export (spec item 5)',
  'GET /reports/timeseries.pdf': 'Reports export (spec item 5)',
  'GET /reports/timeseries.xlsx': 'Reports export (spec item 5)',
  'GET /reports/${def.key}.csv': 'Reports export (spec item 5)',
  'GET /reports/${def.key}.xls': 'Reports export (spec item 5)',
  'GET /reports/${def.key}.pdf': 'Reports export (spec item 5)',
  'GET /reports/${def.key}.xlsx': 'Reports export (spec item 5)',
  'GET /reports/export.${format}': 'Reports export (spec item 5)',
  'GET /admin/room-approvals': 'Room approvals (spec item 6): rooms in their companies’ buildings only',
  'POST /admin/room-approvals/decide': 'Room approvals (spec item 6): rooms in their companies’ buildings only',
  // Automatic rules (owner, 15 Dec 2026): a Manager manages their own companies' rules; rule-service refuses others (403).
  'GET /automation-rules': 'Automatic rules (owner, 15 Dec 2026): their companies’ rules only',
  'GET /automation-rules/options': 'Automatic rules: their companies, projects and people only',
  'POST /automation-rules': 'Automatic rules: a rule for one of their companies only',
  'PATCH /automation-rules/:id': 'Automatic rules: their companies’ rules only',
  'DELETE /automation-rules/:id': 'Automatic rules: their companies’ rules only',
  'GET /automation-rules/:id/runs': 'Automatic rules: their companies’ rules only',
  'GET /automation-rules/:id/runs/export.xlsx': 'Automatic rules (16 Dec 2026): their companies’ rules only',
  'POST /automation-rules/order': 'Automatic rules (16 Dec 2026): one of their companies’ rules only',
  'POST /automation-rules/test': 'Automatic rules: a rule for one of their companies only',
  'POST /automation-rules/reach': 'Automatic rules (17 Dec 2026): a rule for one of their companies only',
  'GET /automation-rules/reach': 'Automatic rules (17 Dec 2026): their companies’ rules only',
  // Management reports (owner, 26 Dec 2026): a Manager builds and sends their own companies'; an administrator approves.
  'GET /management-reports/overview': 'Management reports (owner, 26 Dec 2026): one of their companies only',
  'POST /management-reports/build': 'Management reports: one of their companies only, never All companies',
  'PUT /management-reports/:id/summary': 'Management reports: a draft of one of their companies only',
  'PUT /management-reports/:id/notes': 'Management reports: a draft of one of their companies only',
  'POST /management-reports/:id/summary/regenerate': 'Management reports: a draft of one of their companies only',
  'POST /management-reports/:id/ask-approval': 'Management reports: asks the administrators to approve their company’s draft',
  'GET /management-reports/:id/distribution': 'Management reports: who receives their company’s report, before sending',
  'POST /management-reports/:id/send': 'Management reports: an approved report of one of their companies only',
  // Room AI (16 Dec 2026): Rooms › Insights — room-ai.ts scopeOf keeps a Manager to their companies' buildings.
  'GET /admin/room-insights': 'Room insights: rooms in their companies’ buildings only',
  'POST /admin/room-insights/write': 'Room insights: rooms in their companies’ buildings only',
  'GET /admin/room-no-shows': 'Repeat room no-shows: rooms in their companies’ buildings only',
  'POST /admin/room-no-shows/release': 'Repeat room no-shows: rooms in their companies’ buildings only',
};

export type CompanyManagerRule = 'refuse' | 'open';

/** Same as manager-view.ts: a route registered with its full path keeps it in the companies table. */
const withApiPrefix = (key: string): string => {
  const at = key.indexOf(' ');
  return `${key.slice(0, at)} /api/v1${key.slice(at + 1)}`;
};

/** What the auth guard does with a company Manager's request (`${METHOD} ${pattern}`, the API prefix off). */
export function companyManagerRule(key: string): CompanyManagerRule {
  if (key in COMPANY_MANAGER_OPEN) return 'open';
  return ROUTE_CLASSES[key] === 'admin' || ROUTE_CLASSES[withApiPrefix(key)] === 'admin' ? 'refuse' : 'open';
}

/** The guard's refusal for a company Manager on an administrator-only route. */
export function assertCompanyManagerMayCall(key: string, roles: readonly string[]): void {
  if (isCompanyManagerRoles(roles) && companyManagerRule(key) === 'refuse') throw new ForbiddenError(COMPANY_MANAGER_WORDS.refused);
}
