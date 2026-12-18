import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MyTasksPage } from './MyTasksPage';
import { useTaskSteps } from '../lib/task-steps';
import { useAuthStore } from '../stores/auth-store';
import { userStorageKey } from '../lib/user-storage';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}
beforeEach(() => {
  // These checks read everything: someone who chose "All" (a first visit opens on Open — MyTasksPage.speed.test).
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
  localStorage.setItem(userStorageKey('u1', 'mytasks.status'), '');
  vi.stubGlobal('fetch', vi.fn(async () => json({ data: [{ id: 't1', key: 'MICO-1', title: 'Prepare report', description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 20, completedAt: null, createdAt: '', updatedAt: '' }] })));
});
afterEach(() => vi.restoreAllMocks());

describe('MyTasksPage', () => {
  it('lists the current user’s tasks from /tasks/mine', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('Prepare report')).toBeInTheDocument());
  });

  it('has no New Task button of its own: the top bar has the one (owner, 18 Nov)', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('Prepare report')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /new task/i })).toBeNull();
  });

  it('shows each task’s project with the project’s picture', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).endsWith('/projects')
      ? json({ data: [{ id: 'p1', code: 'MICO', name: 'MICO Platform', color: '#1E5A8B', icon: 'globe', status: 'ACTIVE' }] })
      : json({ data: [{ id: 't1', key: 'MICO-1', title: 'Prepare report', description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 20, completedAt: null, createdAt: '', updatedAt: '' }] })));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const label = (await screen.findAllByText('MICO Platform', { selector: '[title="MICO Platform"]' }))[0]!;
    expect(label.parentElement!.querySelector('[data-project-avatar="icon"]')).not.toBeNull();
  });

  it('names an administrator’s own task from a project off their "my projects" list (1.22 review)', async () => {
    useAuthStore.getState().setSession({ user: { id: 'admin1', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    try {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const u = String(url);
        if (u.endsWith('/projects')) return json({ data: [{ id: 'p1', code: 'MICO', name: 'MICO Platform', color: '#1E5A8B', icon: 'globe', status: 'ACTIVE' }] });
        if (u.endsWith('/projects/p2')) return json({ data: { id: 'p2', code: 'HRB', name: 'Harbour Road', color: '#8B1E1E', icon: null, status: 'ACTIVE' } });
        if (u.includes('/tasks/mine')) return json({ data: [{ id: 't2', key: 'HRB-4', title: 'Check the drawings', description: null, projectId: 'p2', columnId: 'c9', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' }] });
        return json({ data: [] });
      }));
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter>
            <MyTasksPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect((await screen.findAllByText('Harbour Road', { selector: '[title="Harbour Road"]' })).length).toBeGreaterThan(0);
    } finally {
      useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
    }
  });

  it('opens a task in the app’s task panel through the address (?task=), with My Tasks as shown as its list', async () => {
    const t = (id: string, key: string, title: string, priority: string, dueDate: string | null) => ({
      id, key, title, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority,
      startDate: null, dueDate, progress: 40, completedAt: null, createdAt: '', updatedAt: '',
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/tasks/mine')) return json({ data: [t('t1', 'FIN-2', 'Later work', 'URGENT', '2026-09-20'), t('t2', 'FIN-3', 'Sooner work', 'LOW', '2026-09-06'), t('t3', 'FIN-4', 'Undated work', 'HIGH', null)] });
      return json({ data: [] });
    }));
    useTaskSteps.getState().clear();
    let search = '';
    function Address() {
      search = useLocation().search;
      return null;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/my-tasks']}>
          <MyTasksPage />
          <Address />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // The title is the control that opens the task (its hit area covers the whole card)…
    const open = await screen.findByRole('button', { name: 'Later work' });
    // …and the select checkbox is not nested inside another control, so assistive tech reaches both.
    for (const box of screen.getAllByRole('checkbox', { name: /^Select / })) {
      expect(box.closest('button, [role="button"]')).toBeNull();
    }
    fireEvent.click(open);
    await waitFor(() => expect(new URLSearchParams(search).get('task')).toBe('t1'));
    // Sorted by due date (the default): sooner first, undated last.
    expect(useTaskSteps.getState()).toMatchObject({ ids: ['t2', 't1', 't3'], path: '/my-tasks' });
    // The app shell's panel opens it; the page has none of its own.
    expect(screen.queryByRole('dialog', { name: /task/i })).not.toBeInTheDocument();
  });

  it('Space on a row checkbox selects the row instead of opening the task', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const box = await screen.findByRole('checkbox', { name: 'Select MICO-1 Prepare report' });
    box.focus();
    const { default: userEvent } = await import('@testing-library/user-event');
    await userEvent.keyboard(' ');
    expect(box).toBeChecked();
    expect(screen.getByText(/1 selected/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /task/i })).not.toBeInTheDocument();
  });

  it('says "Due today" (not overdue) for a task due today in the company time zone, and never flags done work', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-30T10:00:00Z')); // 14:00 Muscat
    try {
      const t = (id: string, extra: Record<string, unknown>) => ({ id, key: id.toUpperCase(), title: `Task ${id}`, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', ...extra });
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const u = String(url);
        if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: '' } });
        if (u.includes('/tasks/mine')) return json({ data: [
          t('a', { dueDate: '2026-09-30T00:00:00.000Z' }),
          t('b', { dueDate: '2026-09-01T00:00:00.000Z', columnCategory: 'DONE' }),
        ] });
        return json({ data: [] });
      }));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <MyTasksPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      // On the task (the "Due today" chip says it too).
      expect(within(await screen.findByRole('region', { name: 'Your tasks' })).getByText('Due today')).toBeInTheDocument();
      expect(screen.queryByText(/overdue ·/i)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a task waiting for approval past its due day shows its badge, not "Overdue", and isn’t counted or listed as overdue (owner, 30 Oct)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-30T10:00:00Z')); // 14:00 Muscat
    try {
      const t = (id: string, extra: Record<string, unknown>) => ({ id, key: id.toUpperCase(), title: `Task ${id}`, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', ...extra });
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const u = String(url);
        if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: '' } });
        if (u.includes('/tasks/mine')) return json({ data: [
          t('waiting', { dueDate: '2026-09-20T00:00:00.000Z', columnCategory: 'REVIEW', approvalRequestedAt: '2026-09-21T08:00:00.000Z' }),
          t('late', { dueDate: '2026-09-21T00:00:00.000Z', columnCategory: 'IN_PROGRESS' }),
        ] });
        return json({ data: [] });
      }));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <MyTasksPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const card = (await screen.findByText('Task waiting')).closest('[data-task-key]')!;
      expect(card).toHaveTextContent('Waiting for approval');
      expect(card).not.toHaveTextContent(/overdue/i);
      expect(card.className).not.toMatch(/border-l-danger/);
      expect(screen.getByText('Task late').closest('[data-task-key]')!).toHaveTextContent(/Overdue ·/);
      // The Overdue chip counts the late one only, and its filter keeps only that one.
      const chip = screen.getByRole('button', { name: /overdue/i, pressed: false });
      expect(chip).toHaveTextContent('1');
      fireEvent.click(chip);
      await waitFor(() => expect(screen.queryByText('Task waiting')).not.toBeInTheDocument());
      expect(screen.getByText('Task late')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('list view says each task’s status in words, not only with a coloured dot', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: 'Prepare report' });
    fireEvent.click(screen.getByRole('button', { name: /list view/i }));
    const row = (await screen.findByRole('button', { name: 'Prepare report' })).closest('[data-task-key]')!;
    // The dot is named for a screen reader; the phone line and wide screens show the word.
    expect(within(row as HTMLElement).getByRole('img', { name: 'To Do' })).toBeInTheDocument();
    expect(row.querySelector('[data-phone-meta]')).toHaveTextContent('To Do');
  });

  it('shows the number as the TaskKey chip on cards and in the list, whole on a wide screen and on a phone (1.22.3)', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const card = (await screen.findByRole('button', { name: 'Prepare report' })).closest('[data-task-key]')!;
    const cardChip = card.querySelector('span[data-task-key="MICO-1"]')!;
    expect(cardChip).toHaveClass('whitespace-nowrap', 'shrink-0');
    fireEvent.click(screen.getByRole('button', { name: /list view/i }));
    const row = (await screen.findByRole('button', { name: 'Prepare report' })).closest('[data-task-key]')!;
    const chips = [...row.querySelectorAll('span[data-task-key="MICO-1"]')];
    expect(chips).toHaveLength(2); // the column on a wide screen, the second line on a phone
    for (const chip of chips) expect(chip.className.split(' ')).not.toContain('truncate');
    expect(row.querySelector('[data-phone-meta]')!.querySelector('[data-task-key="MICO-1"]')).not.toBeNull();
  });

  it('on a phone, keeps the five filters behind one “Filters” button that counts the ones in use', async () => {
    const mm = vi.fn((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true });
    try {
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter>
            <MyTasksPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const button = await screen.findByRole('button', { name: /^filters/i });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Filter by project' })).toBeNull();
      // The grid / list switch stays on the toolbar.
      expect(screen.getByRole('button', { name: /list view/i })).toBeInTheDocument();
      await userEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      for (const name of ['Filter by project', 'Filter by status', 'Filter by priority', 'Filter by assignee', 'Filter by due date', 'Sort tasks']) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument();
      }
      // A filter in use (here from the Overdue chip) is counted on the button.
      await userEvent.click(screen.getByRole('button', { name: /overdue/i, pressed: false }));
      expect(screen.getByRole('button', { name: /^filters/i })).toHaveTextContent('Filters (1)');
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('list view keeps the priority and due date on a phone, under the title', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: 'Prepare report' });
    fireEvent.click(screen.getByRole('button', { name: /list view/i }));
    // The wide columns are hidden below sm; the same facts sit in a line of their own there.
    const title = await screen.findByRole('button', { name: 'Prepare report' });
    const phoneLine = title.parentElement!.querySelector('[data-phone-meta]');
    expect(phoneLine).not.toBeNull();
    expect(phoneLine).toHaveClass('sm:hidden');
    expect(phoneLine).toHaveTextContent(/high/i);
    expect(phoneLine).toHaveTextContent(/due/i);
  });

  describe('open and completed work', () => {
    const base = { description: null, projectId: 'p1', columnId: 'c1', position: 0, startDate: null, dueDate: null, progress: 0, createdAt: '', updatedAt: '' };
    const tasks = [
      { ...base, id: 't1', key: 'MICO-1', title: 'Open urgent job', priority: 'URGENT', columnCategory: 'IN_PROGRESS', completedAt: null },
      { ...base, id: 't2', key: 'MICO-2', title: 'Finished urgent job', priority: 'URGENT', columnCategory: 'DONE', completedAt: '2026-09-30T10:00:00Z', progress: 100 },
      { ...base, id: 't3', key: 'MICO-3', title: 'Open normal job', priority: 'NORMAL', columnCategory: 'TODO', completedAt: null },
    ];
    const show = async () => {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/tasks/mine') ? json({ data: tasks }) : json({ data: [] }))));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={qc}><MemoryRouter><MyTasksPage /></MemoryRouter></QueryClientProvider>);
      await screen.findByRole('button', { name: 'Open urgent job' });
    };
    const titles = () => ['Open urgent job', 'Finished urgent job', 'Open normal job'].filter((t) => screen.queryByRole('button', { name: t }));

    it('the Open chip shows unfinished work only, and is not lit until it is chosen', async () => {
      await show();
      const open = screen.getByRole('button', { name: /^Open\s*2$/ });
      expect(open).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByRole('button', { name: /^All\s*3$/ })).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(open);
      expect(titles()).toEqual(['Open urgent job', 'Open normal job']);
      expect(open).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: /^All\s*3$/ })).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(open); // pressing it again shows everything
      expect(titles()).toHaveLength(3);
    });

    it('the "Urgent open" view includes Super Urgent work (SMS alerts, 11 Dec 2026)', async () => {
      const su = [
        { ...base, id: 't1', key: 'MICO-1', title: 'Open urgent job', priority: 'URGENT', columnCategory: 'IN_PROGRESS', completedAt: null },
        { ...base, id: 't4', key: 'MICO-4', title: 'Open super urgent job', priority: 'SUPER_URGENT', columnCategory: 'TODO', completedAt: null },
        { ...base, id: 't3', key: 'MICO-3', title: 'Open normal job', priority: 'NORMAL', columnCategory: 'TODO', completedAt: null },
      ];
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/tasks/mine') ? json({ data: su }) : json({ data: [] }))));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={qc}><MemoryRouter><MyTasksPage /></MemoryRouter></QueryClientProvider>);
      await screen.findByRole('button', { name: 'Open urgent job' });
      fireEvent.click(screen.getByRole('button', { name: /urgent open/i }));
      expect(['Open urgent job', 'Open super urgent job', 'Open normal job'].filter((t) => screen.queryByRole('button', { name: t }))).toEqual(['Open urgent job', 'Open super urgent job']);
    });

    it('the "Urgent open" view leaves out urgent work that is already finished', async () => {
      await show();
      fireEvent.click(screen.getByRole('button', { name: /urgent open/i }));
      expect(titles()).toEqual(['Open urgent job']);
    });
  });

  it('offers sorting on a phone too (it was hidden below tablet width)', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter><MyTasksPage /></MemoryRouter></QueryClientProvider>);
    const sort = await screen.findByRole('button', { name: /sort tasks/i });
    for (let el: HTMLElement | null = sort; el && el !== document.body; el = el.parentElement) expect(el).not.toHaveClass('hidden');
  });

  it('offers Retry when the tasks cannot be loaded', async () => {
    let fail = true;
    const ok = fetch;
    vi.stubGlobal('fetch', vi.fn(async (...args: Parameters<typeof fetch>) =>
      fail && String(args[0]).includes('/tasks/mine')
        ? new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'Something went wrong.' } }), { status: 500, headers: { 'content-type': 'application/json' } })
        : ok(...args),
    ));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your tasks.');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('checkbox', { name: 'Select MICO-1 Prepare report' })).toBeInTheDocument();
  });
});

