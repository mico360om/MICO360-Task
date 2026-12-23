import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SystemUsagePage } from './SystemUsagePage';
import { useAuthStore } from '../stores/auth-store';
import type { UsageOverview } from '../api/system-usage';

const GB = 1024 ** 3;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const overview = (over: Partial<UsageOverview> = {}): UsageOverview => ({
  countedAt: '2026-12-23T06:00:00.000Z',
  totals: { filesBytes: 4 * GB, databaseBytes: GB, backupsBytes: 2 * GB, applicationBytes: GB, totalBytes: 8 * GB, freeBytes: 50 * GB },
  plan: { planGb: 10, planBytes: 10 * GB, percent: 80, level: 'warn', leftBytes: 2 * GB },
  history: [
    { day: '2026-12-16', filesBytes: 3 * GB, databaseBytes: GB, backupsBytes: 2 * GB, applicationBytes: GB, totalBytes: 7 * GB },
    { day: '2026-12-23', filesBytes: 4 * GB, databaseBytes: GB, backupsBytes: 2 * GB, applicationBytes: GB, totalBytes: 8 * GB },
  ],
  growthPerWeek: GB,
  filtered: false,
  shown: { bytes: 3.5 * GB, files: 35 },
  modules: [
    { module: 'tasks', bytes: 3 * GB, files: 30 },
    { module: 'backups', bytes: 2 * GB, files: 0 },
    { module: 'database', bytes: GB, files: 0 },
    { module: 'application', bytes: GB, files: 0 },
    { module: 'chat', bytes: 0.5 * GB, files: 5 },
    { module: 'other', bytes: 0.5 * GB, files: 0 },
  ],
  companies: [
    { id: 'c1', name: 'Contoso', bytes: 3 * GB, files: 30 },
    { id: null, name: null, bytes: 0.5 * GB, files: 5 },
  ],
  users: [
    { id: 'u1', name: 'Hana Test', companyName: 'Contoso', bytes: 3 * GB, files: 30 },
    { id: null, name: null, companyName: null, bytes: 0.5 * GB, files: 5 },
  ],
  pick: { companies: [{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }], people: [{ id: 'u1', name: 'Hana Test' }] },
  ...over,
});

let calls: { url: string; method: string; body?: unknown }[];
let reply: (url: string) => UsageOverview;
let planReply: () => Response;
let savedPlan = 10;

