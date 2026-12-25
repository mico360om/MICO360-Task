import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BoardPage, emptyDayText } from './BoardPage';
import { BOARD_FIT_QUERY } from '../lib/board';
import { useAuthStore } from '../stores/auth-store';
import { clearQueue, getQueue, localStorageQueueStore } from '../lib/offline-queue';
import { userStorageKey } from '../lib/user-storage';
import { useTaskSteps } from '../lib/task-steps';

// Capture the board's live-event handler instead of opening a real socket.
let liveHandler: ((event: string, payload?: unknown) => void) | null = null;
vi.mock('../lib/useBoardRealtime', () => ({
  useBoardRealtime: (_projectId: string | undefined, cb: (event: string, payload?: unknown) => void) => {
    liveHandler = cb;
  },
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const PROJECTS = [
  { id: 'p1', code: 'MICO', name: 'MICO360 Platform', description: null, clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#8B1E1E', createdAt: '', updatedAt: '' },
  { id: 'p2', code: 'OPS', name: 'Operations', description: null, clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#1E8B1E', createdAt: '', updatedAt: '' },
];

type Call = { url: string; method: string; body?: Record<string, unknown>; headers: Record<string, string> };
let calls: Call[] = [];
let failCreate: 'network' | null = null;
let failColumnDelete = false;
/** Review fix #13: the server refuses a status change of a column holding tasks. */
let failColumnCategory = false;

beforeEach(() => {
  calls = [];
  failCreate = null;
  failColumnDelete = false;
  failColumnCategory = false;
  clearQueue(localStorageQueueStore);
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: (init?.headers ?? {}) as Record<string, string> });
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: 'x', companyName: 'y', serverTime: new Date().toISOString() } });
      if (method === 'PUT' && u.includes('/columns/') && failColumnCategory) {
        return json({ error: { code: 'COLUMN_HAS_TASKS', message: 'Move the tasks out of this column first, then change its status.' } }, 409);
      }
      if (method === 'PUT' && u.endsWith('/columns/order')) return json({ data: [] });
      if (method === 'DELETE' && u.includes('/columns/')) {
        return failColumnDelete ? json({ error: { code: 'CONFLICT', message: 'Move this column’s tasks first.' } }, 409) : new Response(null, { status: 204 });
      }
      if (method === 'POST' && u.endsWith('/tasks')) {
        if (failCreate === 'network') throw new TypeError('Failed to fetch');
        return json({ data: { id: 't9' } }, 201);
      }
      if (u.includes('/members')) return json({ data: [{ id: 'u2', username: 'omar', email: 'o@x', firstName: 'Omar', lastName: 'A', role: 'MEMBER' }] });
      if (u.includes('/columns')) {
        const pid = u.includes('/projects/p2/') ? 'p2' : 'p1';
        return json({
          data: [
            { id: `c-${pid}`, projectId: pid, name: pid === 'p2' ? 'Ops To Do' : 'To Do', category: 'TODO', position: 0, color: '#3A6EA5', enabled: true },
            { id: `c-${pid}-ip`, projectId: pid, name: 'In Progress', category: 'IN_PROGRESS', position: 1, color: '#C98A1B', enabled: true },
          ],
        });
      }
      if (u.includes('/tasks')) {
        return json({ data: [{ id: 't1', key: 'MICO-1', title: 'Prepare report', description: null, projectId: 'p1', columnId: 'c-p1', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' }] });
      }
      if (u.includes('/projects')) return json({ data: PROJECTS });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Where the page went (a link or button that leads elsewhere). */
function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderPage(path = '/board') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <BoardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function fillNewTask() {
  await userEvent.click((await screen.findAllByRole('button', { name: /^Add a task to / }))[0]!); // s137: the board has no own New task: a column's +
  const dialog = await screen.findByRole('dialog', { name: /new task/i });
  await userEvent.type(within(dialog).getByLabelText(/task title/i), 'Ship it');
  fireEvent.change(within(dialog).getByLabelText(/due date/i), { target: { value: '2026-10-05' } });
  const people = within(dialog).getByRole('combobox', { name: 'Add people' });
  await waitFor(() => expect(people).toBeEnabled());
  await userEvent.click(people);
  await userEvent.type(people, 'om');
  await userEvent.click(await within(dialog).findByRole('option', { name: /Omar A/ }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
}

describe('BoardPage: links to the Projects page', () => {
  it('has a Projects link at the top, and an Open project button for the chosen project', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'To Do' });
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/projects');
    expect(screen.getAllByRole('link', { name: 'Open project' })[0]).toHaveAttribute('href', '/projects/p1');
  });
});

describe('BoardPage: layout', () => {
  it('keeps the page title whole: the project’s name is in the picker (with its full name on hover), not squeezed beside the title', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'To Do' });
    const h1 = screen.getByRole('heading', { level: 1, name: 'Kanban Board' });
    // No subtitle beside the title (PageTitle shrinks the title along with a long subtitle).
    expect(h1.parentElement!.querySelector('p')).toBeNull();
    expect(screen.getByRole('button', { name: 'Select project' }).closest('[title]')).toHaveAttribute('title', 'MICO360 Platform');
  });

  it('holds the board’s place while it loads (no text that jumps when the columns arrive)', async () => {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).includes('/tasks') ? new Promise<Response>(() => {}) : base(url, init))));
    renderPage();
    expect(await screen.findByRole('status', { name: 'Loading the board' })).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('says plainly when there is no project yet, and offers to make the first one', async () => {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).endsWith('/projects') ? json({ data: [] }) : base(url, init))));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/board']}>
          <BoardPage />
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '+ New project' }));
    // The Projects page opens with its New project form.
    expect(screen.getByTestId('where')).toHaveTextContent('/projects?new=1');
  });

  it('a day with nothing on it says so once, above the columns', async () => {
    const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).includes('/tasks') ? json({ data: [] }) : base(url, init))));
    renderPage();
    await screen.findByRole('region', { name: 'To Do' });
    expect(await screen.findByText(/Nothing on today’s board yet/)).toBeInTheDocument();
  });

  it('a day with tasks says nothing extra', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    expect(screen.queryByText(/Nothing (on|planned|was)/)).toBeNull();
  });
});

