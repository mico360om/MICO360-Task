import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DepartmentsPage } from './DepartmentsPage';
import { DepartmentPage } from './DepartmentPage';
import { useAuthStore } from '../stores/auth-store';
import { MY_COMPANIES_KEY } from '../api/companies';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const engineering = { id: 'd1', name: 'Engineering', code: 'ENG', description: 'Builds things', active: true, companyId: null, scope: 'shared', companyName: null, heads: [{ id: 'u1', name: 'Ada Lovelace' }], people: 3, projects: 2, misfits: 0, canManage: true };
const finance = { id: 'd2', name: 'Finance', code: null, description: null, active: false, companyId: 'c1', scope: 'company', companyName: 'Contoso', heads: [], people: 0, projects: 0, misfits: 0, canManage: true };
const readOnly = { ...engineering, id: 'd3', name: 'Quality', code: 'QA', canManage: false };

let calls: Array<{ url: string; method: string; body?: unknown }>;
function server(list: unknown[], extra: (url: string, method: string) => Response | null = () => null) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const answer = extra(u, method);
    if (answer) return answer;
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
    if (/\/departments$/.test(u) && method === 'GET') return json({ data: list });
    return json({ data: [] });
  }));
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(MY_COMPANIES_KEY, { companies: [{ id: 'c1', name: 'Contoso', code: 'CON', status: 'ACTIVE' }], primaryCompanyId: 'c1', allArchived: false, siteCompanyCount: 2 });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/departments" element={<DepartmentsPage />} />
          <Route path="/departments/:id" element={<DepartmentPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('DepartmentsPage', () => {
  it('lists the active departments with their heads, people and projects; inactive ones behind a tick', async () => {
    server([engineering, finance]);
    renderAt('/departments');
    const card = await screen.findByText('Engineering');
    const item = card.closest('li')!;
    expect(within(item).getByText(/Shared by every company/)).toBeInTheDocument();
    expect(within(item).getByText('Heads: Ada Lovelace')).toBeInTheDocument();
    expect(within(item).getByText(/3 people · 2 projects/)).toBeInTheDocument();
    expect(screen.queryByText('Finance')).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show inactive (1)' }));
    expect(await screen.findByText('Finance')).toBeInTheDocument();
  });

  it('offers manage buttons only on departments the person may manage', async () => {
    server([engineering, readOnly]);
    renderAt('/departments');
    const quality = (await screen.findByText('Quality')).closest('li')!;
    expect(within(quality).queryByRole('button', { name: 'Edit' })).toBeNull();
    const eng = screen.getByText('Engineering').closest('li')!;
    expect(within(eng).getByRole('button', { name: 'Make inactive' })).toBeInTheDocument();
  });

  it('creates a shared department from New department', async () => {
    server([], (u, m) => (m === 'POST' && u.endsWith('/departments') ? json({ data: { id: 'd9', name: 'Design', active: true, companyId: null } }, 201) : null));
    renderAt('/departments');
    await userEvent.click(await screen.findByRole('button', { name: /New department/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Name/), 'Design');
    await userEvent.type(within(dialog).getByLabelText('Code'), 'DES');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create department' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'Design', code: 'DES', description: null, companyId: null }));
    expect(await screen.findByText('Design saved.')).toBeInTheDocument();
  });

  it('a department in use is not deleted: the reasons are named', async () => {
    server([engineering], (u, m) =>
      m === 'DELETE' ? json({ error: { code: 'DEPARTMENT_IN_USE', message: 'In use', details: { usage: { people: 3, projects: 2, trainingAssignments: 0, trainingRules: 0 } } } }, 409) : null,
    );
    renderAt('/departments');
    const eng = (await screen.findByText('Engineering')).closest('li')!;
    await userEvent.click(within(eng).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(await within(confirm).findByText(/It is still used by 3 people, 2 projects/)).toBeInTheDocument();
  });
});

describe('DepartmentPage', () => {
  const detail = {
    ...engineering,
    people: [{ id: 'u1', name: 'Ada Lovelace', jobTitle: 'Engineer', avatarUrl: null, active: true, fits: true }],
    projects: [{ id: 'p1', code: 'ACME', name: 'Acme tower', status: 'ACTIVE', archived: false, fits: true }],
    figures: { people: 1, projects: 1, liveProjects: 1, open: 4, overdue: 1 },
  };

  it('shows the heads, people, projects and figures', async () => {
    server([], (u) => (u.endsWith('/departments/d1') ? json({ data: detail }) : null));
    renderAt('/departments/d1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Engineering' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Acme tower/ })).toHaveAttribute('href', '/projects/p1');
    expect(screen.getByText('Engineer')).toBeInTheDocument();
    expect(screen.getByText('Open tasks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change heads' })).toBeInTheDocument();
  });

  it('a person opens their read-only card (name, job title, department)', async () => {
    server([], (u) =>
      u.endsWith('/departments/d1')
        ? json({ data: detail })
        : u.endsWith('/people/u1/card')
          ? json({ data: { id: 'u1', name: 'Ada Lovelace', jobTitle: 'Engineer', avatarUrl: null, department: { id: 'd1', name: 'Engineering', active: true }, extra: {} } })
          : null,
    );
    renderAt('/departments/d1');
    await userEvent.click(await screen.findByRole('button', { name: /Ada Lovelace/ }));
    const card = await screen.findByRole('region', { name: 'About Ada Lovelace' });
    expect(within(card).getByRole('link', { name: 'Engineering' })).toHaveAttribute('href', '/departments/d1');
  });

  it('says plainly when the department is not there', async () => {
    server([], (u) => (u.endsWith('/departments/zz') ? json({ error: { code: 'NOT_FOUND', message: 'Department not found' } }, 404) : null));
    renderAt('/departments/zz');
    expect(await screen.findByText('This department isn’t here.')).toBeInTheDocument();
  });
});
