import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DashboardPage } from './DashboardPage';
import { useAuthStore } from '../stores/auth-store';
import type { DashboardLayout, MyLayoutAnswer } from '../api/dashboard';
import { builtInLayout } from '../lib/dashboard-layout';

vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), io: { on: vi.fn() } }) }));

// 1.23.4 Smarter Dashboard — the widgets in each person's arrangement, and "Customize dashboard": move by
// handle or Move up / Move down (said aloud), show/hide, Small/Wide, Done saves to the account, Reset to
// default; an administrator also arranges and saves the two defaults.
type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
let mine: MyLayoutAnswer;
let canApprove = false;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const answerOf = (layout: DashboardLayout, o: Partial<MyLayoutAnswer> = {}): MyLayoutAnswer => ({ layout, customized: false, group: 'everyone', widgets: layout.widgets.map((w) => w.id), defaultLayout: layout, ...o });

function signIn(admin: boolean) {
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: admin ? 'admin' : 'emp', roles: admin ? ['ADMIN'] : ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
}

beforeEach(() => {
  calls = [];
  canApprove = false;
  // An employee who approves nothing: the server leaves Approvals out of their arrangement.
  mine = answerOf({ widgets: builtInLayout(false).widgets.filter((w) => w.id !== 'approvals' && w.id !== 'your-day') });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/users/me/dashboard-layout')) {
        if (method === 'PUT') mine = { ...mine, layout: body.layout ?? mine.defaultLayout, customized: body.layout !== null };
        return json({ data: mine });
      }
      if (url.endsWith('/settings/dashboard-default')) {
        if (method === 'PUT') return json({ data: { admins: builtInLayout(true), everyone: body.layout ?? builtInLayout(false) } });
        return json({ data: { admins: builtInLayout(true), everyone: { widgets: [{ id: 'activity', hidden: false, size: 'wide' }, ...builtInLayout(false).widgets.filter((w) => w.id !== 'activity')] } } });
      }
      if (url.includes('/dashboard/priorities')) return json({ data: { today: '2026-11-06', timeZone: 'Asia/Muscat', manager: false, items: [], total: 0, counts: { all: 0, overdue: 0, today: 0, approvals: 0, blocked: 0, upcoming: 0, team: 0 }, watch: [] } });
      if (url.endsWith('/tasks/approvals')) return json({ data: { canApprove, tasks: [] } });
      if (url.endsWith('/reports/status')) return json({ data: { TODO: 1 } });
      if (url.endsWith('/reports/projects')) return json({ data: [] });
      if (url.endsWith('/tasks/mine')) return json({ data: [{ id: 't1', key: 'T-1', title: 'Mine', projectId: 'p1', columnId: 'c', priority: 'NORMAL', dueDate: null, completedAt: null, columnCategory: 'TODO' }] });
      if (url.includes('/projects')) return json({ data: [{ id: 'p1' }] });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
});

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const order = () => [...document.querySelectorAll('[data-widget]')].map((e) => e.getAttribute('data-widget'));

describe('the widgets in the person’s arrangement', () => {
  it('My Priorities Today first and wide; the hidden ones left out; the order as saved', async () => {
    signIn(false);
    mine = answerOf({ widgets: [{ id: 'activity', hidden: false, size: 'small' }, { id: 'priorities', hidden: false, size: 'wide' }, { id: 'stats', hidden: true, size: 'wide' }, { id: 'open-tasks', hidden: false, size: 'small' }, { id: 'due-soon', hidden: false, size: 'small' }] }, { customized: true });
    show();
    await waitFor(() => expect(order()).toEqual(['activity', 'priorities', 'open-tasks', 'due-soon']));
    // 1.23.8 responsive grid (two columns here): Wide takes the row; a Small one alone before it stretches to fill its row.
    expect(document.querySelector('[data-widget="priorities"]')!.getAttribute('data-span')).toBe('2');
    expect(document.querySelector('[data-widget="activity"]')!.getAttribute('data-span')).toBe('2');
    expect(document.querySelector('[data-widget="open-tasks"]')!.getAttribute('data-span')).toBe('1');
    expect(document.querySelector('[data-widget="due-soon"]')!.getAttribute('data-span')).toBe('1');
    expect(screen.queryByTestId('stat-tiles')).toBeNull();
  });

  it('Approvals only for people who can approve; the charts only for administrators', async () => {
    signIn(false);
    mine = answerOf({ widgets: [...builtInLayout(false).widgets, { id: 'status-chart', hidden: false, size: 'small' }] });
    show();
    await waitFor(() => expect(order()).toEqual(['your-day', 'priorities', 'stats', 'open-tasks', 'due-soon', 'activity']));
  });

  it('the account’s arrangement can’t be read: the built-in default (never an empty page)', async () => {
    signIn(true);
    const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const base = f.getMockImplementation() as (input: string, init?: RequestInit) => Promise<Response>;
    f.mockImplementation(async (input: string, init?: RequestInit) => (String(input).endsWith('/dashboard-layout') ? json({ error: { code: 'X', message: 'down' } }, 500) : base(input, init)));
    canApprove = true;
    show();
    await waitFor(() => expect(order()).toEqual(['your-day', 'priorities', 'stats', 'status-chart', 'completion', 'approvals', 'due-soon', 'activity']));
  });
});

