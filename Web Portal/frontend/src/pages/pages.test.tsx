import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { NotificationsPage } from './NotificationsPage';
import { ReportsPage } from './ReportsPage';
import { DashboardPage } from './DashboardPage';
import { ProjectDetailPage } from './ProjectDetailPage';
import { useAuthStore } from '../stores/auth-store';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}
function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

afterEach(() => vi.restoreAllMocks());

describe('NotificationsPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [{ id: 'n1', type: 'TASK_ASSIGNED', title: 'You were assigned a task', body: null, readAt: null, createdAt: '' }] })));
  });
  it('lists notifications from the API', async () => {
    renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('You were assigned a task')).toBeInTheDocument());
  });

  it('says a read one more quietly than an unread one (as the bell does)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [
      { id: 'n1', type: 'TASK_ASSIGNED', title: 'Unread one', body: null, readAt: null, createdAt: '' },
      { id: 'n2', type: 'TASK_ASSIGNED', title: 'Read one', body: null, readAt: '2026-10-01T00:00:00.000Z', createdAt: '' },
    ] })));
    renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    expect(await screen.findByText('Unread one')).toHaveClass('font-medium', 'text-ink');
    expect(screen.getByText('Read one')).toHaveClass('text-ink-2');
    expect(screen.getByText('Read one')).not.toHaveClass('font-medium');
  });

  it('holds the list’s place with rows while it loads, and says so (no bare “Loading…”)', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    expect(screen.getByRole('status', { name: 'Loading notifications' }).querySelectorAll('[data-skeleton-row]').length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('with nothing yet in a company with projects, says “all caught up”', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json({ data: String(url).endsWith('/projects') ? [{ id: 'p1' }] : [] })));
    renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    expect(await screen.findByText('You’re all caught up')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create a project' })).not.toBeInTheDocument();
  });

  it('on a company’s first day (no projects), points to the first step', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [] })));
    renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Create a project' })).toHaveAttribute('href', '/projects?new=1');
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
  });

  // t1234: the owner asked for the full width (6 Nov, "Increase the width of page"; NotificationsPage.test.tsx).
  it('uses the full content width on a wide screen, like the other list pages', async () => {
    const { container } = renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    await screen.findByText('You were assigned a task');
    const page = container.firstElementChild as HTMLElement;
    expect(page.className).not.toMatch(/max-w-4xl/);
  });

  it('a failed load is the shared “Couldn’t load … Retry” message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'X', message: 'down' } }), { status: 500 })));
    renderWithQuery(<MemoryRouter><NotificationsPage /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load notifications. Retry');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});

describe('ReportsPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (/\/reports\/status(\?|$)/.test(u)) return json({ data: { TODO: 4, DONE: 6 } });
      if (/\/reports\/workload(\?|$)/.test(u)) return json({ data: [{ userId: 'u1', username: 'ada', assigned: 5, completed: 3, overdue: 1 }] });
      if (/\/reports\/completion(\?|$)/.test(u)) return json({ data: { total: 10, completed: 6, onTime: 4, late: 2, unclassified: 0, onTimeRate: 67 } });
      return json({ data: [{ projectId: 'p1', projectName: 'MICO360', total: 5, completed: 2, overdue: 1, completionPct: 40 }] });
    }));
  });
  it('renders a report dashboard: project progress, status, workload and on-time delivery', async () => {
    renderWithQuery(<MemoryRouter><ReportsPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('MICO360')).toBeInTheDocument()); // project progress row
    expect(screen.getByText('40%')).toBeInTheDocument(); // its completion %
    expect(screen.getByText('Tasks by status')).toBeInTheDocument();
    expect(screen.getByText('On-time delivery')).toBeInTheDocument();
    expect(screen.getByText('Employee workload')).toBeInTheDocument();
    expect(screen.getAllByText('ada').length).toBeGreaterThan(0); // workload chart + table row
  });
});