describe('BoardPage: who can open the board (1.22)', () => {
  it('a project’s board shows its people as a row of faces; the All projects board does not', async () => {
    const view = renderPage('/board?project=p1');
    expect(await screen.findByRole('button', { name: 'People on this project: 1' })).toBeInTheDocument();
    view.unmount();
    renderPage('/board?project=all');
    await screen.findByText(/All projects — drag a card/);
    expect(screen.queryByRole('button', { name: /People on this project/ })).not.toBeInTheDocument();
  });
});

describe('emptyDayText', () => {
  it('today, a day ahead and a day gone each say why they are empty', () => {
    expect(emptyDayText('2026-10-30', '2026-10-30')).toMatch(/^Nothing on today’s board yet/);
    // Video findings (Dec 2026): the project may have open tasks on other days.
    expect(emptyDayText('2026-10-30', '2026-10-30')).toContain('To see tasks on other days, choose Month.');
    expect(emptyDayText('2026-10-31', '2026-10-30')).toMatch(/^Nothing planned for this day yet/);
    expect(emptyDayText('2026-10-29', '2026-10-30')).toMatch(/move on to the next day/);
  });
});

describe('BoardPage: the board fitted to the window (a laptop, or a tablet with room)', () => {
  // jsdom has no matchMedia: the stand-in goes again, so the other tests see the page-scrolling board.
  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia;
  });
  /** A window that is wide and tall enough (BOARD_FIT_QUERY), or not. */
  function windowFits(fits: boolean) {
    const mm = vi.fn((q: string) => ({ matches: fits && q === BOARD_FIT_QUERY, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    vi.stubGlobal('matchMedia', mm);
    Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true });
  }

  it('fits the window: each column’s cards scroll on their own, under a header that stays (name, count, add)', async () => {
    windowFits(true);
    renderPage();
    const column = await screen.findByRole('region', { name: 'To Do' });
    expect(screen.getByRole('region', { name: 'Board columns' })).toHaveAttribute('data-fit', 'true');
    const cards = column.querySelector('[data-column-scroll]')!;
    expect(cards).not.toBeNull();
    expect(cards).toContainElement(within(column).getByText('Prepare report'));
    expect(cards).not.toContainElement(within(column).getByRole('button', { name: 'Add a task to To Do' }));
    expect(cards.className).toContain('overflow-y-auto');
  });

  it('a phone (or a short window) scrolls the page as before', async () => {
    windowFits(false);
    renderPage();
    await screen.findByRole('region', { name: 'To Do' });
    expect(screen.getByRole('region', { name: 'Board columns' })).toHaveAttribute('data-fit', 'false');
  });

  it('while columns are being managed (a long list above the board) the page scrolls instead', async () => {
    windowFits(true);
    renderPage();
    await screen.findByRole('region', { name: 'To Do' });
    await userEvent.click(screen.getByRole('button', { name: 'Manage columns' }));
    expect(screen.getByRole('region', { name: 'Board columns' })).toHaveAttribute('data-fit', 'false');
  });
});