describe('Customize dashboard', () => {
  it('Move down (said aloud), hide, Wide — then Done saves it to the account', async () => {
    signIn(false);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Customize dashboard' }));
    const panel = await screen.findByTestId('customize-panel');
    expect(within(panel).queryByRole('group', { name: 'Arranging' })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Move My Priorities Today down' }));
    expect(within(panel).getByText('My Priorities Today moved to position 2 of 5.')).toHaveAttribute('aria-live', 'polite');
    await userEvent.click(within(panel).getByRole('button', { name: 'Hide Recent activity' }));
    expect(within(panel).getByText('Recent activity hidden.')).toHaveAttribute('aria-live', 'polite');
    await userEvent.click(within(within(panel).getByRole('group', { name: 'Due soon size' })).getByRole('button', { name: 'Wide' }));
    // The page shows it as it will be.
    expect(order()).toEqual(['stats', 'priorities', 'open-tasks', 'due-soon']);
    await userEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/users/me/dashboard-layout'))).toHaveLength(1));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toEqual({
      layout: {
        widgets: [
          { id: 'stats', hidden: false, size: 'wide' },
          { id: 'priorities', hidden: false, size: 'wide' },
          { id: 'open-tasks', hidden: false, size: 'small' },
          { id: 'due-soon', hidden: false, size: 'wide' },
          { id: 'activity', hidden: true, size: 'small' },
        ],
      },
    });
    await waitFor(() => expect(screen.queryByTestId('customize-panel')).toBeNull());
    expect(screen.getByText('Your dashboard is saved.')).toBeInTheDocument();
  });

  it('Cancel leaves it as it was; Reset to default then Done sends “back to the default” (null)', async () => {
    signIn(false);
    mine = answerOf({ widgets: [...builtInLayout(false).widgets].reverse() }, { customized: true, defaultLayout: builtInLayout(false) });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Customize dashboard' }));
    await userEvent.click(await screen.findByRole('button', { name: /Move Recent activity down/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(order()).toEqual(['activity', 'due-soon', 'open-tasks', 'stats', 'priorities', 'your-day']));
    await userEvent.click(screen.getByRole('button', { name: 'Customize dashboard' }));
    await userEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(order()).toEqual(['your-day', 'priorities', 'stats', 'open-tasks', 'due-soon', 'activity']);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ layout: null }));
  });

  it('an administrator arranges the default for everyone else (no admin charts listed) and saves it for everyone', async () => {
    signIn(true);
    canApprove = true;
    mine = answerOf(builtInLayout(true), { group: 'admins' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Customize dashboard' }));
    const panel = await screen.findByTestId('customize-panel');
    const arranging = within(panel).getByRole('group', { name: 'Arranging' });
    expect(within(arranging).getByRole('radio', { name: 'My dashboard' })).toBeChecked();
    await userEvent.click(within(arranging).getByRole('radio', { name: 'Default for everyone else' }));
    await waitFor(() => expect(within(panel).getAllByRole('listitem').map((li) => li.getAttribute('data-widget-row'))).toEqual(['activity', 'your-day', 'priorities', 'stats', 'open-tasks', 'approvals', 'due-soon']));
    expect(within(panel).getByText(/People who never customized/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Move Recent activity down' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Save as the default for everyone else' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/settings/dashboard-default'))).toHaveLength(1));
    const put = calls.find((c) => c.method === 'PUT' && c.url.endsWith('/settings/dashboard-default'))!;
    expect(put.body).toMatchObject({ group: 'everyone' });
    expect((put.body as { layout: DashboardLayout }).layout.widgets.map((w) => w.id)).toEqual(['your-day', 'activity', 'priorities', 'stats', 'open-tasks', 'approvals', 'due-soon']);
    expect(await screen.findByText('Saved the default for everyone else.')).toBeInTheDocument();
    // Their own arrangement was not touched.
    expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/users/me/dashboard-layout'))).toBe(false);
  });

  it('Done without a change keeps following the default (nothing saved as their own); focus goes to the panel, and back to the button', async () => {
    signIn(false);
    show();
    const button = await screen.findByRole('button', { name: 'Customize dashboard' });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(screen.getByRole('heading', { name: 'Customize dashboard' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ layout: null }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Customize dashboard' })).toHaveFocus());
  });

  it('Cancel puts the focus back on the button', async () => {
    signIn(false);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Customize dashboard' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Customize dashboard' })).toHaveFocus();
  });

  it('while the arrangement can’t be read, Customize waits (it would save the built-in default over theirs)', async () => {
    signIn(false);
    const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const base = f.getMockImplementation() as (input: string, init?: RequestInit) => Promise<Response>;
    f.mockImplementation(async (input: string, init?: RequestInit) => (String(input).endsWith('/dashboard-layout') ? json({ error: { code: 'X', message: 'down' } }, 500) : base(input, init)));
    show();
    await waitFor(() => expect(order().length).toBeGreaterThan(0));
    expect(screen.getByRole('button', { name: 'Customize dashboard' })).toBeDisabled();
  });

  it('a save that fails says so and keeps the panel open', async () => {
    signIn(false);
    const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const base = f.getMockImplementation() as (input: string, init?: RequestInit) => Promise<Response>;
    f.mockImplementation(async (input: string, init?: RequestInit) => (init?.method === 'PUT' ? json({ error: { code: 'X', message: 'down' } }, 500) : base(input, init)));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Customize dashboard' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the arrangement. Please try again.');
    expect(screen.getByTestId('customize-panel')).toBeInTheDocument();
  });
});

