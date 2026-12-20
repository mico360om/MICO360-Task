import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DashboardPage } from './DashboardPage';
import { useAuthStore } from '../stores/auth-store';

// Department Management (design §4 Filters): the Dashboard's company figures (Tasks by status, Project completion and
// the All tasks / Overdue tiles) follow a Department filter, remembered on this device. Demo names only.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const DEPTS = [
  { id: 'd-eng', name: 'Engineering', code: null, active: true, companyId: null, companyName: null, scope: 'shared', heads: [], people: 2, projects: 1, misfits: 0, canManage: true, description: null },
  { id: 'd-ops', name: 'Operations', code: null, active: true, companyId: null, companyName: null, scope: 'shared', heads: [], people: 1, projects: 1, misfits: 0, canManage: true, description: null },
];
const urls = () => (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([u]) => String(u));

function serve(departments: unknown[] = DEPTS) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (/\/reports\/status(\?|$)/.test(u)) return json({ data: u.includes('departmentIds=') ? { TODO: 1 } : { TODO: 1, DONE: 2 } });
      if (/\/reports\/projects(\?|$)/.test(u))
        return json({ data: u.includes('departmentIds=') ? [{ projectId: 'p1', projectName: 'Contoso Tower', total: 5, completed: 1, overdue: 1, completionPct: 20 }] : [{ projectId: 'p1', projectName: 'Contoso Tower', total: 5, completed: 1, overdue: 1, completionPct: 20 }, { projectId: 'p2', projectName: 'Fabrikam Depot', total: 4, completed: 2, overdue: 0, completionPct: 50 }] });
      if (/\/departments(\?|$)/.test(u)) return json({ data: departments });
      if (u.endsWith('/tasks/mine')) return json({ data: [] });
      if (u.includes('/projects')) return json({ data: [{ id: 'p1' }, { id: 'p2' }] });
      return json({ data: [] });
    }),
  );
}
function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const admin = () => useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
  localStorage.clear();
});

describe('Dashboard: the Department filter on the company figures', () => {
  it('with no department chosen the figures are asked for exactly as before (no departmentIds)', async () => {
    admin();
    serve();
    renderPage();
    await waitFor(() => expect(urls().some((u) => /\/reports\/status$/.test(u))).toBe(true));
    expect(urls().some((u) => /\/reports\/projects$/.test(u))).toBe(true);
    expect(urls().some((u) => u.includes('departmentIds='))).toBe(false);
    await waitFor(() => expect(screen.getByText('9')).toBeInTheDocument()); // 5 + 4 tasks
  });

  it('choosing departments narrows the figures (asked of the server, which keeps hidden projects out) and is remembered', async () => {
    admin();
    serve();
    renderPage();
    const filter = await screen.findByRole('button', { name: /^Department filter: All departments/ });
    await userEvent.click(filter);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Engineering/ }));
    await waitFor(() => expect(urls().some((u) => /\/reports\/status\?/.test(u) && u.includes('departmentIds=d-eng'))).toBe(true));
    expect(urls().some((u) => /\/reports\/projects\?/.test(u) && u.includes('departmentIds=d-eng'))).toBe(true);
    await waitFor(() => expect(screen.getByText('5')).toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem('dept-filter:dashboard') ?? 'null')).toEqual({ ids: ['d-eng'], none: false });
  });

  it('“No department” is a choice too', async () => {
    admin();
    serve();
    localStorage.setItem('dept-filter:dashboard', JSON.stringify({ ids: [], none: true }));
    renderPage();
    await waitFor(() => expect(urls().some((u) => /\/reports\/status\?/.test(u) && u.includes('departmentIds=none'))).toBe(true));
  });

  it('someone without the company figures gets no filter and no extra request', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u2', email: 'e@b.c', username: 'emp', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
    serve();
    renderPage();
    expect(await screen.findByText('My tasks')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Department filter/ })).toBeNull();
    expect(urls().some((u) => /\/departments(\?|$)/.test(u))).toBe(false);
  });
});
