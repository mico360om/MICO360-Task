import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MonthlyReportsPage } from './MonthlyReportsPage';
import { useAuthStore } from '../stores/auth-store';
import type { MonthlyAccess, MonthlyReportListItem } from '../api/monthly-reports';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const row = (over: Partial<MonthlyReportListItem>): MonthlyReportListItem => ({
  id: 'r1', targetKey: 'project:p1', kind: 'PROJECT', name: 'Contoso Tower', month: '2027-03', status: 'DRAFT', openedOn: '2027-03-20', dueOn: '2027-04-05', openedLate: false, overdue: false, submittedAt: null, approvedAt: null, role: { submitter: true, reviewer: false }, ...over,
});

let calls: string[];
function server(access: MonthlyAccess, rows: Record<string, MonthlyReportListItem[]>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith('/monthly-reports/access')) return json({ data: access });
      const scope = /scope=(\w+)/.exec(u)?.[1] ?? '';
      if (u.includes('/monthly-reports?')) return json({ data: u.includes('status=') ? [] : (rows[scope] ?? []) });
      return json({ data: [] });
    }),
  );
}

function renderAt(path = '/monthly-reports') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/monthly-reports" element={<MonthlyReportsPage />} />
          <Route path="/monthly-reports/:id" element={<p>Report page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'writer@acme.test', username: 'writer', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('MonthlyReportsPage', () => {
  it('a writer: To fill in only, with the Overdue mark; a report opens its page', async () => {
    server({ submitter: true, reviewer: false, distribution: false, admin: false }, { mine: [row({ overdue: true }), row({ id: 'r2', name: 'Fabrikam Depot', status: 'SUBMITTED' })] });
    renderAt();
    const first = (await screen.findByText('Contoso Tower')).closest('li')!;
    expect(within(first).getByText('Overdue')).toBeInTheDocument();
    expect(within(first).getByText('Draft')).toBeInTheDocument();
    expect(within(screen.getByText('Fabrikam Depot').closest('li')!).queryByText('Overdue')).toBeNull();
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['To fill in']);
    await userEvent.click(screen.getByText('Contoso Tower'));
    expect(await screen.findByText('Report page')).toBeInTheDocument();
  });

  it('an administrator: To review and All; the filters go to the server', async () => {
    server({ submitter: false, reviewer: false, distribution: false, admin: true }, { review: [row({ status: 'SUBMITTED' })], all: [row({ id: 'r3', name: 'Northwind Finance' })] });
    renderAt();
    expect(screen.queryByRole('tab', { name: 'To fill in' })).toBeNull();
    expect(await screen.findByRole('tab', { name: 'To review' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(await screen.findByText('Northwind Finance')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'APPROVED');
    await waitFor(() => expect(calls.some((u) => u.includes('scope=all') && u.includes('status=APPROVED'))).toBe(true));
    expect(await screen.findByText('No reports match these filters.')).toBeInTheDocument();
  });

  it('someone with no reports is told so', async () => {
    server({ submitter: false, reviewer: false, distribution: true, admin: false }, {});
    renderAt();
    expect(await screen.findByText('You have no monthly reports.')).toBeInTheDocument();
    expect(calls.some((u) => u.includes('/monthly-reports?'))).toBe(false);
  });
});
