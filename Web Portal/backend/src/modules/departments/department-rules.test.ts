import { describe, expect, it } from 'vitest';
import { DEPT_LIMITS, SHARED_SCOPE, cleanDeptText, fits, mayManage, parseDepartmentFilter, scopeKeyOf, usableIn } from './department-rules';

describe('department rules', () => {
  it('a shared department has the shared scope key; a company-only one its company id', () => {
    expect(SHARED_SCOPE).toBe('shared');
    expect(scopeKeyOf(null)).toBe('shared');
    expect(scopeKeyOf('co1')).toBe('co1');
  });

  it('limits: name 80, code 12, description 500; text trimmed and folded, empty → null', () => {
    expect(DEPT_LIMITS).toEqual({ name: 80, code: 12, description: 500 });
    expect(cleanDeptText('  Site   works ', 80, 'name')).toBe('Site works');
    expect(cleanDeptText('   ', 80, 'name')).toBeNull();
    expect(() => cleanDeptText('x'.repeat(81), 80, 'name')).toThrow(/at most 80/i);
  });

  it('usable: active and shared, or company-only of one of the companies; fits ignores active', () => {
    const shared = { companyId: null, active: true };
    const acme = { companyId: 'acme', active: true };
    expect(usableIn(shared, [])).toBe(true);
    expect(usableIn(acme, ['acme', 'b'])).toBe(true);
    expect(usableIn(acme, ['b'])).toBe(false);
    expect(usableIn({ ...acme, active: false }, ['acme'])).toBe(false);
    expect(fits({ ...acme, active: false }, ['acme'])).toBe(true);
    expect(fits(acme, [])).toBe(false);
  });

  it('administrators manage every department; a company Manager only their own companies’ company-only ones', () => {
    const admin = { admin: true, managerCompanyIds: [] };
    const mgr = { admin: false, managerCompanyIds: ['acme'] };
    expect(mayManage(admin, { companyId: null })).toBe(true);
    expect(mayManage(mgr, { companyId: 'acme' })).toBe(true);
    expect(mayManage(mgr, { companyId: null })).toBe(false);
    expect(mayManage(mgr, { companyId: 'other' })).toBe(false);
    expect(mayManage({ admin: false, managerCompanyIds: [] }, { companyId: 'acme' })).toBe(false);
  });

  it('a filter: ids separated by commas plus "none"; absent or empty → null; at most 50; junk refused', () => {
    expect(parseDepartmentFilter('a1,b2,none')).toEqual({ ids: ['a1', 'b2'], none: true });
    expect(parseDepartmentFilter('none')).toEqual({ ids: [], none: true });
    expect(parseDepartmentFilter(' a1 , a1 ')).toEqual({ ids: ['a1'], none: false });
    expect(parseDepartmentFilter('')).toBeNull();
    expect(parseDepartmentFilter(undefined)).toBeNull();
    expect(() => parseDepartmentFilter('a;drop')).toThrow();
    expect(() => parseDepartmentFilter(Array.from({ length: 51 }, (_, i) => `d${i}`).join(','))).toThrow();
  });
});