// 1.25.3 (Error log "The page jumped around" on the Dashboard, CLS 0.28): while the person's arrangement is on its
// way, the page never guesses with the default (whose widgets then jumped when the real one came).
describe('1.25.3 no jump while the arrangement loads', () => {
  const holdLayout = () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (i: string, init?: RequestInit) => Promise<Response>;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith('/users/me/dashboard-layout') && (init?.method ?? 'GET') === 'GET') await held;
      return base(input, init);
    });
    return () => release();
  };
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* none */
    }
  });

  it('a first visit: placeholders, not the default widgets, until the arrangement comes', async () => {
    signIn(false);
    mine = answerOf({ widgets: [{ id: 'activity', hidden: false, size: 'wide' }, { id: 'open-tasks', hidden: false, size: 'small' }] }, { customized: true });
    const release = holdLayout();
    show();
    expect(await screen.findByTestId('dashboard-widgets-loading')).toBeInTheDocument();
    expect(order()).toEqual([]);
    release();
    await waitFor(() => expect(order()).toEqual(['activity', 'open-tasks']));
    expect(screen.queryByTestId('dashboard-widgets-loading')).toBeNull();
  });

  it('a return visit: the arrangement remembered on this device shows at once, before the request answers', async () => {
    signIn(false);
    mine = answerOf({ widgets: [{ id: 'activity', hidden: false, size: 'wide' }, { id: 'open-tasks', hidden: false, size: 'small' }] }, { customized: true });
    show();
    await waitFor(() => expect(order()).toEqual(['activity', 'open-tasks']));
    // Next visit (a new page load), the server slow to answer.
    cleanup();
    const release = holdLayout();
    show();
    await waitFor(() => expect(order()).toEqual(['activity', 'open-tasks']));
    expect(screen.queryByTestId('dashboard-widgets-loading')).toBeNull();
    release();
  });

  it('another person on the same device never gets the first person’s arrangement', async () => {
    signIn(false);
    mine = answerOf({ widgets: [{ id: 'activity', hidden: false, size: 'wide' }] }, { customized: true });
    show();
    await waitFor(() => expect(order()).toEqual(['activity']));
    cleanup();
    useAuthStore.getState().setSession({ user: { id: 'u2', email: 'b@b.c', username: 'other', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
    const release = holdLayout();
    show();
    expect(await screen.findByTestId('dashboard-widgets-loading')).toBeInTheDocument();
    release();
  });
});

describe('1.25.3 no jump when the approvals answer comes later', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* none */
    }
  });

  it('with Approvals in the arrangement, the widgets wait for the approvals answer (no box that appears, then goes)', async () => {
    signIn(false);
    canApprove = false;
    mine = answerOf({ widgets: [{ id: 'approvals', hidden: false, size: 'small' }, { id: 'open-tasks', hidden: false, size: 'small' }, { id: 'activity', hidden: false, size: 'wide' }] }, { customized: true });
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (i: string, init?: RequestInit) => Promise<Response>;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith('/tasks/approvals')) await held;
      return base(input, init);
    });
    show();
    // The arrangement is known, the approvals answer isn't yet: still the placeholders.
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/users/me/dashboard-layout'))).toBe(true));
    expect(await screen.findByTestId('dashboard-widgets-loading')).toBeInTheDocument();
    expect(order()).toEqual([]);
    release();
    await waitFor(() => expect(order()).toEqual(['open-tasks', 'activity']));
  });
});