describe('BoardPage', () => {
  it('loads columns and tasks from the API and renders the board', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole('region', { name: 'To Do' })).toBeInTheDocument());
    expect(screen.getByText('Prepare report')).toBeInTheDocument();
    // The project picker shows the chosen project's picture (its initials: none saved).
    const picker = document.querySelector('button[aria-haspopup="listbox"] [data-project-avatar]');
    expect(picker).toHaveTextContent('MP');
  });

  it('tells assistive tech whether the column manager is open', async () => {
    renderPage();
    const toggle = await screen.findByRole('button', { name: 'Manage columns' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('1.22.3 review: an archived or completed project chosen in the picker shows a read-only board (as its project page’s Board tab)', async () => {
    const base = vi.mocked(fetch).getMockImplementation()!;
    let p2Status = 'ARCHIVED';
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith('/projects')) return json({ data: PROJECTS.map((p) => (p.id === 'p2' ? { ...p, status: p2Status } : p)) });
      return base(url, init);
    });
    for (const [status, words] of [['ARCHIVED', 'This project is archived — reopen it first.'], ['COMPLETED', 'This project is completed — reopen it first.']] as const) {
      p2Status = status;
      localStorage.clear();
      const { unmount } = renderPage();
      expect((await screen.findAllByRole('button', { name: /^Add a task to/ })).length).toBeGreaterThan(0); // s137: a column's + (no own New task)
      await userEvent.click(screen.getByRole('button', { name: 'Select project' }));
      await userEvent.click(await screen.findByRole('option', { name: /Operations/ }));
      expect(await screen.findByRole('region', { name: 'Ops To Do' })).toBeInTheDocument();
      expect(screen.getByText(words).closest('[role="status"]'), status).not.toBeNull();
      expect(screen.queryByRole('button', { name: /\+ new task/i })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Manage columns' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Add a task to/ })).toBeNull();
      // Back on an open project: everything is offered again.
      await userEvent.click(screen.getByRole('button', { name: 'Select project' }));
      await userEvent.click(await screen.findByRole('option', { name: /MICO360 Platform/ }));
      expect((await screen.findAllByRole('button', { name: /^Add a task to/ })).length).toBeGreaterThan(0); // s137: a column's + (no own New task)
      expect(screen.queryByText(/reopen it first/)).toBeNull();
      unmount();
    }
  });

  // s137: one New task — the top bar's (it starts in this project). The board keeps a column's + and Manage columns.
  it('has no New task button of its own; a column’s + still adds into that column', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    expect(screen.queryByRole('button', { name: /new task/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Manage columns' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a task to To Do' })).toBeInTheDocument();
    // N belongs to the top bar's New task: the board no longer takes it for its own form.
    await userEvent.keyboard('n');
    expect(screen.queryByRole('dialog', { name: /new task/i })).toBeNull();
  });

  it('offers Manage columns to an employee who runs the project, and not to one who doesn’t', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
    const base = vi.mocked(fetch).getMockImplementation()!;
    let runs = true;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith('/projects')) return json({ data: PROJECTS.map((p) => ({ ...p, canManage: runs && p.id === 'p1' })) });
      return base(url, init);
    });
    const first = renderPage();
    expect(await screen.findByRole('button', { name: 'Manage columns' })).toBeInTheDocument();
    first.unmount();
    runs = false;
    renderPage();
    await screen.findByText('Prepare report');
    expect(screen.queryByRole('button', { name: 'Manage columns' })).not.toBeInTheDocument();
  });

  it('creates a task with its due date and assignees in ONE request, with an Idempotency-Key', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    await fillNewTask();
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/tasks'))).toBe(true));
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/tasks'))!;
    expect(post.body).toMatchObject({ title: 'Ship it', dueDate: '2026-10-05', assigneeIds: ['u2'], projectId: 'p1', columnId: 'c-p1' });
    expect(post.headers['Idempotency-Key']).toBeTruthy();
    // no second "assign" call that could fail half-way
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/assignees'))).toBe(false);
  });

  it('adds a task straight into the column it was asked from', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    const column = await screen.findByRole('region', { name: 'In Progress' });
    await userEvent.click(within(column).getByRole('button', { name: /no tasks.*add a task/i }));
    const dialog = await screen.findByRole('dialog', { name: /new task/i });
    await userEvent.type(within(dialog).getByLabelText(/task title/i), 'Fix the pump');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/tasks'))).toBe(true));
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/tasks'))!.body).toMatchObject({ title: 'Fix the pump', projectId: 'p1', columnId: 'c-p1-ip' });
  });

  it('fits short screens: the new-task fields scroll while "Create task" stays in view', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Add a task to / }))[0]!); // s137: the board has no own New task: a column's +
    const dialog = await screen.findByRole('dialog', { name: /new task/i });
    expect(dialog.className).toMatch(/sm:max-h-\[calc\(var\(--visible-height\)-2rem\)\]/);
    const body = within(dialog).getByLabelText(/task title/i).closest('.overflow-y-auto')!;
    expect(body.contains(within(dialog).getByRole('button', { name: 'Create task' }))).toBe(false);
  });

  it('creates a repeating task from the board', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    await userEvent.click((await screen.findAllByRole('button', { name: /^Add a task to / }))[0]!); // s137: the board has no own New task: a column's +
    const dialog = await screen.findByRole('dialog', { name: /new task/i });
    await userEvent.type(within(dialog).getByLabelText(/task title/i), 'Month-end close');
    fireEvent.change(within(dialog).getByLabelText(/^due date/i), { target: { value: '2026-10-30' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Repeat' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Monthly' }));
    await userEvent.selectOptions(within(dialog).getByLabelText(/monthly on/i), 'WEEKDAY');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/tasks'))).toBe(true));
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/tasks'))!;
    // 30 Oct 2026 is the last Friday of the month.
    expect(post.body).toMatchObject({ title: 'Month-end close', dueDate: '2026-10-30', recurrenceRule: { freq: 'MONTHLY', interval: 1, nthWeekday: { week: -1, day: 5 } } });
  });

  it('queues an offline create with its due date, assignees and the same Idempotency-Key', async () => {
    failCreate = 'network';
    renderPage();
    await screen.findByText('Prepare report');
    await fillNewTask();
    await screen.findByText(/you’re offline — the task was saved/i);
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/tasks'))!;
    const [item] = getQueue(localStorageQueueStore);
    expect(item!.kind).toBe('task.create');
    expect(item!.ownerId).toBe('u1');
    expect(item!.payload).toMatchObject({ dueDate: '2026-10-05', assigneeIds: ['u2'] });
    expect(item!.idempotencyKey).toBe(post.headers['Idempotency-Key']);
  });

  it('a card opens with the board as its list, column by column and top to bottom (Previous / Next, 1.22)', async () => {
    const base = fetch;
    const t = (id: string, key: string, columnId: string, position: number) => ({ id, key, title: `Task ${key}`, description: null, projectId: 'p1', columnId, position, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
      /\/tasks\?/.test(String(url)) ? json({ data: [t('t2', 'MICO-2', 'c-p1-ip', 0), t('t3', 'MICO-3', 'c-p1', 1), t('t1', 'MICO-1', 'c-p1', 0)] }) : base(url, init)));
    useTaskSteps.getState().clear();
    renderPage('/board?project=p1');
    await userEvent.click(await screen.findByText('Task MICO-2'));
    expect(useTaskSteps.getState()).toMatchObject({ ids: ['t1', 't3', 't2'], path: '/board' });
  });

  it('opens the project named in ?project= (the "Open board" link), not the last-viewed one', async () => {
    localStorage.setItem(userStorageKey('u1', 'board.projectId'), 'p1');
    renderPage('/board?project=p2');
    expect(await screen.findByRole('region', { name: 'Ops To Do' })).toBeInTheDocument();
  });

  it('opens a card’s task through the address (?task=<id>), keeping the board’s own settings', async () => {
    let search = '';
    function Address() {
      search = useLocation().search;
      return null;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/board?project=p1']}>
          <BoardPage />
          <Address />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByText('Prepare report'));
    await waitFor(() => expect(new URLSearchParams(search).get('task')).toBe('t1'));
    expect(new URLSearchParams(search).get('project')).toBe('p1');
    // The app shell's task panel opens it from there (reload, Back and a shared link work); the board has none of its own.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('remembers the last project per user', async () => {
    localStorage.setItem(userStorageKey('u1', 'board.projectId'), 'p2');
    renderPage('/board');
    expect(await screen.findByRole('region', { name: 'Ops To Do' })).toBeInTheDocument();
  });

  // s137: Manage columns asks for the columns with their task counts, and adds a column with its status.
  it('Manage columns reads the task counts and adds a column with the status chosen', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    await userEvent.click(screen.getByRole('button', { name: /manage columns/i }));
    await screen.findByRole('combobox', { name: 'Status of To Do' });
    expect(calls.some((c) => c.method === 'GET' && c.url.endsWith('/projects/p1/columns?counts=1'))).toBe(true);
    await userEvent.type(screen.getByLabelText(/add a column/i), 'Checks');
    await userEvent.selectOptions(screen.getByLabelText('Status of the new column'), 'REVIEW');
    await userEvent.click(screen.getByRole('button', { name: 'Add column' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/projects/p1/columns'))?.body).toEqual({ name: 'Checks', category: 'REVIEW' }));
  });

  it('shows why a column change failed (e.g. deleting a column that still has tasks)', async () => {
    failColumnDelete = true;
    renderPage();
    await screen.findByText('Prepare report');
    await userEvent.click(screen.getByRole('button', { name: /manage columns/i }));
    await userEvent.click(await screen.findByRole('button', { name: /delete to do/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^delete$/i }));
    expect(await screen.findByText('Move this column’s tasks first.')).toBeInTheDocument();
  });

  it('review fix #13: a column holding tasks can’t change to Done — the server’s words are shown and the status goes back', async () => {
    failColumnCategory = true;
    renderPage();
    await screen.findByText('Prepare report');
    await userEvent.click(screen.getByRole('button', { name: /manage columns/i }));
    const status = await screen.findByRole('combobox', { name: 'Status of To Do' });
    await userEvent.selectOptions(status, 'DONE');
    expect(await screen.findByText('Move the tasks out of this column first, then change its status.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/columns/c-p1') && c.body?.category === 'DONE')).toBe(true);
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Status of To Do' })).toHaveValue('TODO'));
  });

  it('review fix #26: moving a column with its arrows saves the whole new order in one request', async () => {
    renderPage();
    await screen.findByText('Prepare report');
    await userEvent.click(screen.getByRole('button', { name: /manage columns/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Move To Do down' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/projects/p1/columns/order'))).toBe(true));
    const writes = calls.filter((c) => c.method === 'PUT' && c.url.includes('/columns'));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.body).toEqual({ columnIds: ['c-p1-ip', 'c-p1'] });
  });

  it('leaves the board of a project the user was just removed from (project:removed)', async () => {
    renderPage('/board?project=p2');
    await screen.findByRole('region', { name: 'Ops To Do' });
    act(() => liveHandler?.('project:removed', { projectId: 'p2' }));
    expect(await screen.findByText(/you were removed from operations/i)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'To Do' })).toBeInTheDocument();
    expect(localStorage.getItem(userStorageKey('u1', 'board.projectId'))).toBeNull();
  });
});