beforeEach(() => {
  calls = [];
  savedPlan = 10;
  reply = () => overview({ plan: { ...overview().plan, planGb: savedPlan } });
  planReply = () => {
    savedPlan = 20;
    return json({ data: { planGb: 20 } });
  };
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes('/system-usage/plan')) return planReply();
      if (url.includes('/system-usage')) return json({ data: reply(url) });
      return json({ data: {} });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SystemUsagePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('System Usage page', () => {
  it('shows the hosting space first: used of the plan, the bar, what is left and the four parts', async () => {
    renderPage();
    const space = await screen.findByRole('region', { name: 'Hosting space' });
    expect(within(space).getByText('8 GB')).toBeInTheDocument();
    expect(within(space).getByText(/of 10 GB/)).toBeInTheDocument();
    const bar = within(space).getByRole('progressbar', { name: 'Hosting space used' });
    expect(bar).toHaveAttribute('aria-valuenow', '80');
    expect(bar).toHaveAttribute('aria-valuetext', '80% used');
    expect(within(space).getByText(/2 GB left/)).toBeInTheDocument();
    expect(within(space).getByText(/80% of the plan is used/)).toBeInTheDocument();
    const parts = within(space).getByRole('list', { name: 'What the space is used by' });
    expect(within(parts).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Files4 GB', 'Database1 GB', 'Backups2 GB', 'Application1 GB']);
  });

  it('without a plan size it asks for one, with no percentage', async () => {
    reply = () => overview({ plan: { planGb: null, planBytes: null, percent: null, level: 'none', leftBytes: null } });
    renderPage();
    const space = await screen.findByRole('region', { name: 'Hosting space' });
    expect(within(space).queryByRole('progressbar')).toBeNull();
    expect(within(space).getByText(/Type your hosting plan’s storage/)).toBeInTheDocument();
  });

  it('over 100% the bar stays full and says how much is over', async () => {
    reply = () => overview({ plan: { planGb: 5, planBytes: 5 * GB, percent: 160, level: 'full', leftBytes: -3 * GB } });
    renderPage();
    const space = await screen.findByRole('region', { name: 'Hosting space' });
    expect(within(space).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    expect(within(space).getByText(/3 GB over the plan/)).toBeInTheDocument();
  });

  it('saves the plan size and reads the page again; a refused size is said', async () => {
    const user = userEvent.setup();
    renderPage();
    const box = await screen.findByLabelText('Hosting plan storage (GB)');
    expect(box).toHaveValue(10);
    await user.clear(box);
    await user.type(box, '20');
    await user.click(screen.getByRole('button', { name: 'Save plan size' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ planGb: 20 });
    expect(await screen.findByText('Plan size saved.')).toBeInTheDocument();
    // The page reads again and shows the new size; the message stays.
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.url.includes('/system-usage')).length).toBeGreaterThan(1));
    await waitFor(() => expect(box).toHaveValue(20));
    expect(screen.getByText('Plan size saved.')).toBeInTheDocument();
    planReply = () => json({ error: { code: 'VALIDATION', message: 'The plan size must be between 0 and 100000 GB.' } }, 400);
    await user.clear(box);
    await user.type(box, '5');
    await user.click(screen.getByRole('button', { name: 'Save plan size' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/plan size/i);
  });

  it('an empty or zero plan size is not sent', async () => {
    const user = userEvent.setup();
    renderPage();
    const box = await screen.findByLabelText('Hosting plan storage (GB)');
    await user.clear(box);
    await user.type(box, '0');
    await user.click(screen.getByRole('button', { name: 'Save plan size' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Type the size in GB, more than 0.');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('shows the growth per week and the chart', async () => {
    renderPage();
    const growth = await screen.findByRole('region', { name: 'Growth' });
    expect(within(growth).getByText(/\+1 GB a week/)).toBeInTheDocument();
    expect(within(growth).getByRole('img', { name: /Space used each day/ })).toBeInTheDocument();
  });

  it('with one day of records it says the chart starts tomorrow', async () => {
    reply = () => overview({ history: [overview().history[1]!], growthPerWeek: null });
    renderPage();
    const growth = await screen.findByRole('region', { name: 'Growth' });
    expect(within(growth).getByText(/The chart starts when there are two days/)).toBeInTheDocument();
  });

  it('lists where the space goes by module, company and person, with names for the unknown', async () => {
    renderPage();
    const where = await screen.findByRole('region', { name: 'Where the space goes' });
    const modules = within(where).getByRole('list', { name: 'Space by module' });
    expect(within(modules).getAllByRole('listitem').map((li) => li.getAttribute('data-module'))).toEqual(['tasks', 'backups', 'database', 'application', 'chat', 'other']);
    expect(within(modules).getByText('Pictures and other files')).toBeInTheDocument();
    const companies = within(where).getByRole('table', { name: 'Space by company' });
    expect(within(companies).getByText('Contoso')).toBeInTheDocument();
    expect(within(companies).getByText('No company')).toBeInTheDocument();
    const people = within(where).getByRole('table', { name: 'Space by person' });
    expect(within(people).getByText('Hana Test')).toBeInTheDocument();
    expect(within(people).getByText('System files (no uploader)')).toBeInTheDocument();
  });

  it('a filter asks the server again and says what is shown; Clear filters removes it', async () => {
    const user = userEvent.setup();
    reply = (url) => (url.includes('companyId=c1') ? overview({ filtered: true, shown: { bytes: 3 * GB, files: 30 }, modules: [{ module: 'tasks', bytes: 3 * GB, files: 30 }] }) : overview());
    renderPage();
    await user.selectOptions(await screen.findByLabelText('Company'), 'c1');
    await waitFor(() => expect(calls.some((c) => c.url.includes('companyId=c1'))).toBe(true));
    expect(await screen.findByText(/Files that match: 3 GB in 30 files/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.queryByText(/Files that match/)).toBeNull());
    expect(screen.getByLabelText('Company')).toHaveValue('');
  });

  it('a last day before the first day is not sent', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText('From'), '2026-12-10');
    await user.type(screen.getByLabelText('To'), '2026-12-01');
    expect(await screen.findByText('The last day is before the first day.')).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('to=2026-12-01'))).toBe(false);
  });

  it('says when the server can’t be read, with Retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'X', message: 'down' } }, 500)));
    renderPage();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