describe('MyTasksPage: moving the selected tasks to another project', () => {
  it('the bar’s Project moves the selection in one go (the move dialog, applied as a bulk change), then sums it up and clears it', async () => {
    const task = (id: string, key: string, title: string) => ({ id, key, title, description: null, projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' });
    const projects = [
      { id: 'p1', code: 'RIG', name: 'Rig Inspection', status: 'ACTIVE', color: '#8B1E1E', icon: null, imageUrl: null },
      { id: 'p2', code: 'OPS', name: 'Operations', status: 'ACTIVE', color: '#1E5B8B', icon: null, imageUrl: null },
    ];
    let moved = false;
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'POST') posts.push({ url: u, body: JSON.parse(String(init.body)) });
      if (u.endsWith('/projects')) return json({ data: projects });
      if (u.endsWith('/tasks/move-targets')) return json({ data: { managesAll: false, managedProjectIds: ['p1', 'p2'], projects } });
      if (u.endsWith('/tasks/move-preview')) {
        const p = (id: string, key: string, title: string, newKey: string) => ({ id, key, title, from: { id: 'p1', code: 'RIG', name: 'Rig Inspection' }, canMove: true, reason: null, newKey, currentCategory: 'TODO', columnId: 'o1', milestoneCleared: false, dueDate: null, repeat: null, outsiders: [] });
        return json({ data: { project: { ...projects[1], defaultDueToday: false }, columns: [{ id: 'o1', name: 'Next', category: 'TODO', position: 0, enabled: true }], outsiders: [], tasks: [p('t1', 'RIG-1', 'One', 'OPS-17'), p('t2', 'RIG-2', 'Two', 'OPS-18')] } });
      }
      if (u.endsWith('/tasks/bulk')) {
        moved = true;
        return json({ data: { action: 'project', dryRun: false, total: 2, changed: [{ id: 't1', key: 'OPS-17', title: 'One', projectId: 'p2' }, { id: 't2', key: 'OPS-18', title: 'Two', projectId: 'p2' }], skipped: [], undo: { id: 'b1', until: '2026-11-12T08:00:30.000Z' } } });
      }
      if (u.includes('/tasks/mine')) return json({ data: moved ? [] : [task('t1', 'RIG-1', 'One'), task('t2', 'RIG-2', 'Two')] });
      return json({ data: [] });
    }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('One');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all 2' }));
    const bar = await screen.findByRole('region', { name: 'Bulk actions' });
    await waitFor(() => expect(within(bar).getByRole('button', { name: 'Project' })).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(within(bar).getByRole('button', { name: 'Project' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move 2 tasks to another project' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Project' }));
    await userEvent.click(await screen.findByRole('option', { name: /Operations/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Move 2 tasks/ }));
    expect(await screen.findByText('2 moved')).toBeInTheDocument();
    expect(posts.find((p) => p.url.endsWith('/tasks/bulk'))?.body).toEqual({ taskIds: ['t1', 't2'], action: { type: 'project', projectId: 'p2' } });
    expect(posts.some((p) => p.url.endsWith('/tasks/move-to-project'))).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Move 2 tasks to another project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Undo \(15 s\)/ })).toBeInTheDocument();
  });

  it('marks a check (a task that carries an inspection form) in the list and on cards', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/tasks/mine')
      ? json({ data: [
        { id: 't1', key: 'RIG-1', title: 'Daily rig check', description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', inspectionFormId: 'f1' },
        { id: 't2', key: 'RIG-2', title: 'Order parts', description: null, projectId: 'p1', columnId: 'c1', position: 1, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' },
      ] })
      : json({ data: [] }))));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findAllByText('Daily rig check');
    expect(screen.getAllByText('Inspection').length).toBeGreaterThan(0);
    for (const chip of screen.getAllByText('Inspection')) expect(chip.closest('[data-task-key]')?.getAttribute('data-task-key')).toBe('RIG-1');
  });
});

