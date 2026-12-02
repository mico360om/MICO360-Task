import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MyTasksPage } from './MyTasksPage';
import { useAuthStore } from '../stores/auth-store';
import { writeRemembered, readRemembered } from '../lib/remembered-list';

// 1.26.1 (owner, 2 Dec: "Remember and update"): the live Error log had My Tasks taking ~4.1 s to show —
// it waited for the whole list. Now it shows the person's last list at once, says it is updating, and the
// fresh list replaces it.
const task = (id: string, title: string) => ({ id, key: `MICO-${id}`, title, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
let answer: (v: Response) => void;

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ user: { id: 'u1', roles: ['EMPLOYEE'] } as never });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/tasks/mine')) return new Promise<Response>((r) => { answer = r; });
    return json({ data: [] });
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null } as never);
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MyTasksPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('My Tasks: the last list at once, then the fresh one', () => {
  it('shows the remembered list before the server answers, saying it is updating', async () => {
    writeRemembered('u1', 'my-tasks', [task('1', 'Yesterday’s report')]);
    renderPage();
    expect(await screen.findByText('Yesterday’s report')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: /updating/i })).toBeInTheDocument();
    answer(json({ data: [task('1', 'Yesterday’s report'), task('2', 'New inspection')] }));
    expect(await screen.findByText('New inspection')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('status', { name: /updating/i })).not.toBeInTheDocument());
    // …and keeps the fresh one for next time.
    await waitFor(() => expect(readRemembered('u1', 'my-tasks', Array.isArray)?.length).toBe(2));
  });

  it('a first visit (nothing remembered) waits for the list as before', async () => {
    renderPage();
    expect(screen.queryByText('New inspection')).not.toBeInTheDocument();
    answer(json({ data: [task('2', 'New inspection')] }));
    expect(await screen.findByText('New inspection')).toBeInTheDocument();
  });
});