describe('DashboardPage (admin)', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (/\/reports\/status(\?|$)/.test(u)) return json({ data: { TODO: 4, DONE: 6 } });
      if (u.endsWith('/reports/projects')) return json({ data: [{ projectId: 'p1', projectName: 'MICO360', total: 10, completed: 6, overdue: 1, completionPct: 60 }] });
      if (u.endsWith('/tasks/mine')) return json({ data: [{ id: 't1', key: 'MICO-1', title: 'Mine', description: '', projectId: 'p1', columnId: 'c1', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' }] });
      return json({ data: [{ id: 'p1', name: 'MICO360' }] }); // projects
    }));
  });
  afterEach(() => useAuthStore.getState().logout());

  it('shows admin stat tiles and the status + project charts', async () => {
    renderWithQuery(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('Tasks by status')).toBeInTheDocument());
    expect(screen.getByText('Project completion')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('MICO360').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Done').length).toBeGreaterThan(0); // status chart label, named as on the board (not the raw DONE code)
    expect(screen.getByLabelText(/filter by project/i)).toBeInTheDocument();
  });
});

describe('ProjectDetailPage', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/members')) return json({ data: [{ id: 'u9', username: 'omar', email: 'o@x', firstName: 'Omar', lastName: 'A' }] });
      if (u.endsWith('/users') || u.endsWith('/users/directory')) return json({ data: [{ id: 'u9', username: 'omar', email: 'o@x', firstName: 'Omar', lastName: 'A' }, { id: 'u5', username: 'ada', email: 'a@x', firstName: 'Ada', lastName: 'L' }] });
      return json({ data: { id: 'p1', code: 'MICO', name: 'MICO Platform', description: 'Desc', clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#8B1E1E', createdAt: '', updatedAt: '' } });
    }));
  });
  afterEach(() => useAuthStore.getState().logout());

  it('shows the project and manages team members on the Team tab', async () => {
    render(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <Routes>
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'MICO Platform' })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('tab', { name: /team/i }));
    await waitFor(() => expect(screen.getByText('Omar A')).toBeInTheDocument());
    expect(screen.getByLabelText(/add a member/i)).toBeInTheDocument(); // admin can manage
  });
});

describe('ReportsPage exports', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [{ projectId: 'p1', projectName: 'MICO360', total: 5, completed: 2, overdue: 1, completionPct: 40 }] })));
  });
  it('fetches the right export endpoint for each format button', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (/\.(csv|xlsx|pdf)(\?|$)/.test(u)) return new Response('export-bytes', { status: 200, headers: { 'content-type': 'application/octet-stream' } });
      // Department Management: no departments (the Department filter and report stay hidden).
      if (/\/departments(\?|$)/.test(u)) return json({ data: [] });
      if (/\/reports\/status(\?|$)/.test(u)) return json({ data: { DONE: 6 } });
      if (/\/reports\/workload(\?|$)/.test(u)) return json({ data: [] });
      if (/\/reports\/completion(\?|$)/.test(u)) return json({ data: { total: 0, completed: 0, onTime: 0, late: 0, unclassified: 0, onTimeRate: 0 } });
      return json({ data: [{ projectId: 'p1', projectName: 'MICO360', total: 5, completed: 2, overdue: 1, completionPct: 40 }] });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('URL', class extends URL { static createObjectURL = () => 'blob:mock'; static revokeObjectURL = () => {}; });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderWithQuery(<MemoryRouter><ReportsPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText('MICO360')).toBeInTheDocument());

    // A single report (CSV isn't offered for the full report).
    await userEvent.click(screen.getByRole('button', { name: /report to export/i }));
    await userEvent.click(await screen.findByRole('option', { name: /project performance/i }));
    await userEvent.click(screen.getByRole('button', { name: /^CSV$/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => /\/reports\/projects\.csv(\?|$)/.test(String(c[0])))).toBe(true));

    await userEvent.click(screen.getByRole('button', { name: /^Excel$/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => /\/reports\/projects\.xlsx(\?|$)/.test(String(c[0])))).toBe(true));

    await userEvent.click(screen.getByRole('button', { name: /^PDF$/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => /\/reports\/projects\.pdf(\?|$)/.test(String(c[0])))).toBe(true));
  });
});
