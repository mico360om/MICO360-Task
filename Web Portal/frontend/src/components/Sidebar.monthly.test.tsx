import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SidebarBody } from './Sidebar';
import { useMonthlyMenu } from '../lib/monthly-reports-access';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function serve(access: Record<string, boolean> | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/monthly-reports/access')) return access ? json({ data: access }) : json({ error: { code: 'X', message: 'down' } }, 500);
      return json({ data: [] });
    }),
  );
}

/** The menu as AppShell draws it: the server's answer read by useMonthlyMenu. */
function Menu({ isAdmin = false }: { isAdmin?: boolean }) {
  const monthlyMenu = useMonthlyMenu();
  return <SidebarBody isAdmin={isAdmin} monthlyMenu={monthlyMenu} />;
}

function renderMenu(isAdmin = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <Menu isAdmin={isAdmin} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('Sidebar: Monthly reports and Management reports (from /monthly-reports/access)', () => {
  it('hides both when the server says the person takes no part', async () => {
    serve({ submitter: false, reviewer: false, distribution: false, admin: false });
    const { qc } = renderMenu();
    await waitFor(() => expect(qc.getQueryData(['monthly-reports', 'access'])).toBeTruthy());
    expect(screen.queryByRole('link', { name: 'Monthly reports' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Management reports' })).toBeNull();
  });

  it('hides both while the answer is missing (an error)', async () => {
    serve(null);
    renderMenu();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('link', { name: 'Monthly reports' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Management reports' })).toBeNull();
  });

  it('a writer or reviewer sees Monthly reports; someone on a distribution list sees Management reports', async () => {
    serve({ submitter: false, reviewer: true, distribution: false, admin: false });
    renderMenu();
    expect(await screen.findByRole('link', { name: 'Monthly reports' })).toHaveAttribute('href', '/monthly-reports');
    expect(screen.queryByRole('link', { name: 'Management reports' })).toBeNull();
    vi.unstubAllGlobals();
  });

  it('someone only on a distribution list sees Management reports, not Monthly reports', async () => {
    serve({ submitter: false, reviewer: false, distribution: true, admin: false });
    renderMenu();
    expect(await screen.findByRole('link', { name: 'Management reports' })).toHaveAttribute('href', '/management-reports');
    expect(screen.queryByRole('link', { name: 'Monthly reports' })).toBeNull();
  });

  it('an administrator sees both, and the setup in the Admin group', async () => {
    serve({ submitter: false, reviewer: false, distribution: false, admin: true });
    renderMenu(true);
    // Owner, 21 Dec 2026: inside Admin → Reporting.
    fireEvent.click(screen.getByRole('button', { name: 'Reporting' }));
    expect(await screen.findByRole('link', { name: 'Management reports' })).toHaveAttribute('href', '/management-reports');
    // Two different names (design pass): the writer's list and the administrators' setup.
    expect(screen.getByRole('link', { name: 'Monthly reports' })).toHaveAttribute('href', '/monthly-reports');
    expect(screen.getByRole('link', { name: 'Monthly reports setup' })).toHaveAttribute('href', '/admin/monthly-reports');
  });
});
