import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BoardPage } from './BoardPage';
import { MyTasksPage } from './MyTasksPage';
import { ProjectsPage } from './ProjectsPage';
import { StarredPage } from './StarredPage';
import { TasksTab } from '../components/project-dashboard/TasksTab';
import { useStarredFilter } from '../components/stars/StarredFilter';
import { StarsProvider } from '../components/stars/StarsProvider';
import { ShortcutProvider } from '../components/shortcuts/ShortcutProvider';
import { useAuthStore } from '../stores/auth-store';
import { userStorageKey } from '../lib/user-storage';
import type { ApiTask } from '../api/tasks';
import type { ApiProject } from '../api/projects';
import type { ApiColumn } from '../api/columns';

// Starred items (21 Dec 2026): the star, the gold highlight and the "Starred" filter on every list — the board (cards
// and table), My Tasks (grid, list, table), a project's Tasks tab, Projects, and the Starred page.
vi.mock('../lib/useBoardRealtime', () => ({ useBoardRealtime: () => {} }));
vi.mock('../lib/authedSocket', async (orig) => ({ ...(await orig<object>()), openAuthedSocket: () => ({ socket: { on: () => {} }, close: () => {} }) }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const task = (id: string, key: string, title: string, more: Partial<ApiTask> = {}) => ({
  id, key, title, description: null, projectId: 'p1', columnId: 'todo', columnCategory: 'TODO', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', assignees: [], tags: [], ...more,
}) as unknown as ApiTask;
const TASKS = [
  task('t1', 'ACM-1', 'Pump overhaul', { priority: 'SUPER_URGENT', dueDate: '2026-01-02T00:00:00.000Z' }),
  task('t2', 'ACM-2', 'Crane hire', { position: 1 }),
  task('t3', 'ACM-3', 'Fence repair', { columnId: 'doing', columnCategory: 'IN_PROGRESS' }),
  task('t4', 'ACM-4', 'Paint rails', { columnId: 'doing', columnCategory: 'IN_PROGRESS', position: 1, priority: 'HIGH' }),
];
const COLUMNS = [
  { id: 'todo', projectId: 'p1', name: 'To Do', category: 'TODO', position: 0, color: '', enabled: true },
  { id: 'doing', projectId: 'p1', name: 'Doing', category: 'IN_PROGRESS', position: 1, color: '', enabled: true },
] as ApiColumn[];
const PROJECT = { id: 'p1', code: 'ACM', name: 'Contoso Plant', status: 'ACTIVE', color: '#8B1E1E', icon: null, imageUrl: null, canManage: true } as unknown as ApiProject;
const overview = (id: string, name: string, status = 'ACTIVE') => ({
  id, code: id.toUpperCase(), number: null, name, clientName: null, status, color: '#3A6EA5', icon: null, imageUrl: null, ownerId: null, targetDate: null, owner: null, team: [], teamCount: 0, mine: true,
  stats: { total: 0, done: 0, open: 0, overdue: 0, nextDue: null, lastActivityAt: null },
});

let ids: { projects: string[]; tasks: string[] };
let starredList: (type: string) => unknown;
let calls: { method: string; url: string; body?: unknown }[];

beforeEach(() => {
  localStorage.clear();
  calls = [];
  ids = { projects: ['p2'], tasks: ['t1', 't4'] };
  starredList = () => ({ items: [], total: 0, nextCursor: null, counts: { projects: 0, tasks: 0 }, otherCompanies: 0 });
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  localStorage.setItem(userStorageKey('u1', 'board.projectId'), 'p1');
  localStorage.setItem(userStorageKey('u1', 'mytasks.status'), '');
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (url.endsWith('/starred/ids')) return json({ data: ids });
    const list = /\/starred\?type=(\w+)/.exec(url);
    if (list) return json({ data: starredList(list[1]!) });
    if (url.includes('/starred/')) return json({ data: { starred: method === 'PUT' } });
    if (url.endsWith('/config')) return json({ data: { timeZone: 'UTC', productName: 'x', companyName: 'y', serverTime: new Date().toISOString() } });
    if (url.includes('/columns')) return json({ data: COLUMNS });
    if (url.includes('/tasks/mine') || url.includes('/tasks?')) return json({ data: TASKS });
    if (url.includes('/projects/overview')) return json({ data: [overview('p1', 'Contoso Plant'), overview('p2', 'Fabrikam Site'), overview('p3', 'Northwind Depot', 'PLANNING')] });
    if (url.endsWith('/projects')) return json({ data: [PROJECT] });
    return json({ data: [] });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const Where = () => <output data-testid="where">{useLocation().search}</output>;
const show = (ui: React.ReactNode, at = '/') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}>
        <ShortcutProvider>
          <StarsProvider>{ui}<Where /></StarsProvider>
        </ShortcutProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const only = () => screen.getByRole('button', { name: 'Only starred' });
const starOf = (name: string) => screen.findByRole('button', { name });

describe('the board', () => {
  const cards = () => [...document.querySelectorAll('[data-card-key]')].map((c) => c.getAttribute('data-card-key'));

  it('each card has its star beside it (never inside what is dragged); a starred one has the gold edge', async () => {
    show(<BoardPage />, '/board');
    const on = await starOf('Starred: ACM-1: Pump overhaul');
    expect(on.closest('[data-card-key]')).toBeNull();
    expect(on.parentElement!.querySelector('[data-starred-edge]')).not.toBeNull();
    const off = await starOf('Star ACM-2: Crane hire');
    expect(off.parentElement!.querySelector('[data-starred-edge]')).toBeNull();
    await userEvent.click(off);
    expect(await starOf('Starred: ACM-2: Crane hire')).toBeInTheDocument();
    expect(screen.getByTestId('where')).not.toHaveTextContent('task=');
  });

  it('"Starred" narrows the columns and their counts, stays in the address, and Clear filters lets go of it', async () => {
    show(<BoardPage />, '/board?starred=1');
    await starOf('Starred: ACM-1: Pump overhaul');
    expect(cards()).toEqual(['ACM-1', 'ACM-4']);
    expect(within(screen.getByRole('region', { name: 'Doing' })).getByTestId('column-count')).toHaveTextContent('1');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(cards()).toEqual(['ACM-1', 'ACM-2', 'ACM-3', 'ACM-4']);
    expect(screen.getByTestId('where')).not.toHaveTextContent('starred');
  });

  it('works with the search ("1 of 1"), and Select all ticks only the starred ones', async () => {
    show(<BoardPage />, '/board?starred=1&q=pump');
    await starOf('Starred: ACM-1: Pump overhaul');
    await waitFor(() => expect(cards()).toEqual(['ACM-1']));
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select every task in To Do' }));
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('1 selected');
  });

  it('none starred: says so, with a button to show every task', async () => {
    ids = { projects: [], tasks: [] };
    show(<BoardPage />, '/board?starred=1');
    await userEvent.click(await screen.findByRole('button', { name: 'Show all tasks' }));
    expect(cards()).toHaveLength(4);
  });

  it('its table has the star, the highlighted row and only the starred rows', async () => {
    localStorage.setItem(userStorageKey('u1', 'board.view'), 'table');
    show(<BoardPage />, '/board?starred=1');
    const row = (await starOf('Starred: ACM-1: Pump overhaul')).closest('tr')!;
    expect(row).toHaveClass('starred-row');
    expect(screen.queryByText('Crane hire')).toBeNull();
  });
});

describe('My Tasks', () => {
  it.each(['grid', 'list', 'table'] as const)('%s: stars, highlight, filter, count and Select all', async (view) => {
    localStorage.setItem(userStorageKey('u1', 'mytasks.view'), view);
    show(<MyTasksPage />, '/my-tasks');
    const star = await starOf('Starred: ACM-1: Pump overhaul');
    const box = star.closest('[data-task-key]')!;
    expect(view === 'grid' ? box.querySelector('[data-starred-edge]') !== null : box.classList.contains('starred-row')).toBe(true);
    await userEvent.click(star);
    expect(screen.getByTestId('where')).not.toHaveTextContent('task=');
    await userEvent.click(await starOf('Star ACM-1: Pump overhaul'));
    await starOf('Starred: ACM-1: Pump overhaul');
    await userEvent.click(only());
    expect(screen.queryByText('Crane hire')).toBeNull();
    expect(screen.getByText('Select all 2 matching')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('Crane hire')).toBeInTheDocument();
  });

  it('the PDF follows the list shown and never says a star', async () => {
    show(<MyTasksPage />, '/my-tasks?starred=1');
    await starOf('Starred: ACM-1: Pump overhaul');
    await userEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const sent = calls.find((c) => c.method === 'POST')!.body as { groups: { ids: string[] }[] };
    expect(sent.groups.flatMap((g) => g.ids).sort()).toEqual(['t1', 't4']);
    expect(JSON.stringify(sent)).not.toMatch(/star/i);
  });

  it('starred, but the other filters leave none: the filters’ own words', async () => {
    ids = { projects: [], tasks: ['t9'] };
    show(<MyTasksPage />, '/my-tasks?starred=1');
    expect(await screen.findByText('No starred tasks here')).toBeInTheDocument();
  });
});

describe('a project’s Tasks tab', () => {
  const groups = COLUMNS.map((c) => ({ id: c.id, name: c.name, color: '#3A6EA5', tasks: TASKS.filter((t) => t.columnId === c.id) }));
  it.each(['list', 'table'] as const)('%s: stars, the filter and its counts', async (view) => {
    localStorage.setItem(userStorageKey('u1', 'project-tasks.view'), view);
    const onOpen = vi.fn();
    const Tab = () => <TasksTab groups={groups} today="2026-12-21" timeZone="UTC" loading={false} filter="all" onFilter={vi.fn()} onOpen={onOpen} project={PROJECT} columns={COLUMNS} starred={useStarredFilter('task')} />;
    show(<Tab />);
    const star = await starOf('Starred: ACM-1: Pump overhaul');
    expect(star.closest('.starred-row')).not.toBeNull();
    await userEvent.click(await starOf('Star ACM-2: Crane hire'));
    expect(onOpen).not.toHaveBeenCalled();
    await starOf('Starred: ACM-2: Crane hire');
    await userEvent.click(only());
    expect(screen.queryByText('Fence repair')).toBeNull();
    expect(screen.getByRole('button', { name: /^All 3/ })).toBeInTheDocument();
    expect(screen.getByText('Select all 3 matching')).toBeInTheDocument();
  });
});

describe('Projects', () => {
  it('the star on a card, the gold edge, and the filter in the tabs’ counts and the address', async () => {
    show(<ProjectsPage />, '/projects');
    const star = await starOf('Starred: Fabrikam Site');
    expect(star.closest('[data-project-card]')!.querySelector('[data-starred-edge]')).not.toBeNull();
    await userEvent.click(only());
    expect(screen.getByRole('tab', { name: /All 1/ })).toBeInTheDocument();
    expect(screen.queryByText('Contoso Plant')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('starred=1');
    await userEvent.click(star);
    expect(await screen.findByText('No starred projects here')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(screen.getByText('Contoso Plant')).toBeInTheDocument();
  });
});

describe('the Starred page', () => {
  const at = '2026-12-20T00:00:00.000Z';
  const starredTask = (id: string, key: string, title: string) => ({
    kind: 'task', id, key, title, starredAt: at, locked: false, priority: 'HIGH', dueDate: null, done: false, status: { name: 'To Do', category: 'TODO' }, assignees: [{ id: 'u7', name: 'Bilal Khan', avatarUrl: null }],
    project: { id: 'p1', name: 'Contoso Plant', code: 'ACM', icon: null, color: '#8B1E1E', imageUrl: null },
  });
  const starredProject = { kind: 'project', id: 'p2', name: 'Fabrikam Site', code: 'FAB', starredAt: at, locked: false, icon: null, color: '#3A6EA5', imageUrl: null, status: 'ACTIVE', openTasks: 4 };
  beforeEach(() => {
    starredList = (type) => ({
      items: type === 'task' ? [starredTask('t4', 'ACM-4', 'Paint rails'), starredTask('t1', 'ACM-1', 'Pump overhaul')] : [starredProject],
      total: type === 'task' ? 2 : 1, nextCursor: null, counts: { projects: 1, tasks: 2 }, otherCompanies: type === 'task' ? 3 : 0,
    });
  });

  it('Projects and Tasks tabs with counts, in the order the server gives, each opened from here', async () => {
    show(<StarredPage />, '/starred');
    expect(await screen.findByRole('link', { name: 'Fabrikam Site' })).toHaveAttribute('href', '/projects/p2');
    expect(screen.getByText('4 open tasks')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Tasks 2' }));
    await screen.findByText('Paint rails');
    expect([...document.querySelectorAll('[data-starred-item]')].map((x) => x.getAttribute('data-starred-item'))).toEqual(['t4', 't1']);
    expect(screen.getByText('3 more in other companies')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Paint rails' }));
    expect(screen.getByTestId('where')).toHaveTextContent('task=t4');
  });

  it('its star takes one off, with Undo; the arrow keys change tab', async () => {
    show(<StarredPage />, '/starred?tab=tasks');
    await userEvent.click(await starOf('Starred: ACM-1: Pump overhaul'));
    await waitFor(() => expect(document.querySelectorAll('[data-starred-item]')).toHaveLength(1));
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/starred/tasks/t1'))).toBe(true);
    expect(screen.getByText('Star removed:').parentElement).toHaveTextContent('Star removed: ACM-1 Pump overhaul');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.querySelectorAll('[data-starred-item]')).toHaveLength(2));
    screen.getByRole('tab', { name: /Tasks/ }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(await screen.findByRole('tab', { name: /Projects/, selected: true })).toHaveFocus();
  });

  it('only tasks starred: opens on Tasks; nothing at all: says how to star', async () => {
    starredList = (type) => ({ items: type === 'task' ? [starredTask('t1', 'ACM-1', 'Pump overhaul')] : [], total: 0, nextCursor: null, counts: { projects: 0, tasks: 1 }, otherCompanies: 0 });
    const { unmount } = show(<StarredPage />, '/starred');
    expect(await screen.findByText('Pump overhaul')).toBeInTheDocument();
    unmount();
    starredList = () => ({ items: [], total: 0, nextCursor: null, counts: { projects: 0, tasks: 0 }, otherCompanies: 0 });
    show(<StarredPage />, '/starred');
    expect(await screen.findByText('No starred projects yet')).toBeInTheDocument();
  });
});
