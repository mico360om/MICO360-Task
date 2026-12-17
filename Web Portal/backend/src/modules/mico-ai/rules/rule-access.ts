import { isCompanyManagerRoles } from '../../auth/company-manager';

/**
 * Who may read which rule (owner, 17 Dec 2026: "own level only"). A person hears the rules of their own
 * role and below: everyone's rules; a project's running rules once they run a project; the company
 * Manager's once they hold the Manager role; the administrators' only as an administrator. The levels come
 * from the same role helpers the auth guard uses (auth/company-manager.ts) and from `canManageProject`.
 */
export const LEVELS = ['everyone', 'project_manager', 'manager', 'admin'] as const;
export type RuleLevel = (typeof LEVELS)[number];

const rank = (l: RuleLevel) => LEVELS.indexOf(l);

/** The asker's level: their roles, and the projects they run (`canManageProject`). */
export function levelOf(roles: readonly string[], runsProjectIds: readonly string[]): RuleLevel {
  if (roles.includes('ADMIN')) return 'admin';
  if (isCompanyManagerRoles(roles)) return 'manager';
  return runsProjectIds.length > 0 ? 'project_manager' : 'everyone';
}

export const levelAtLeast = (level: RuleLevel, wanted: RuleLevel): boolean => rank(level) >= rank(wanted);

/** May someone at `level` read a rule written for `audience`? */
export const mayRead = (audience: RuleLevel, level: RuleLevel): boolean => levelAtLeast(level, audience);
