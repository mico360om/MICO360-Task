import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ActivityPage } from './ActivityPage';
import { useAuthStore } from '../stores/auth-store';

// 21 Dec 2026: the Activity page's figures, filters, breakdowns and its Tasks view.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const PROJECT = { id: 'p1', name: 'Contoso', code: 'CON', icon: null, color: '#336699', imageUrl: null };
const line = (id: string, over: Record<string, unknown> = {}) => ({
  id, taskId: 't1', projectId: 'p1', userId: 'u1', action: 'MOVED', createdAt: '2026-12-21T06:00:00.000Z', meta: { from: 'To Do', to: 'In Progress' },
  actor: { id: 'u1', name: 'Omar Ahmed' }, task: { id: 't1', key: 'CON-1', title: 'Check the crane' }, project: { id: 'p1', name: 'Contoso' }, ...over,
});
const taskRow = (n: number, over: Record<string, unknown> = {}) => ({
  task: {
    id: `t${n}`, key: `CON-${n}`, title: `Task ${n}`, priority: 'NORMAL', dueDate: null, completedAt: null, approvalRequestedAt: null, archived: false,
    status: { name: 'In Progress', category: 'IN_PROGRESS' }, assignees: [], project: PROJECT, ...over,
  },
  changes: 2,
  latest: line(`l${n}`, { taskId: `t${n}` }),
});
const zero = { changes: 0, tasks: 0, created: 0, completed: 0, moved: 0, assigned: 0, reopened: 0, other: 0 };
const overview = {
  figures: { changes: 12, tasks: 5, created: 2, completed: 3, moved: 4, assigned: 1, reopened: 1, other: 1, overdue: 2 },
  previous: { ...zero, changes: 9, tasks: 5, completed: 4 },
  days: [{ day: '2026-12-20', count: 8 }, { day: '2026-12-21', count: 4 }],
  statuses: [{ category: 'IN_PROGRESS', tasks: 4 }, { category: 'DONE', tasks: 1 }],
  projects: [{ project: PROJECT, changes: 9 }, ...Array.from({ length: 6 }, (_, i) => ({ project: { ...PROJECT, id: `x${i}`, name: `Project ${i}` }, changes: 1 }))],
  insights: [{ code: 'OVERDUE', count: 2, of: 5 }, { code: 'MORE_FINISHED', completed: 3, created: 2 }],
};

let requests: URL[];
let answers: Record<string, (q: URLSearchParams) => unknown>;
const asked = (path: string) => requests.filter((u) => u.pathname.endsWith(path)).map((u) => Object.fromEntries(u.searchParams));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T08:00:00.000Z')); // Monday, noon in Muscat
  localStorage.clear();
  requests = [];
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  answers = {
    '/config': () => ({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } }),
    '/projects': () => ({ data: [PROJECT, { ...PROJECT, id: 'p2', name: 'Fabrikam', code: 'FAB' }] }),
    '/activity/people': () => ({ data: [{ id: 'u1', name: 'Omar Ahmed' }, { id: 'u2', name: 'Hana Ali' }] }),
    '/departments': () => ({ data: [] }),
    '/activity/summary': () => ({ data: overview }),
    '/activity/feed': (q) => (q.get('taskId') ? { data: [line('c2'), line('c1', { action: 'CREATED', meta: null })], next: null } : q.get('before') ? { data: [line('old', { createdAt: '2026-12-16T06:00:00.000Z', task: { id: 't9', key: 'CON-9', title: 'Older' } })], next: null } : { data: [line('a1')], next: 'a1' }),
    '/activity/tasks': (q) => (q.get('cursor') ? { data: [taskRow(26)], next: null, total: 26 } : { data: Array.from({ length: 25 }, (_, i) => taskRow(i + 1)), next: 'more', total: 26 }),
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const u = new URL(String(input), 'http://test.local');
    requests.push(u);
    const path = Object.keys(answers).find((p) => u.pathname.endsWith(p));
    return json(path ? answers[path]!(u.searchParams) : { data: [] });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Where() {
  return <output data-testid="where">{useLocation().search}</output>;
}
function renderPage(at = '/activity') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <ActivityPage />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const where = () => new URLSearchParams(screen.getByTestId('where').textContent!);
const tile = (name: RegExp) => screen.findByRole('button', { name });

