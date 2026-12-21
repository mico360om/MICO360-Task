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

describe('planFill: Birthday (20 Dec 2026)', () => {
  const cells = (m: Record<string, string>) => (k: string) => m[k] ?? '';
  const now = { departments: DEPTS, now: new Date('2026-12-20T08:00:00Z') };
  it('fills an empty birthday (day and month, the year optional) beside an empty department', () => {
    const p = planFill(amal, cells({ department: 'ENG', birthday: '15 March 1990' }), now);
    expect(p.fills.map((f) => [f.field.key, f.value])).toEqual([['department', 'eng'], ['birthday', { month: 3, day: 15, year: 1990 }]]);
    // As when the person saves it: a birthday ends "Prefers not to say".
    expect(p.fills[1]!.field.data(p.fills[1]!.value)).toEqual({ birthMonth: 3, birthDay: 15, birthYear: 1990, birthdayDeclined: false });
    expect(p.fills[1]!.field.audit(p.fills[1]!.value, now)).toEqual({ key: 'birthday', value: '15/3' });
  });
  it('never overwrites a birthday they already have; a cell that isn’t a date is a problem; clients have none', () => {
    expect(planFill({ ...amal, hasBirthday: true }, cells({ birthday: '15/03' }), now).fills).toEqual([]);
    expect(planFill(amal, cells({ birthday: 'soon' }), now).problems).toEqual(['“soon” isn’t a birthday. Use a day and month such as 15 March or 15/03.']);
    expect(planFill({ ...amal, client: true }, cells({ birthday: '15/03' }), now).problems).toEqual(['Client accounts have no birthday here.']);
  });
});
