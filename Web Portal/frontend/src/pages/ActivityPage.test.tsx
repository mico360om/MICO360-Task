import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ActivityPage } from './ActivityPage';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

const activity = [
  {
    id: 'a1',
    taskId: 't1',
    projectId: 'p1',
    userId: 'u1',
    action: 'MOVED',
    createdAt: new Date().toISOString(),
    meta: { from: 'To Do', to: 'In Progress' },
    actor: { id: 'u1', name: 'Omar Ahmed' },
    task: { id: 't1', key: 'MICO-7', title: 'Ship the release' },
    project: { id: 'p1', name: 'Mobile App' },
  },
  {
    id: 'a2',
    taskId: 't2',
    projectId: 'p1',
    userId: 'u2',
    action: 'ASSIGNED',
    createdAt: new Date().toISOString(),
    meta: { assignee: 'Nadia Ahmed' },
    actor: { id: 'u2', name: 'Ada Lovelace' },
    task: { id: 't2', key: 'MICO-8', title: 'Write docs' },
    project: { id: 'p1', name: 'Mobile App' },
  },
];

/** The server's answers for these lines: the list (with its kind filter), and nothing for what the list doesn't need. */
const answer = (lines: ({ action: string } & Record<string, unknown>)[]) =>
  vi.fn(async (url: string) => {
    const u = new URL(String(url), 'http://test.local');
    if (!u.pathname.endsWith('/activity/feed')) return json({ data: [], ...(u.pathname.endsWith('/activity/people') ? { data: [{ id: 'u1', name: 'Someone' }] } : {}) });
    const kind = u.searchParams.get('kind');
    return json({ data: lines.filter((l) => !kind || l.action === kind), next: null });
  });
const pickKind = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: /^Filter by kind of change/ }));
  await userEvent.click(await screen.findByRole('option', { name }));
};

