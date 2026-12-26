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
  id: 'm1', scopeKey: 'company:co-c', scopeName: 'Contoso', companyId: 'co-c', month: '2027-03', version: 2, builtAt: '2027-04-03T05:00:00.000Z', builtAuto: true, builtById: null, builtBy: null, state: 'DRAFT', approvedAt: null, approvedBy: null, distribution: null,
  summarySource: 'plain', summaryLang: 'en', aiMarked: false, reports: 3, approved: 2, missing: 1, versions: 2, ...over,
});

let calls: Array<{ method: string; url: string; body: unknown }>;
const overview = (over: object = {}) => ({ scopeKey: 'all', month: '2027-03', expected: 8, projects: 6, departments: 2, submitted: 5, pending: 3, overdue: 1, approved: 4, percent: 63, ...over });
function server(access: MonthlyAccess, rows: ManagementListItem[], build?: () => Response, cards = overview()) {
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
      if (u.includes('/management-reports/overview')) return json({ data: cards });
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
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['March 2027', 'February 2027']);
    const first = rows[0]!;
    expect(within(first).getByText(/2 of 3 reports approved/)).toBeInTheDocument();
    expect(within(rows[1]!).getByText(/Prepared with AI/)).toBeInTheDocument();
    expect(within(first).getByText('Draft')).toBeInTheDocument();
    expect(within(first).getByText('Not sent')).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/monthly-reports/access'))).toBe(true));
    expect(screen.queryByRole('button', { name: 'Build report' })).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/monthly-reports/options') || c.url.includes('/overview'))).toBe(false);
    await userEvent.click(first.querySelector('a')!);
    expect(await screen.findByText('Management report page')).toBeInTheDocument();
  });

  it('"All companies" is worded in the language in force (stored in English by key)', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, [item({ id: 'ma', scopeKey: 'all', scopeName: 'All companies', companyId: null })]);
    renderAt();
    expect((await screen.findAllByText('All companies', { selector: 'bdi' })).length).toBeGreaterThan(0);
  });

  it('an administrator builds a month: the scope and month go to the server; a 409 shows its words', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, [], () => json({ error: { code: 'NOTHING_TO_CONSOLIDATE', message: 'There are no monthly reports for this month to put together.' } }, 409));
    renderAt();
    const build = await screen.findByRole('button', { name: 'Build report' });
    await screen.findByRole('option', { name: 'Fabrikam' });
    await userEvent.selectOptions(screen.getByLabelText('Company'), 'company:co-f');
    const month = screen.getByLabelText('Month');
    await userEvent.clear(month);
    await userEvent.type(month, '2027-03');
    await userEvent.click(build);
    expect(await screen.findByText('There are no monthly reports for this month to put together.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/management-reports/build'))!.body).toEqual({ scopeKey: 'company:co-f', month: '2027-03' });
  });

  it('a company Manager: only their own companies, never All companies; the first one is chosen', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: false, manages: [{ id: 'co-f', name: 'Fabrikam' }, { id: 'co-n', name: 'Northwind' }] }, []);
    renderAt();
    const company = await screen.findByLabelText('Company');
    expect([...company.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Fabrikam', 'Northwind']);
    expect(company).toHaveValue('company:co-f');
    await waitFor(() => expect(calls.some((c) => /overview/.test(c.url) && /co-f/.test(decodeURIComponent(c.url)))).toBe(true));
    expect(calls.some((c) => c.url.endsWith('/monthly-reports/options'))).toBe(false);
    expect(screen.getByText(/An administrator approves it, and then you can send it/)).toBeInTheDocument();
  });

  it('administrators: the month’s cards, asked for the chosen company and month; with nothing expected there is nothing to build', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, []);
    const view = renderAt();
    await screen.findByText('Projects reporting');
    const card = (k: string) => view.container.querySelector(`[data-card="${k}"] dd`)!.textContent;
    expect(['projects', 'departments', 'submitted', 'pending', 'overdue', 'approved', 'percent'].map(card)).toEqual(['6', '2', '5', '3', '1', '4', '63%']);
    expect(screen.getByText('5 of 8 expected reports')).toBeInTheDocument();
    expect(calls.some((c) => /overview\?scopeKey=all&month=\d{4}-\d\d$/.test(c.url))).toBe(true);
    await screen.findByRole('option', { name: 'Contoso' });
    await userEvent.selectOptions(screen.getByLabelText('Company'), 'company:co-c');
    await waitFor(() => expect(calls.some((c) => c.url.includes('overview?scopeKey=company%3Aco-c'))).toBe(true));
    view.unmount();
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, [], undefined, overview({ expected: 0, projects: 0, departments: 0, submitted: 0, pending: 0, overdue: 0, approved: 0, percent: null }));
    renderAt();
    expect(await screen.findByText(/No monthly reports are expected for this month/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Build report' })).toBeDisabled();
  });

  it('the records: who prepared and approved each, where it went; filters by report, month and status; Show more', async () => {
    const many = Array.from({ length: 22 }, (_, i) => item({ id: `o${i}`, scopeKey: 'company:co-f', scopeName: 'Fabrikam', companyId: 'co-f', month: `19${70 + i}-01` }));
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, [
      item({ id: 'm1', state: 'SENT', builtAuto: false, builtBy: 'Acme Admin', approvedAt: '2027-04-04T05:00:00.000Z', approvedBy: 'Northwind Admin', distribution: { times: 1, at: '2027-04-04T06:00:00.000Z', recipients: 5, failed: 2 } }),
      ...many,
    ]);
    renderAt();
    const table = await screen.findByRole('table');
    const sent = within(table).getAllByRole('row')[1]!;
    for (const text of ['Acme Admin', 'Northwind Admin', 'Sent to 5 people', '2 failed']) expect(within(sent).getByText(text)).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(21);
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(within(table).getAllByRole('row')).toHaveLength(24);
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'SENT');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
    await userEvent.selectOptions(screen.getByLabelText('Report of'), 'company:co-f');
    expect(await screen.findByText('No management report matches these filters.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(21);
  });
});
