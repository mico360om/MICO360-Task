import { describe, expect, it } from 'vitest';
import { findDepartment, planFill, type FillDepartment, type FillPerson } from './import-fill';

const DEPTS: FillDepartment[] = [
  { id: 'eng', name: 'Engineering', code: 'ENG', companyId: null, active: true },
  { id: 'c-site', name: 'Site Works', code: 'SW', companyId: 'co-c', active: true },
  { id: 'f-qa', name: 'Quality', code: 'QA', companyId: 'co-f', active: true },
  { id: 'old', name: 'Archive Team', code: null, companyId: null, active: false },
];
const ctx = { departments: DEPTS };
const amal: FillPerson = { id: 'amal', departmentId: null, companyIds: ['co-c'], client: false };

describe('findDepartment (by name or code, usable in the person’s companies)', () => {
  it('finds a shared or own-company department by name or code, ignoring case', () => {
    expect(findDepartment('engineering', ['co-c'], DEPTS)).toEqual({ department: DEPTS[0] });
    expect(findDepartment('sw', ['co-c'], DEPTS)).toEqual({ department: DEPTS[1] });
  });
  it('refuses unknown, another company’s and inactive ones, in words', () => {
    expect(findDepartment('Finance', ['co-c'], DEPTS)).toEqual({ problem: 'No department named “Finance”.' });
    expect(findDepartment('Quality', ['co-c'], DEPTS)).toEqual({ problem: 'The department “Quality” belongs to another company.' });
    expect(findDepartment('Archive Team', ['co-c'], DEPTS)).toEqual({ problem: 'The department “Archive Team” is inactive.' });
  });
  it('a name matching two usable departments is a problem (use its code)', () => {
    const twin = [...DEPTS, { id: 'eng2', name: 'Site', code: 'ENG', companyId: 'co-c', active: true }];
    expect(findDepartment('ENG', ['co-c'], twin)).toEqual({ problem: 'More than one department is called “ENG”. Use its code.' });
  });
});

describe('planFill (fills only empty details)', () => {
  const cells = (m: Record<string, string>) => (k: string) => m[k] ?? '';
  it('fills an empty Department', () => {
    const p = planFill(amal, cells({ department: 'Engineering' }), ctx);
    expect(p.problems).toEqual([]);
    expect(p.fills.map((f) => [f.field.key, f.value])).toEqual([['department', 'eng']]);
  });
  it('never overwrites a Department they already have; an empty cell fills nothing', () => {
    expect(planFill({ ...amal, departmentId: 'c-site' }, cells({ department: 'Engineering' }), ctx).fills).toEqual([]);
    expect(planFill(amal, cells({}), ctx).fills).toEqual([]);
  });
  it('a client never gets one', () => {
    expect(planFill({ ...amal, client: true }, cells({ department: 'Engineering' }), ctx).problems).toEqual(['Clients have no department.']);
  });
});