// 15 Dec 2026 (live Error log: "The page jumped around" on /dashboard, 1.39.1; measured on a first visit: 0.06 at a
// computer's width, 0.35 on a phone): My Priorities Today starts as four placeholder rows and grows to its real length,
// pushing every widget below it down. Where this device doesn't know its height yet (a first visit), the widgets wait
// for the priorities answer too — at most two seconds, as for the approvals answer — so they show where they stay.
describe('15 Dec 2026: no jump when the priorities answer comes later (a first visit)', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* none */
    }
  });
  const holdPriorities = () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (i: string, init?: RequestInit) => Promise<Response>;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input).includes('/dashboard/priorities')) await held;
      return base(input, init);
    });
    return () => release();
  };
  const arrangement = () => answerOf({ widgets: [{ id: 'priorities', hidden: false, size: 'wide' }, { id: 'open-tasks', hidden: false, size: 'small' }, { id: 'activity', hidden: false, size: 'small' }] }, { customized: true });

  it('a first visit: the placeholders until the priorities answer comes, then every widget at once', async () => {
    signIn(false);
    mine = arrangement();
    const release = holdPriorities();
    show();
    expect(await screen.findByTestId('dashboard-widgets-loading')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(order()).toEqual([]);
    release();
    await waitFor(() => expect(order()).toEqual(['priorities', 'open-tasks', 'activity']));
  });

  it('this device knows the list’s height (a return visit): the widgets don’t wait for it', async () => {
    signIn(false);
    localStorage.setItem('mico360.h.priorities.u1', '420');
    mine = arrangement();
    const release = holdPriorities();
    show();
    await waitFor(() => expect(order()).toEqual(['priorities', 'open-tasks', 'activity']));
    release();
  });

  it('a slow priorities answer never keeps the page empty: the widgets show after two seconds anyway', async () => {
    signIn(false);
    mine = arrangement();
    const release = holdPriorities();
    show();
    expect(await screen.findByTestId('dashboard-widgets-loading')).toBeInTheDocument();
    await waitFor(() => expect(order()).toEqual(['priorities', 'open-tasks', 'activity']), { timeout: 4000 });
    release();
  });
});

// 15 Dec 2026: the notes above the widgets — "Overdue learning — N" and "Install MICO360 Tasks on this device" — come with
// their own answers (the Learning Hub's, the browser's install offer) after the widgets are shown, and pushed them all
// down. While they are on their way they keep the room they took last time on this device; none this time → forgotten.
describe('15 Dec 2026: the notes above the widgets keep their room while they load', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* none */
    }
  });

  it('holds the room the notes took last time until the Learning Hub answers; nothing to say → nothing held next time', async () => {
    signIn(false);
    localStorage.setItem('mico360.h.priorities.u1', '420');
    localStorage.setItem('mico360.h.dashboard-notes.u1', '64');
    mine = answerOf({ widgets: [{ id: 'open-tasks', hidden: false, size: 'small' }] }, { customized: true });
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const base = (globalThis.fetch as ReturnType<typeof vi.fn>).getMockImplementation() as (i: string, init?: RequestInit) => Promise<Response>;
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith('/training/access')) {
        await held;
        return json({ data: { overdue: 0 } });
      }
      return base(input, init);
    });
    show();
    const notes = await screen.findByTestId('dashboard-notes');
    expect(notes.style.minHeight).toBe('64px');
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0);
    release();
    // No install offer in this browser: after the wait for one, nothing is held — and nothing next time.
    await waitFor(() => expect(notes.style.minHeight).toBe(''), { timeout: 5000 });
    await waitFor(() => expect(localStorage.getItem('mico360.h.dashboard-notes.u1')).toBe('0'));
  });
});
