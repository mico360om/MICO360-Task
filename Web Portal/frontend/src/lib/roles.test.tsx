import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { isCompanyManager, roleLabel, ROLE_LABELS } from './roles';
import { matchNavCommands, parseCommand } from './commands';
import { useAuthStore } from '../stores/auth-store';
import { Sidebar } from '../components/Sidebar';
import { AdminRoute, AdminSettingsRoute, AutomaticRulesRoute, RoomApprovalsRoute } from '../features/auth/AdminRoute';

// Manager role (owner, approved 10 Dec 2026): a company-wide account role between Employee and Administrator. The
// website shows a Manager Management, Reports and Room approvals, never the Admin group; the server decides the rest.

const signIn = (roles: string[]) =>
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'hana', roles }, accessToken: 'at', refreshToken: 'rt' });

beforeEach(() => {
  useAuthStore.getState().logout('remote');
});

describe('the Manager role in words', () => {
  it('a company Manager holds MANAGER and is not an administrator', () => {
    expect(isCompanyManager(['MANAGER'])).toBe(true);
    expect(isCompanyManager(['EMPLOYEE', 'MANAGER'])).toBe(true);
    expect(isCompanyManager(['ADMIN', 'MANAGER'])).toBe(false);
    expect(isCompanyManager(['EMPLOYEE'])).toBe(false);
    expect(isCompanyManager(undefined)).toBe(false);
    signIn(['MANAGER']);
    expect(useAuthStore.getState().isCompanyManager()).toBe(true);
    expect(useAuthStore.getState().isAdmin()).toBe(false);
  });

  it('the role is said "Manager"; the widest role wins', () => {
    expect(ROLE_LABELS.MANAGER).toBe('Manager');
    expect(roleLabel(['MANAGER'])).toBe('Manager');
    expect(roleLabel(['EMPLOYEE', 'MANAGER'])).toBe('Manager');
    expect(roleLabel(['ADMIN', 'MANAGER'])).toBe('Administrator');
    expect(roleLabel(['EMPLOYEE'])).toBe('Employee');
    expect(roleLabel(['CLIENT'])).toBe('Client');
    expect(roleLabel([])).toBe('Employee');
  });
});

describe('the menu for a Manager', () => {
  const names = () => screen.getAllByRole('link').map((l) => l.textContent);

  it('Management, Reports and Room approvals in Workspace — no Admin group', () => {
    render(
      <MemoryRouter>
        <Sidebar isAdmin={false} companyManager />
      </MemoryRouter>,
    );
    expect(names()).toEqual(expect.arrayContaining(['Management', 'Reports', 'Room approvals']));
    expect(screen.getByRole('link', { name: 'Room approvals' })).toHaveAttribute('href', '/admin/room-approvals');
    // Owner, 15 Dec 2026: a Manager manages their own companies' automatic rules.
    expect(screen.getByRole('link', { name: 'Automatic rules' })).toHaveAttribute('href', '/admin/settings/rules');
    for (const admin of ['User Management', 'AI Management', 'System Settings', 'Manage rooms', 'Clients']) expect(names()).not.toContain(admin);
    expect(screen.queryByText('Admin')).toBeNull();
  });

  it('an employee has none of them; an administrator has Room approvals once (in the Admin group)', () => {
    const { unmount } = render(
      <MemoryRouter>
        <Sidebar isAdmin={false} />
      </MemoryRouter>,
    );
    for (const n of ['Management', 'Reports', 'Room approvals', 'Automatic rules']) expect(names()).not.toContain(n);
    unmount();
    render(
      <MemoryRouter>
        <Sidebar isAdmin />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Meeting rooms' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reporting' }));
    expect(names().filter((n) => n === 'Room approvals')).toHaveLength(1);
    // An administrator reaches Automatic rules from System Settings (not a Workspace link).
    expect(names()).not.toContain('Automatic rules');
    expect(names()).toContain('Reports');
  });

  it('rooms turned off: no Room approvals for a Manager either', () => {
    render(
      <MemoryRouter>
        <Sidebar isAdmin={false} companyManager roomsEnabled={false} />
      </MemoryRouter>,
    );
    expect(names()).not.toContain('Room approvals');
    expect(names()).toContain('Reports');
  });
});

describe('the pages a Manager may open', () => {
  function at(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AdminRoute />}>
            <Route path="/reports" element={<div>Reports page</div>} />
          </Route>
          <Route element={<RoomApprovalsRoute />}>
            <Route path="/admin/room-approvals" element={<div>Approvals page</div>} />
          </Route>
          <Route element={<AutomaticRulesRoute />}>
            <Route path="/admin/settings/rules" element={<div>Rules page</div>} />
          </Route>
          <Route element={<AdminSettingsRoute />}>
            <Route path="/admin/users" element={<div>Users page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  }

  it('a Manager: Reports opens', () => {
    signIn(['MANAGER']);
    at('/reports');
    expect(screen.getByText('Reports page')).toBeInTheDocument();
  });

  it('a Manager: Room approvals opens', () => {
    signIn(['MANAGER']);
    at('/admin/room-approvals');
    expect(screen.getByText('Approvals page')).toBeInTheDocument();
  });

  it('a Manager (owner, 15 Dec 2026): Automatic rules opens; an employee: closed; an administrator: opens', () => {
    signIn(['MANAGER']);
    const { unmount } = at('/admin/settings/rules');
    expect(screen.getByText('Rules page')).toBeInTheDocument();
    unmount();
    signIn(['EMPLOYEE']);
    const second = at('/admin/settings/rules');
    expect(screen.queryByText('Rules page')).toBeNull();
    second.unmount();
    signIn(['ADMIN']);
    at('/admin/settings/rules');
    expect(screen.getByText('Rules page')).toBeInTheDocument();
  });

  it('a Manager: User Management is closed', () => {
    signIn(['MANAGER']);
    at('/admin/users');
    expect(screen.queryByText('Users page')).toBeNull();
    expect(screen.getByRole('heading')).toBeInTheDocument();
  });

  it('an employee: Reports and Room approvals are closed', () => {
    signIn(['EMPLOYEE']);
    const { unmount } = at('/reports');
    expect(screen.queryByText('Reports page')).toBeNull();
    unmount();
    at('/admin/room-approvals');
    expect(screen.queryByText('Approvals page')).toBeNull();
  });
});

describe('the search box’s "go to" for a Manager', () => {
  it('Reports and Management are there; the admin pages are not', () => {
    const labels = matchNavCommands('', false, false, true).map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['Reports', 'Management']));
    expect(labels).not.toContain('User Management');
    expect(labels).not.toContain('System Settings');
    expect(parseCommand('go to reports', false, false, true)).toMatchObject({ type: 'navigate', to: '/reports' });
    expect(parseCommand('go to reports', false, false, false)).toBeNull();
  });
});

