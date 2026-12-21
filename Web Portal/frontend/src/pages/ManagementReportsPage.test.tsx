import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ManagementReportsPage } from './ManagementReportsPage';
import { useAuthStore } from '../stores/auth-store';
import type { ManagementListItem, MonthlyAccess } from '../api/monthly-reports';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const item = (over: Partial<ManagementListItem>): ManagementListItem => ({
  id: 'm1', scopeKey: 'company:co-c', scopeName: 'Contoso', companyId: 'co-c', month: '2027-03', version: 2, builtAt: '2027-04-03T05:00:00.000Z', builtAuto: true, builtById: null,
  summarySource: 'plain', summaryLang: 'en', aiMarked: false, reports: 3, approved: 2, missing: 1, versions: 2, ...over,
});

let calls: Array<{ method: string; url: string; body: unknown }>;
function server(access: MonthlyAccess, rows: ManagementListItem[], build?: () => Response) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url: u, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      if (u.endsWith('/monthly-reports/access')) return json({ data: access });
      if (u.endsWith('/monthly-reports/options')) return json({ data: { projects: [], departments: [], people: [], templates: [], companies: [{ id: 'co-c', name: 'Contoso' }, { id: 'co-f', name: 'Fabrikam' }] } });
      if (u.endsWith('/management-reports/build')) return build ? build() : json({ data: { ...item({ id: 'm9' }) } }, 201);
      if (u.includes('/management-reports')) return json({ data: rows });
      return json({ data: [] });
    }),
  );
}

function renderAt(path = '/management-reports') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/management-reports" element={<ManagementReportsPage />} />
          <Route path="/management-reports/:id" element={<p>Management report page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'reader@acme.test', username: 'reader', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('ManagementReportsPage', () => {
  it('someone on a distribution list: the reports by month, no Build', async () => {
    server({ submitter: false, reviewer: false, distribution: true, admin: false }, [item({}), item({ id: 'm2', month: '2027-02', version: 1, versions: 1, aiMarked: true, missing: 0, approved: 3 })]);
    renderAt();
    const first = (await screen.findAllByText('Contoso'))[0]!.closest('li')!;
    expect(within(first).getByText('2 of 3 reports approved')).toBeInTheDocument();
    expect(within(first).getByText('1 report missing')).toBeInTheDocument();
    expect(screen.getByText('Prepared with AI')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['March 2027', 'February 2027']);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/monthly-reports/access'))).toBe(true));
    expect(screen.queryByRole('button', { name: 'Build' })).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/monthly-reports/options'))).toBe(false);
    await userEvent.click(first.querySelector('a')!);
    expect(await screen.findByText('Management report page')).toBeInTheDocument();
  });

  it('"All companies" is worded in the language in force (stored in English by key)', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, [item({ id: 'ma', scopeKey: 'all', scopeName: 'All companies', companyId: null })]);
    renderAt();
    expect(await screen.findByText('All companies', { selector: 'bdi' })).toBeInTheDocument();
  });

  it('an administrator builds a month: the scope and month go to the server; a 409 shows its words', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, [], () => json({ error: { code: 'NOTHING_TO_CONSOLIDATE', message: 'There are no monthly reports for this month to put together.' } }, 409));
    renderAt();
    const build = await screen.findByRole('button', { name: 'Build' });
    expect(build).toBeDisabled();
    await screen.findByRole('option', { name: 'Fabrikam' });
    await userEvent.selectOptions(screen.getByLabelText('Company'), 'company:co-f');
    const month = screen.getAllByLabelText('Month')[0]!;
    await userEvent.clear(month);
    await userEvent.type(month, '2027-03');
    await userEvent.click(build);
    expect(await screen.findByText('There are no monthly reports for this month to put together.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/management-reports/build'))!.body).toEqual({ scopeKey: 'company:co-f', month: '2027-03' });
  });
});
