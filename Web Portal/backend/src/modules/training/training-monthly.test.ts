import { describe, expect, it } from 'vitest';
import { NO_MONTHLY_FACTS, inMonthlyReports, type MonthlyAssignment, type MonthlyFacts } from './training-monthly';

const a = (o: Partial<MonthlyAssignment> = {}): MonthlyAssignment => ({ active: true, submitterIds: [], reviewerIds: [], reviewManagers: false, targets: [{ targetKey: 'project:p1' }], ...o });
const facts = (o: Partial<MonthlyFacts> = {}): MonthlyFacts => ({ ...NO_MONTHLY_FACTS, targets: new Map([['project:p1', { companyId: 'A', shared: false }]]), ...o });
const person = (id: string, managerCompanyIds: string[] = []) => ({ id, managerCompanyIds });

describe('inMonthlyReports (the Learning Hub’s Monthly reports module)', () => {
  it('nobody while nothing is assigned or sent', () => {
    expect(inMonthlyReports(NO_MONTHLY_FACTS, person('u'))).toBe(false);
    expect(inMonthlyReports(NO_MONTHLY_FACTS, person('m', ['A']))).toBe(false);
  });
  it('a named writer or reviewer of an active assignment; a paused assignment does not count', () => {
    expect(inMonthlyReports(facts({ assignments: [a({ submitterIds: ['w'] })] }), person('w'))).toBe(true);
    expect(inMonthlyReports(facts({ assignments: [a({ reviewerIds: ['r'] })] }), person('r'))).toBe(true);
    expect(inMonthlyReports(facts({ assignments: [a({ submitterIds: ['w'] })] }), person('other'))).toBe(false);
    expect(inMonthlyReports(facts({ assignments: [a({ submitterIds: ['w'], active: false })] }), person('w'))).toBe(false);
  });
  it('the Managers of the target’s company review when the assignment says so — never a shared target or another company', () => {
    const f = facts({ assignments: [a({ reviewManagers: true })] });
    expect(inMonthlyReports(f, person('m', ['A']))).toBe(true);
    expect(inMonthlyReports(f, person('m', ['B']))).toBe(false);
    expect(inMonthlyReports(f, person('employee'))).toBe(false);
    expect(inMonthlyReports(facts({ assignments: [a()] }), person('m', ['A']))).toBe(false);
    const shared = facts({ assignments: [a({ reviewManagers: true, targets: [{ targetKey: 'department:d' }] })], targets: new Map([['department:d', { companyId: null, shared: true }]]) });
    expect(inMonthlyReports(shared, person('m', ['A']))).toBe(false);
  });
  it('a management report’s list: a named person, or the company’s Managers (never through "All companies" or the administrators’ row)', () => {
    expect(inMonthlyReports(facts({ distribution: [{ scopeKey: 'all', kind: 'USER', userId: 'u' }] }), person('u'))).toBe(true);
    expect(inMonthlyReports(facts({ distribution: [{ scopeKey: 'company:A', kind: 'MANAGERS', userId: null }] }), person('m', ['A']))).toBe(true);
    expect(inMonthlyReports(facts({ distribution: [{ scopeKey: 'company:A', kind: 'MANAGERS', userId: null }] }), person('m', ['B']))).toBe(false);
    expect(inMonthlyReports(facts({ distribution: [{ scopeKey: 'all', kind: 'MANAGERS', userId: null }] }), person('m', ['A']))).toBe(false);
    expect(inMonthlyReports(facts({ distribution: [{ scopeKey: 'all', kind: 'ADMINS', userId: null }] }), person('u'))).toBe(false);
  });
});