describe('Board cards: moving a task to another project', () => {
  const TARGET_PROJECTS = PROJECTS.map((p) => ({ id: p.id, code: p.code, name: p.name, status: 'ACTIVE', color: p.color, icon: null, imageUrl: null }));
  /** Where tasks may go and the move itself, on top of the board's usual answers; the task leaves the board once moved. */
  function withMoves(opts: { managesAll?: boolean; managed?: string[] } = {}) {
    let moved = false;
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      if (u.endsWith('/tasks/move-targets')) return json({ data: { managesAll: opts.managesAll ?? true, managedProjectIds: opts.managed ?? [], projects: TARGET_PROJECTS } });
      if (u.endsWith('/tasks/move-preview')) {
        return json({ data: { project: { ...TARGET_PROJECTS[1], defaultDueToday: false }, columns: [{ id: 'c-p2', name: 'Ops To Do', category: 'TODO', position: 0, enabled: true }], outsiders: [], tasks: [
          { id: 't1', key: 'MICO-1', title: 'Prepare report', from: { id: 'p1', code: 'MICO', name: 'MICO360 Platform' }, canMove: true, reason: null, newKey: 'OPS-17', currentCategory: 'TODO', columnId: 'c-p2', milestoneCleared: false, dueDate: null, repeat: null, outsiders: [] },
        ] } });
      }
      if (u.endsWith('/tasks/t1/move-to-project') && method === 'POST') {
        moved = true;
        calls.push({ url: u, method, body: JSON.parse(String(init!.body)), headers: {} });
        return json({ data: { task: { id: 't1', key: 'OPS-17', projectId: 'p2' }, from: { projectId: 'p1', name: 'MICO360 Platform', key: 'MICO-1' }, to: { projectId: 'p2', name: 'Operations', key: 'OPS-17' }, addedToTeam: [], unassigned: [], milestoneCleared: false, dueDateSet: null } });
      }
      if (moved && u.includes('/tasks?')) return json({ data: [] });
      return base(url, init);
    });
  }

  it('each card’s menu offers “Move to another project…”: the card leaves the board and a toast says where it went', async () => {
    withMoves();
    renderPage();
    await screen.findByRole('button', { name: 'MICO-1: Prepare report' });
    await userEvent.click(screen.getByRole('button', { name: 'More actions for MICO-1' }));
    const menu = await screen.findByRole('menu', { name: 'Actions for MICO-1' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Move to another project…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move to another project' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Project' }));
    await userEvent.click(await screen.findByRole('option', { name: /Operations/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Move task/ }));
    const toast = await screen.findByText('Moved to Operations as OPS-17');
    expect(toast.closest('[role="status"]')).not.toBeNull();
    expect(calls.find((c) => c.url.endsWith('/tasks/t1/move-to-project'))?.body).toEqual({ projectId: 'p2', columnId: 'c-p2' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'MICO-1: Prepare report' })).not.toBeInTheDocument());
  });

  it('for someone who can’t move the task, the card’s ⋯ menu has Duplicate only (Duplicate Task)', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
    withMoves({ managesAll: false, managed: ['p2'] });
    renderPage();
    await screen.findByRole('button', { name: 'MICO-1: Prepare report' });
    // Once it is known where they may move tasks (to Operations, but not out of this project).
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/tasks/move-targets')) || vi.mocked(fetch).mock.calls.some((c) => String(c[0]).endsWith('/tasks/move-targets'))).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    await userEvent.click(screen.getByRole('button', { name: 'More actions for MICO-1' }));
    const menu = await screen.findByRole('menu', { name: 'Actions for MICO-1' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Duplicate…', 'Move to column…']);
  });

  it('each card’s menu offers “Duplicate…”: the New task form opens filled in from the task (Duplicate Task)', async () => {
    withMoves();
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith('/tasks/t1/duplicate')) {
        return json({ data: {
          original: { id: 't1', key: 'MICO-1', title: 'Prepare report', projectId: 'p1' },
          task: { title: 'Prepare report', description: null, projectId: 'p1', columnId: 'c-p1', priority: 'NORMAL', startDate: null, dueDate: null, estimatedHours: null, isMilestone: false, weight: null, tags: [], assigneeIds: [], checklists: [], externalContacts: [], inspectionFormId: null, inspectionPlace: null },
          watchers: [],
          files: [{ id: 'f1', filename: 'report.pdf', sizeBytes: 2048, mimeType: 'application/pdf' }],
        } });
      }
      return base(url, init);
    });
    renderPage();
    await screen.findByRole('button', { name: 'MICO-1: Prepare report' });
    await userEvent.click(screen.getByRole('button', { name: 'More actions for MICO-1' }));
    const menu = await screen.findByRole('menu', { name: 'Actions for MICO-1' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Duplicate…', 'Move to another project…', 'Move to column…']);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Duplicate…' }));
    const form = await screen.findByRole('dialog', { name: 'Duplicate of MICO-1' });
    await waitFor(() => expect(within(form).getByLabelText(/^task title/i)).toHaveValue('Prepare report'));
    expect(within(form).getByRole('checkbox', { name: /copy files \(1\)/i })).toBeChecked();
  });

  it('after a move, focus goes to the next card in its column (not lost on the page)', async () => {
    withMoves();
    const base = vi.mocked(fetch).getMockImplementation()!;
    let moved = false;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/tasks/t1/move-to-project')) moved = true;
      if (u.includes('/tasks?')) {
        const t = (id: string, key: string, title: string) => ({ id, key, title, description: null, projectId: 'p1', columnId: 'c-p1', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' });
        return json({ data: moved ? [t('t2', 'MICO-2', 'Check figures')] : [t('t1', 'MICO-1', 'Prepare report'), t('t2', 'MICO-2', 'Check figures')] });
      }
      return base(url, init);
    });
    renderPage();
    await screen.findByRole('button', { name: 'MICO-1: Prepare report' });
    await userEvent.click(screen.getByRole('button', { name: 'More actions for MICO-1' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to another project…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move to another project' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Project' }));
    await userEvent.click(await screen.findByRole('option', { name: /Operations/ }));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Move task/ }));
    await screen.findByText('Moved to Operations as OPS-17');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'MICO-1: Prepare report' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'MICO-2: Check figures' })).toHaveFocus());
  });

  it('the card menu works from the keyboard: it opens on its first item, Escape closes it back to its button', async () => {
    withMoves();
    renderPage();
    await screen.findByRole('button', { name: 'MICO-1: Prepare report' });
    const button = screen.getByRole('button', { name: 'More actions for MICO-1' });
    button.focus();
    await userEvent.keyboard('{Enter}');
    // Duplicate Task: "Duplicate…" comes first.
    expect(await screen.findByRole('menuitem', { name: 'Duplicate…' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Move to another project…' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'Actions for MICO-1' })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});
