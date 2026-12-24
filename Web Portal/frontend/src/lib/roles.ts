/**
 * Account roles in plain words. Manager role (owner, approved 10 Dec 2026): MANAGER is a company-wide role on the
 * account, shown as "Manager", between Employee and Administrator — not a project's manager (a MANAGER member of a
 * project's team, "runs this project"). A Manager sees and runs every project of their companies, with Management,
 * Reports, Workload, KPIs and Room approvals for those companies; the admin pages stay administrators'. The server
 * decides every one of those; the website only shows or hides what the server allows.
 */
import { msg } from './i18n';

export const ADMIN_ROLE = 'ADMIN';
export const MANAGER_ROLE = 'MANAGER';
export const EMPLOYEE_ROLE = 'EMPLOYEE';
export const CLIENT_ROLE = 'CLIENT';

export const ROLE_LABELS: Readonly<Record<string, string>> = {
  [ADMIN_ROLE]: msg('Administrator'),
  [MANAGER_ROLE]: msg('Manager'),
  [EMPLOYEE_ROLE]: msg('Employee'),
  [CLIENT_ROLE]: msg('Client'),
};

/** A company Manager: holds the Manager role and is not an administrator (an administrator's rights are wider). */
export function isCompanyManager(roles: readonly string[] | null | undefined): boolean {
  return !!roles && roles.includes(MANAGER_ROLE) && !roles.includes(ADMIN_ROLE);
}

/**
 * Lists more than their own projects — every project (an administrator) or every one of their companies (a company
 * Manager) — so "Show my projects only" is theirs to turn on (owner, 24 Dec 2026: Managers too).
 */
export function mayShowOwnProjectsOnly(roles: readonly string[] | null | undefined): boolean {
  return !!roles && (roles.includes(ADMIN_ROLE) || roles.includes(MANAGER_ROLE));
}

/** The one word for a person's role, the widest first: Administrator, Manager, Client, else Employee. */
export function roleLabel(roles: readonly string[] | null | undefined): string {
  const r = roles ?? [];
  if (r.includes(ADMIN_ROLE)) return ROLE_LABELS[ADMIN_ROLE]!;
  if (r.includes(MANAGER_ROLE)) return ROLE_LABELS[MANAGER_ROLE]!;
  if (r.includes(CLIENT_ROLE)) return ROLE_LABELS[CLIENT_ROLE]!;
  return ROLE_LABELS[EMPLOYEE_ROLE]!;
}

/** The words under the role choice (New user, Edit user). */
export const MANAGER_HINT = msg('Sees and runs every project of their companies, with Management and Reports. Not the admin pages.');
