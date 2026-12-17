import { describe, it, expect } from 'vitest';
import { levelOf, mayRead, LEVELS, levelAtLeast } from './rule-access';
import { COMPANY_MANAGER_ROLE } from '../../auth/company-manager';

describe('MICO AI rules: the asker’s level', () => {
  it('administrator, company Manager, someone who runs a project, everyone else', () => {
    expect(levelOf(['ADMIN'], [])).toBe('admin');
    expect(levelOf(['ADMIN', COMPANY_MANAGER_ROLE], [])).toBe('admin');
    expect(levelOf([COMPANY_MANAGER_ROLE], [])).toBe('manager');
    expect(levelOf(['EMPLOYEE'], ['p1'])).toBe('project_manager');
    expect(levelOf(['EMPLOYEE'], [])).toBe('everyone');
    expect(levelOf([], [])).toBe('everyone');
  });

  it('a rule is read at its audience’s level and above, never below', () => {
    expect(LEVELS).toEqual(['everyone', 'project_manager', 'manager', 'admin']);
    expect(mayRead('everyone', 'everyone')).toBe(true);
    expect(mayRead('project_manager', 'everyone')).toBe(false);
    expect(mayRead('project_manager', 'project_manager')).toBe(true);
    expect(mayRead('manager', 'project_manager')).toBe(false);
    expect(mayRead('manager', 'manager')).toBe(true);
    expect(mayRead('admin', 'manager')).toBe(false);
    expect(mayRead('admin', 'admin')).toBe(true);
    expect(levelAtLeast('admin', 'everyone')).toBe(true);
  });
});
