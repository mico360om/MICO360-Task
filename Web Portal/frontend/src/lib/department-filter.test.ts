import { beforeEach, describe, expect, it } from 'vitest';
import { departmentQuery, keepKnown, keepProjectItems, loadDepartmentFilter, personMatches, projectMatches, projectsLeftOut, saveDepartmentFilter } from './department-filter';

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

describe('department filter: project items and left-out projects (Dashboard, Calendar, board)', () => {
  const projects = [
    { id: 'p1', departments: [{ id: 'eng' }] },
    { id: 'p2', departments: [{ id: 'ops' }, { id: 'eng' }] },
    { id: 'p3', departments: [] },
    { id: 'p4' }, // an older server: no departments
  ];
  const items = [{ k: 'a', projectId: 'p1' }, { k: 'b', projectId: 'p3' }, { k: 'c' }, { k: 'd', projectId: null }, { k: 'e', projectId: 'hidden' }];

  it('no filter: the very same list, untouched', () => {
    expect(keepProjectItems(items, { ids: [], none: false }, projects)).toBe(items);
    expect(projectsLeftOut(projects, { ids: [], none: false }).size).toBe(0);
  });

  it('keeps items without a project; a project item only when its project matches (an unknown project never does unless “No department”)', () => {
    expect(keepProjectItems(items, { ids: ['eng'], none: false }, projects).map((i) => i.k)).toEqual(['a', 'c', 'd']);
    expect(keepProjectItems(items, { ids: [], none: true }, projects).map((i) => i.k)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('lists the projects a filter leaves out (several departments, and “No department”)', () => {
    expect([...projectsLeftOut(projects, { ids: ['ops'], none: false })].sort()).toEqual(['p1', 'p3', 'p4']);
    expect([...projectsLeftOut(projects, { ids: ['ops'], none: true })].sort()).toEqual(['p1']);
  });
});