describe('Activity — figures for a period', () => {
  it('opens on the last 7 days: the figures, each against the days before, in words', async () => {
    renderPage();
    expect(await tile(/^Changes: 12\. 3 more than before\./)).toHaveAttribute('aria-pressed', 'true');
    expect(await tile(/^Tasks worked on: 5\. Same as before\./)).toBeInTheDocument();
    expect(await tile(/^Completed: 3\. 1 fewer than before\./)).toBeInTheDocument();
    expect(await tile(/^Overdue: 2 of the tasks worked on\./)).toBeInTheDocument();
    expect(asked('/activity/summary')).toEqual([{ from: '2026-12-15', to: '2026-12-21' }]);
    expect(asked('/activity/feed')).toEqual([{ from: '2026-12-15', to: '2026-12-21' }]);
    expect(screen.getByText(/Before: 8 Dec – 14 Dec 2026\./)).toHaveTextContent('Completed leaves out reopenings. Overdue counts only the tasks worked on.');
  });

  it('the period drives the figures and the list, and stays in the address', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Last 30 days' }));
    await waitFor(() => expect(asked('/activity/feed').at(-1)).toEqual({ from: '2026-11-22', to: '2026-12-21' }));
    expect(asked('/activity/summary').at(-1)).toEqual({ from: '2026-11-22', to: '2026-12-21' });
    expect(where().get('period')).toBe('last30');
  });

  it('days of one’s own: two date boxes, shown only when they make sense', async () => {
    renderPage('/activity?from=2026-10-01&to=2026-10-31');
    await waitFor(() => expect(asked('/activity/summary').at(-1)).toEqual({ from: '2026-10-01', to: '2026-10-31' }));
    const to = screen.getByLabelText('To');
    await userEvent.clear(to);
    await userEvent.type(to, '2026-09-01');
    expect(screen.getByRole('alert')).toHaveTextContent('The first day must be on or before the last.');
    expect(screen.getByRole('button', { name: 'Show these days' })).toBeDisabled();
    await userEvent.clear(to);
    await userEvent.type(to, '2026-10-15');
    await userEvent.click(screen.getByRole('button', { name: 'Show these days' }));
    await waitFor(() => expect(asked('/activity/summary').at(-1)).toEqual({ from: '2026-10-01', to: '2026-10-15' }));
  });

  it('a kind’s tile is the kind filter: on, off again, and shown as a chip', async () => {
    renderPage();
    await userEvent.click(await tile(/^Completed: 3\. /));
    await waitFor(() => expect(asked('/activity/feed').at(-1)).toMatchObject({ kind: 'COMPLETED' }));
    expect(await tile(/^Completed: 3\. /)).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('list', { name: 'Filters in use' })).getByText('Completed')).toBeInTheDocument();
    await userEvent.click(await tile(/^Completed: 3\. /));
    expect(where().get('kind')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Filters in use' })).toBeNull();
  });

  it('Overdue opens the Tasks view on the late ones', async () => {
    renderPage();
    await userEvent.click(await tile(/^Overdue: 2/));
    await waitFor(() => expect(asked('/activity/tasks').at(-1)).toMatchObject({ status: 'OVERDUE' }));
    expect(screen.getByRole('button', { name: 'Tasks' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Activity — filters', () => {
  it('search, project and person reach the figures and the list; chips take them off, and Clear all everything', async () => {
    renderPage();
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search activity' }), 'crane ');
    await waitFor(() => expect(asked('/activity/summary').at(-1)).toMatchObject({ q: 'crane' }));
    expect(screen.getByRole('searchbox', { name: 'Search activity' })).toHaveValue('crane '); // still typing
    await userEvent.click(screen.getByRole('button', { name: /^Filter by project/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Fabrikam/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Filter by person/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Hana Ali/ }));
    await waitFor(() => expect(asked('/activity/feed').at(-1)).toMatchObject({ q: 'crane', projectId: 'p2', userId: 'u2' }));
    expect(asked('/activity/summary').at(-1)).toMatchObject({ q: 'crane', projectId: 'p2', userId: 'u2' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove Fabrikam' }));
    expect(where().get('project')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(where().toString()).toBe('');
    expect(screen.getByRole('searchbox', { name: 'Search activity' })).toHaveValue('');
  });

  it('two changes close together both hold: a chip taken off while a search is typed', async () => {
    renderPage('/activity?kind=MOVED');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Moved' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search activity' }), 'crane');
    await waitFor(() => expect(where().get('q')).toBe('crane'));
    expect(where().get('kind')).toBeNull();
  });

  it('a project or a person not on this reader’s lists is no filter', async () => {
    renderPage('/activity?project=elsewhere&person=stranger');
    await screen.findByText('CON-1');
    await waitFor(() => expect(asked('/activity/feed').at(-1)).toEqual({ from: '2026-12-15', to: '2026-12-21' }));
    expect(screen.queryByRole('list', { name: 'Filters in use' })).toBeNull();
  });

  it('the calendar follows them too, and says its dates are its own', async () => {
    renderPage('/activity?project=p2&q=crane&status=BLOCKED');
    await userEvent.click(await screen.findByRole('button', { name: 'Calendar' }));
    expect(screen.getByText(/The calendar has its own dates/)).toBeInTheDocument();
    await waitFor(() => expect(asked('/activity').find((q) => q.day)).toMatchObject({ day: '2026-12-21', projectId: 'p2', q: 'crane', status: 'BLOCKED' }));
  });
});

describe('Activity — trends and breakdowns', () => {
  it('the trend has every number as a table, and the facts are in words', async () => {
    renderPage();
    const trend = await screen.findByRole('region', { name: 'Changes each day' });
    expect(within(trend).getByRole('table')).toHaveTextContent('20 Dec 2026821 Dec 20264');
    const facts = screen.getByRole('region', { name: 'Worth knowing' });
    expect(within(facts).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['2 of the 5 tasks worked on are overdue.', 'More was finished than created: 3 finished, 2 created.']);
  });
  it('a status shows its tasks; a project narrows the page; more projects on request', async () => {
    renderPage();
    const projects = await screen.findByRole('region', { name: 'Changes by project' });
    expect(within(projects).getAllByRole('listitem')).toHaveLength(6);
    await userEvent.click(within(projects).getByRole('button', { name: 'Show all 7 projects' }));
    expect(within(projects).getAllByRole('listitem')).toHaveLength(7);
    await userEvent.click(within(projects).getByRole('button', { name: /^Contoso: 9 changes, 60%/ }));
    expect(where().get('project')).toBe('p1');
    const statuses = screen.getByRole('region', { name: 'Tasks worked on, by status now' });
    await userEvent.click(within(statuses).getByRole('button', { name: /^In Progress: 4 tasks, 80%/ }));
    expect(where().get('status')).toBe('IN_PROGRESS');
    await waitFor(() => expect(asked('/activity/tasks').at(-1)).toMatchObject({ projectId: 'p1', status: 'IN_PROGRESS' }));
  });
  it('can be folded away, and stays so', async () => {
    const first = renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Hide trends and breakdowns' }));
    expect(screen.queryByRole('region', { name: 'Changes by project' })).toBeNull();
    first.unmount();
    renderPage();
    expect(await screen.findByRole('button', { name: 'Show trends and breakdowns' })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Activity — the Tasks view', () => {
  const openTasks = async () => {
    renderPage();
    await userEvent.click(await tile(/^Tasks worked on: 5/));
    return screen.findByRole('region', { name: 'Tasks that changed' });
  };
  it('each task once, 25 at a time, and the choice is remembered', async () => {
    const list = await openTasks();
    expect(within(list).getByText('26 tasks changed in this period, the latest change first')).toBeInTheDocument();
    expect(within(list).getByText('Showing 25 of 26')).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Show more' }));
    expect(await within(list).findByRole('button', { name: 'CON-26: Task 26' })).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(localStorage.getItem('mico360.u.me.activity.view')).toBe('tasks');
  });
  it('a row says its latest change, and opens to all its changes in the period', async () => {
    const list = await openTasks();
    const row = within(list).getByRole('button', { name: 'CON-1: Task 1' }).closest('li')!;
    expect(row).toHaveTextContent(/Omar Ahmed moved/);
    const more = within(row).getByRole('button', { name: '2 changes to CON-1 in this period' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    const changes = await within(row).findByRole('list', { name: 'Changes to CON-1' });
    expect(within(changes).getAllByRole('listitem')).toHaveLength(2);
    expect(asked('/activity/feed').at(-1)).toEqual({ from: '2026-12-15', to: '2026-12-21', taskId: 't1' });
  });
  it('late by the site’s one rule: never while it waits for approval', async () => {
    answers['/activity/tasks'] = () => ({ data: [taskRow(1, { dueDate: '2026-12-18T00:00:00.000Z' }), taskRow(2, { dueDate: '2026-12-18T00:00:00.000Z', approvalRequestedAt: '2026-12-19T00:00:00.000Z' })], next: null, total: 2 });
    const list = await openTasks();
    expect(within(list).getAllByText(/^Overdue · /)).toHaveLength(1);
    expect(within(list).getByText(/^Due 18 Dec/)).toBeInTheDocument();
  });
  it('nothing in the period: offers a longer one; nothing for the filters: offers to take them off', async () => {
    answers['/activity/tasks'] = () => ({ data: [], next: null, total: 0 });
    renderPage();
    await userEvent.click(await tile(/^Tasks worked on: 5/));
    await userEvent.click(await screen.findByRole('button', { name: 'Show the last 30 days' }));
    expect(where().get('period')).toBe('last30');
    await userEvent.click(await tile(/^Moved: 4\. /));
    await userEvent.click(await screen.findByRole('button', { name: 'Show all activity' }));
    expect(where().get('kind')).toBeNull();
  });
});

describe('Activity — the list', () => {
  it('goes on with older changes', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('CON-9')).toBeInTheDocument();
    expect(screen.getByText('CON-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });
  it('an old saved view still works, and an unknown one is the list', async () => {
    localStorage.setItem('mico360.u.me.activity.view', 'grid');
    renderPage();
    expect(await screen.findByText('CON-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  });
});
