import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AssignmentDialog } from './AssignmentDialog';
import type { SetupOptions } from '../../api/monthly-reports';
import { useAuthStore } from '../../stores/auth-store';
import { todayKey } from '../../lib/due-date';
import { addMonths } from '../../lib/monthly-reports';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const options: SetupOptions = {
  projects: [{ id: 'p1', code: 'ACME', name: 'Acme tower', companyIds: ['c1'] }],
  departments: [{ id: 'd1', name: 'Northwind design', companyId: null, shared: true }],
  people: [
    { id: 'u1', name: 'Contoso Writer' },
    { id: 'u2', name: 'Fabrikam Reviewer' },
  ],
  templates: [{ id: 't1', name: 'Contoso monthly report', lang: 'en' }],
  companies: [{ id: 'c1', name: 'Contoso' }],
};

let calls: Array<{ url: string; method: string; body?: unknown }>;
function server(answer: (url: string, method: string) => Response | null = () => null) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const a = answer(u, method);
      if (a) return a;
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
      if (u.includes('/monthly-reports/assignments/defaults')) return json({ data: { submitterIds: ['u1'] } });
      return json({ data: [] });
    }),
  );
}

function renderDialog(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AssignmentDialog assignment={null} options={options} templates={[]} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'admin@acme.test', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('AssignmentDialog', () => {
  it('refuses a first month in the past (nothing is sent)', async () => {
    server();
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Acme tower/ }));
    // The project's managers come in as writers.
    expect(await within(dialog).findByRole('button', { name: 'Remove Contoso Writer' })).toBeInTheDocument();
    const lastMonth = addMonths(todayKey('Asia/Muscat').slice(0, 7), -1);
    fireEvent.change(within(dialog).getByLabelText(/First month/), { target: { value: lastMonth } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create assignment' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/The first month can’t be before/);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a shared department needs named reviewers, not the company’s Managers; the server’s refusal is shown as it is', async () => {
    server((u, m) => (m === 'POST' && u.endsWith('/monthly-reports/assignments') ? json({ error: { code: 'CONFLICT', message: '“Northwind design” already has a change waiting from March 2027. Change that assignment instead.' } }, 409) : null));
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Northwind design/ }));
    expect(within(dialog).getByRole('checkbox', { name: /Also the Managers/ })).toBeDisabled();
    await within(dialog).findByRole('button', { name: 'Remove Contoso Writer' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create assignment' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('“Northwind design” is shared by every company: choose who reviews its report.');
    const reviewers = within(dialog).getByRole('group', { name: /Who reviews it/ });
    await userEvent.click(within(reviewers).getByRole('checkbox', { name: /Fabrikam Reviewer/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create assignment' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('already has a change waiting from March 2027'));
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ templateId: 't1', targets: [{ kind: 'DEPARTMENT', id: 'd1' }], submitterIds: ['u1'], reviewerIds: ['u2'], reviewManagers: false, openDay: 20, dueDay: 5, active: true });
  });
});
