import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MyTasksPage } from './MyTasksPage';
import { useAuthStore } from '../stores/auth-store';

// Speed and ease-of-use check (18 Dec 2026, items 6 and 7): My Tasks opened on everything — finished work from
// months ago at the top — and drew every row. It opens on Open (overdue first), has a "Due today" chip, keeps the
// person's own choice, and draws 50 rows at a time.

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}
const task = (id: string, title: string, o: Record<string, unknown> = {}) => ({
  id, key: `MICO-${id}`, title, description: null, projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', position: 0, priority: 'NORMAL',
  startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', ...o,
});
let TASKS: ReturnType<typeof task>[];
const SMALL = () => [
  task('1', 'Finished in August', { columnCategory: 'DONE', completedAt: '2026-08-02T08:00:00.000Z', dueDate: '2026-08-01T00:00:00.000Z' }),
  task('2', 'Due today work', { dueDate: '2026-11-10T00:00:00.000Z' }),
  task('3', 'Late work', { dueDate: '2026-11-03T00:00:00.000Z' }),
  task('4', 'Later work', { dueDate: '2026-11-20T00:00:00.000Z' }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T06:00:00Z'));
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['EMPLOYEE'] }, accessToken: 'at', refreshToken: 'rt' });
  TASKS = SMALL();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/tasks/mine')) return json({ data: TASKS });
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: 'x', companyName: 'y', serverTime: '' } });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MyTasksPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const chip = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`) });
const titles = () => within(screen.getByRole('region', { name: 'Your tasks' })).getAllByRole('button', { name: /work|August|Task \d+/ }).map((b) => b.textContent);

describe('My Tasks opens on what is still to do', () => {
  it('a first visit: Open (finished work left out), overdue first; All and Completed one tap away', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Your tasks' });
    expect(chip('Open')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('All')).toHaveAttribute('aria-pressed', 'false');
    expect(titles()).toEqual(['Late work', 'Due today work', 'Later work']);
    await userEvent.click(chip('All'));
    await waitFor(() => expect(titles()).toContain('Finished in August'));
    await userEvent.click(chip('Completed'));
    await waitFor(() => expect(titles()).toEqual(['Finished in August']));
  });

  it('a "Due today" chip: today’s unfinished tasks', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Your tasks' });
    expect(chip('Due today')).toHaveTextContent('1');
    await userEvent.click(chip('Due today'));
    expect(chip('Due today')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(titles()).toEqual(['Due today work']));
  });

  it('keeps the person’s own choice: someone who picked All finds All next time', async () => {
    const first = renderPage();
    await screen.findByRole('region', { name: 'Your tasks' });
    await userEvent.click(chip('All'));
    first.unmount();
    renderPage();
    await screen.findByRole('region', { name: 'Your tasks' });
    expect(chip('All')).toHaveAttribute('aria-pressed', 'true');
    expect(titles()).toContain('Finished in August');
  });
});

describe('My Tasks draws 50 rows at a time', () => {
  const many = () => Array.from({ length: 120 }, (_, i) => task(String(100 + i), `Task ${100 + i}`, { dueDate: '2026-11-20T00:00:00.000Z' }));
  const rows = () => within(screen.getByRole('region', { name: 'Your tasks' })).getAllByRole('button', { name: /^Task \d+$/ }).length;

  it('grid: 50, then "Show 50 more", then the last 20', async () => {
    TASKS = many();
    renderPage();
    await screen.findByRole('region', { name: 'Your tasks' });
    expect(rows()).toBe(50);
    await userEvent.click(screen.getByRole('button', { name: 'Show 50 more' }));
    expect(rows()).toBe(100);
    await userEvent.click(screen.getByRole('button', { name: 'Show 20 more' }));
    expect(rows()).toBe(120);
    expect(screen.queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull();
    // The count still says every task.
    expect(screen.getByText(/Showing/).textContent).toMatch(/120/);
  });

  it('table: 50 rows too, with the same button', async () => {
    TASKS = many();
    renderPage();
    await screen.findByRole('region', { name: 'Your tasks' });
    await userEvent.click(screen.getByRole('button', { name: 'Table view' }));
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row').length).toBe(51); // the header row + 50
    await userEvent.click(screen.getByRole('button', { name: 'Show 50 more' }));
    expect(within(screen.getByRole('table')).getAllByRole('row').length).toBe(101);
  });
});