describe('MyTasksPage: nothing assigned yet', () => {
  function renderEmpty(projects: unknown[]) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json({ data: String(url).endsWith('/projects') ? projects : [] })));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('with projects in the company, points to everyone’s work on the board', async () => {
    renderEmpty([{ id: 'p1', code: 'MICO', name: 'MICO Platform', status: 'ACTIVE' }]);
    expect(await screen.findByText('No tasks assigned to you')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the board' })).toHaveAttribute('href', '/board');
    expect(screen.queryByRole('link', { name: 'Create a project' })).not.toBeInTheDocument();
  });

  it('on a company’s first day (no projects yet), points to the first step instead', async () => {
    renderEmpty([]);
    expect(await screen.findByRole('link', { name: 'Create a project' })).toHaveAttribute('href', '/projects?new=1');
    expect(screen.getByText('No tasks yet')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open the board' })).not.toBeInTheDocument();
  });
});

describe('MyTasksPage: Download PDF (1.24.3)', () => {
  it('sends the groups and rows shown, in their order, and the sort in words', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const t = (id: string, key: string, title: string, priority: string, dueDate: string | null) => ({ id, key, title, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority, startDate: null, dueDate, progress: 40, completedAt: null, createdAt: '', updatedAt: '' });
    const sent: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      sent.push({ url: u, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      if (u.includes('/tasks/mine.pdf')) return new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } });
      if (u.includes('/tasks/mine')) return json({ data: [t('t1', 'FIN-2', 'Later work', 'URGENT', '2026-09-20'), t('t2', 'FIN-3', 'Sooner work', 'LOW', '2026-09-06'), t('t3', 'FIN-4', 'Undated work', 'HIGH', null)] });
      return json({ data: [] });
    }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/my-tasks']}>
          <MyTasksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: 'Later work' });
    await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(sent.some((c) => c.url.endsWith('/tasks/mine.pdf'))).toBe(true));
    const pdf = sent.find((c) => c.url.endsWith('/tasks/mine.pdf'))!;
    expect(pdf.method).toBe('POST');
    expect(pdf.body).toEqual({ groups: [{ label: 'Your tasks', ids: ['t2', 't1', 't3'] }], filters: ['Sort: Due date'] });
    click.mockRestore();
  });
});
