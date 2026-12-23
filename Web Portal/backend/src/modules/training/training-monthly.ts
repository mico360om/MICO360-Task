/**
 * Who is part of monthly reporting, for the Learning Hub's "Monthly reports" module (Dec 2026), pure. The same rule
 * as the side menu's (monthly-reports/report-service.ts access): a person who writes or reviews a report of an
 * ACTIVE assignment — named, or as a Manager of the target's company when the assignment says so — or whom a
 * management report's list reaches (named, copied in, or their company's Managers). Administrators are not asked
 * here: the module names them itself.
 */
export interface MonthlyAssignment {
  active: boolean;
  submitterIds: readonly string[];
  reviewerIds: readonly string[];
  reviewManagers: boolean;
  targets: readonly { targetKey: string }[];
}

export interface MonthlyFacts {
  assignments: readonly MonthlyAssignment[];
  /** Each target's company (null or shared: no company's Managers review it). */
  targets: ReadonlyMap<string, { companyId: string | null; shared: boolean }>;
  distribution: readonly { scopeKey: string; kind: string; userId: string | null }[];
}

export const NO_MONTHLY_FACTS: MonthlyFacts = { assignments: [], targets: new Map(), distribution: [] };

const COMPANY_SCOPE = 'company:';

/** `managerCompanyIds`: the active companies they lead as a company Manager ([] for anyone else). */
export function inMonthlyReports(facts: MonthlyFacts, p: { id: string; managerCompanyIds: readonly string[] }): boolean {
  const leads = (companyId: string | null | undefined) => !!companyId && p.managerCompanyIds.includes(companyId);
  for (const a of facts.assignments) {
    if (!a.active) continue;
    if (a.submitterIds.includes(p.id) || a.reviewerIds.includes(p.id)) return true;
    if (a.reviewManagers && p.managerCompanyIds.length > 0) {
      for (const t of a.targets) {
        const target = facts.targets.get(t.targetKey);
        if (target && !target.shared && leads(target.companyId)) return true;
      }
    }
  }
  return facts.distribution.some(
    (d) => (d.kind === 'USER' && d.userId === p.id) || (d.kind === 'MANAGERS' && d.scopeKey.startsWith(COMPANY_SCOPE) && leads(d.scopeKey.slice(COMPANY_SCOPE.length))),
  );
}
