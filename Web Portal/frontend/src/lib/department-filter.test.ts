import { beforeEach, describe, expect, it } from 'vitest';
import { departmentQuery, keepKnown, loadDepartmentFilter, personMatches, projectMatches, saveDepartmentFilter } from './department-filter';

describe('department filter', () => {
  beforeEach(() => localStorage.clear());

  it('matches projects by any chosen department, or by having none when No department is chosen', () => {
    expect(projectMatches({ ids: [], none: false }, ['eng'])).toBe(true);
    expect(projectMatches({ ids: ['eng'], none: false }, ['ops', 'eng'])).toBe(true);
    expect(projectMatches({ ids: ['eng'], none: false }, [])).toBe(false);
    expect(projectMatches({ ids: [], none: true }, [])).toBe(true);
    expect(projectMatches({ ids: [], none: true }, ['eng'])).toBe(false);
  });

  it('matches people by their one department', () => {
    expect(personMatches({ ids: ['eng'], none: false }, 'eng')).toBe(true);
    expect(personMatches({ ids: ['eng'], none: false }, null)).toBe(false);
    expect(personMatches({ ids: ['eng'], none: true }, null)).toBe(true);
  });

  it('says it as the server reads it, and is remembered per page on this device', () => {
    expect(departmentQuery({ ids: ['a', 'b'], none: true })).toBe('a,b,none');
    saveDepartmentFilter('projects', { ids: ['eng'], none: false });
    expect(loadDepartmentFilter('projects')).toEqual({ ids: ['eng'], none: false });
    expect(loadDepartmentFilter('users')).toEqual({ ids: [], none: false });
    localStorage.setItem('dept-filter:users', '{"ids":["<x>",5],"none":"yes"}');
    expect(loadDepartmentFilter('users')).toEqual({ ids: [], none: false });
    saveDepartmentFilter('projects', { ids: [], none: false });
    expect(localStorage.getItem('dept-filter:projects')).toBeNull();
  });

  it('forgets departments that are gone', () => {
    expect(keepKnown({ ids: ['eng', 'gone'], none: true }, new Set(['eng']))).toEqual({ ids: ['eng'], none: true });
  });
});