beforeEach(() => {
  vi.stubGlobal('fetch', answer(activity));
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ActivityPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ActivityPage', () => {
  it('renders a rich feed: who did what, to which task, with the change', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Omar Ahmed')).toBeInTheDocument());
    expect(screen.getByText('moved')).toBeInTheDocument();
    expect(screen.getByText('MICO-7')).toBeInTheDocument();
    expect(screen.getByText(/To Do → In Progress/)).toBeInTheDocument();
    // second entry: an assignment shows the assignee
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText(/→ Nadia Ahmed/)).toBeInTheDocument();
  });

  it('a task’s key opens it, and is 44px tall on a touch screen (the ! form beats the base 32px button rule)', async () => {
    renderPage();
    const key = await screen.findByRole('button', { name: 'MICO-7' });
    expect(key.querySelector('[data-task-key="MICO-7"]')).not.toBeNull(); // 1.22.3: the chip, inside the link
    expect(key.className).toMatch(/touch-wide:!min-h-11/);
  });

  it('heads an older day with its weekday, day and month, day before month', async () => {
    const older = { ...activity[0]!, id: 'old', createdAt: '2026-10-16T09:00:00.000Z' };
    vi.stubGlobal('fetch', answer([...activity, older]));
    renderPage();
    expect(await screen.findByText('Friday 16 October 2026')).toBeInTheDocument();
  });

  it('filters the feed by action type', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('MICO-7')).toBeInTheDocument());
    await pickKind('Assigned');
    await waitFor(() => expect(screen.queryByText('MICO-7')).not.toBeInTheDocument()); // the MOVED entry is filtered out
    expect(screen.getByText('MICO-8')).toBeInTheDocument();
  });

  it('a filter with no matches says so, and offers the full list — it does not claim there is no activity', async () => {
    renderPage();
    await screen.findAllByText(/ago|just now/);
    await pickKind('Created'); // not in the fixture
    expect(await screen.findByText('No created activity')).toBeInTheDocument();
    expect(screen.queryByText('No activity yet')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /show all activity/i }));
    expect(await screen.findByText('MICO-7')).toBeInTheDocument();
    expect(screen.queryByText(/no .* activity/i)).not.toBeInTheDocument();
  });
  it('a project’s companies changed: who changed which project’s companies, and how (not “… a task”)', async () => {
    vi.stubGlobal('fetch', answer([{
      id: 'a9', taskId: null, projectId: 'p1', userId: 'u1', action: 'PROJECT_COMPANIES_CHANGED', createdAt: new Date().toISOString(),
      meta: { added: ['Alpha Co'], removed: ['Prolens Projects LLC'], main: 'Alpha Co' },
      actor: { id: 'u1', name: 'Aisha Khan' }, task: null, project: { id: 'p1', name: 'Rig Inspection' },
    }]));
    renderPage();
    const verb = await screen.findByText('changed the companies of');
    expect(verb.closest('p')).toHaveTextContent('Aisha Khan changed the companies of Rig Inspection');
    expect(screen.queryByText('a task')).toBeNull();
    expect(screen.getByText(/added Alpha Co; removed Prolens Projects LLC; main company now Alpha Co/)).toBeInTheDocument();
  });

  it('the old project shows where its task went, by the key it had there (it may not be able to open it now)', async () => {
    vi.stubGlobal('fetch', answer([{
      id: 'a8', taskId: null, projectId: 'p1', userId: 'u1', action: 'PROJECT_MOVED_OUT', createdAt: new Date().toISOString(),
      meta: { key: 'RIG-4', title: 'Inspect the rig', fromProject: 'Rig Inspection', toProject: 'Operations', toKey: 'OPS-17' },
      actor: { id: 'u1', name: 'Aisha Khan' }, task: null, project: { id: 'p1', name: 'Rig Inspection' },
    }]));
    renderPage();
    expect(await screen.findByText('moved')).toBeInTheDocument();
    expect(screen.getByText('a task')).toBeInTheDocument();
    const second = screen.getByText(/RIG-4 to Operations \(OPS-17\)/);
    expect(second.closest('p')).toHaveTextContent('Inspect the rig · RIG-4 to Operations (OPS-17) · Rig Inspection');
  });

  it('a task moved to another project: from where (and its old key) to where', async () => {
    vi.stubGlobal('fetch', answer([{
      id: 'a9', taskId: 't4', projectId: 'p2', userId: 'u1', action: 'PROJECT_CHANGED', createdAt: new Date().toISOString(),
      meta: { fromProject: 'Rig Inspection', fromKey: 'RIG-4', toProject: 'Operations', toKey: 'OPS-17' },
      actor: { id: 'u1', name: 'Aisha Khan' }, task: { id: 't4', key: 'OPS-17', title: 'Inspect the rig' }, project: { id: 'p2', name: 'Operations' },
    }]));
    renderPage();
    expect(await screen.findByText('moved')).toBeInTheDocument();
    expect(screen.getByText('OPS-17')).toBeInTheDocument();
    expect(screen.getByText(/from Rig Inspection \(RIG-4\) to Operations/)).toBeInTheDocument();
  });

  it('a change made through MICO AI says so', async () => {
    vi.stubGlobal('fetch', answer([
      { ...activity[0]!, id: 'a10', meta: { from: 'To Do', to: 'Done', via: 'mico-ai' } },
      { ...activity[1]!, id: 'a11' },
    ]));
    renderPage();
    const via = await screen.findAllByText('via MICO AI');
    expect(via).toHaveLength(1);
    expect(via[0]!.closest('li')).toHaveTextContent('Omar Ahmed');
  });

  it('keeps an Arabic task title in its own direction without flipping the whole line to the other side', async () => {
    vi.stubGlobal('fetch', answer([{ ...activity[0]!, task: { id: 't9', key: 'MICO-9', title: 'فحص الرافعة الأسبوعي' } }]));
    renderPage();
    const title = await screen.findByText('فحص الرافعة الأسبوعي');
    expect(title.tagName).toBe('BDI');
    expect(title.closest('[dir="auto"]')).toBeNull();
  });

  it('says which filter is on, not by colour alone', async () => {
    renderPage();
    await screen.findByText('Omar Ahmed');
    expect(screen.queryByRole('list', { name: 'Filters in use' })).toBeNull();
    await pickKind('Moved');
    expect(screen.getByRole('list', { name: 'Filters in use' })).toHaveTextContent('Moved');
    expect(screen.getByRole('button', { name: 'Remove Moved' })).toBeInTheDocument();
  });

  it('with no activity at all, shows no filters over the empty page', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json({ data: String(url).endsWith('/projects') ? [{ id: 'p1' }] : [] })));
    renderPage();
    expect(await screen.findByText('No activity yet')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Filters' })).not.toBeInTheDocument();
  });

  it('on a company’s first day (no projects), points to the first step', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [] })));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter><ActivityPage /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('link', { name: 'Create a project' })).toHaveAttribute('href', '/projects?new=1');
  });

  it('uses the full content width like the other list pages (owner, 19 Nov: "increase width")', async () => {
    const { container } = renderPage();
    await screen.findByText('Omar Ahmed');
    expect(container.innerHTML).not.toMatch(/max-w-4xl/);
  });
});
