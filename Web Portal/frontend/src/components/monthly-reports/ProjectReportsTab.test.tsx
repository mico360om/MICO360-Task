import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProjectReportsTab } from './ProjectReportsTab';
import { useAuthStore } from '../../stores/auth-store';

const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const report = (over: object) => ({ id: 'r1', targetKey: 'project:p1', kind: 'PROJECT', name: 'Northwind Fit-out', month: '2026-12', status: 'PENDING', openedOn: '2026-12-20', dueOn: '2027-01-05', openedLate: false, overdue: false, submittedAt: null, approvedAt: null, role: { submitter: true, reviewer: false }, ...over });
let calls: string[] = [];

function show(reports: unknown[], opts: { roles?: string[]; assignments?: unknown[] } = {}) {
  calls = [];
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@acme.test', username: 'me', roles: opts.roles ?? ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (calls.push(String(url)), String(url).endsWith('/assignments') ? json(opts.assignments ?? []) : json(reports))));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><ProjectReportsTab projectId="p1" /></MemoryRouter>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('A project’s Reports tab', () => {
  it('asks for this project only; the reports waiting for you first, each with what you do with it', async () => {
    show([report({}), report({ id: 'r2', month: '2026-11', status: 'SUBMITTED', role: { submitter: false, reviewer: true } }), report({ id: 'r3', month: '2026-10', status: 'APPROVED' })]);
    const mine = within(await screen.findByRole('region', { name: 'Waiting for you' })).getAllByRole('link');
    expect(mine.map((x) => x.getAttribute('href'))).toEqual(['/monthly-reports/r1', '/monthly-reports/r2']);
    expect(mine[0]).toHaveTextContent(/December 2026.*Fill in/);
    expect(mine[1]).toHaveTextContent(/November 2026.*Review report/);
    expect(within(screen.getByRole('region', { name: 'Other months' })).getByRole('link')).toHaveTextContent(/October 2026.*Open/);
    expect(calls.some((u) => /[?&]projectId=p1/.test(u))).toBe(true);
    // The setup is an administrator's: not asked for, no link.
    expect(calls.some((u) => u.endsWith('/assignments'))).toBe(false);
    expect(screen.queryByRole('link', { name: /setup|Set up/ })).toBeNull();
  });

  it('an administrator with none set up gets the way to set one up; with one, the day it opens', async () => {
    show([], { roles: ['ADMIN'] });
    expect(await screen.findByRole('link', { name: 'Set up a monthly report' })).toHaveAttribute('href', '/admin/monthly-reports?tab=assignments');
    document.body.innerHTML = '';
    show([], { roles: ['ADMIN'], assignments: [{ id: 'a1', active: true, opensOn: '2027-01-20', targets: [{ kind: 'PROJECT', id: 'p1' }] }] });
    expect(await screen.findByText(/The next report opens on/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Report setup' })).toBeInTheDocument();
  });
});
