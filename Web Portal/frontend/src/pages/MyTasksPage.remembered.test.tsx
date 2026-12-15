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

// 15 Dec 2026 (live Error log: "The page jumped around" on /my-tasks, 1.39.1): the remembered list shows at once, but the
// boxes above it — To approve, and Checklist items for me — came with their own answers a moment later and pushed the
// whole list down (measured: 0.11 on a phone with one checklist item). While they load, they keep the room they took
// last time on this device; once both have answered, the room they take now is remembered.
describe('My Tasks: the boxes above the list keep their room while they load', () => {
  it('holds the height they had last time until both have answered, then remembers it', async () => {
    let checklist: (v: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/me/checklist-items')) return new Promise<Response>((r) => { checklist = r; });
      return json({ data: [] });
    }));
    localStorage.setItem('mico360.h.my-tasks-top.u1', '176');
    renderPage();
    const slot = await screen.findByTestId('my-tasks-top');
    expect(slot.style.minHeight).toBe('176px');
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0);
    checklist(json({ data: [] }));
    await waitFor(() => expect(slot.style.minHeight).toBe(''));
    // Nothing above the list this time: nothing is held next time.
    await waitFor(() => expect(localStorage.getItem('mico360.h.my-tasks-top.u1')).toBe('0'));
  });
});

// 15 Dec 2026: a first visit on this device (the boxes' room not known yet): the list waits for their answers too —
// at most two seconds — so nothing shows and then moves; a device that knows the room (even "none") never waits.
describe('My Tasks, a first visit: the list waits for the boxes above it', () => {
  it('shows the list only once the boxes above it have answered', async () => {
    let checklist: (v: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/me/checklist-items')) return new Promise<Response>((r) => { checklist = r; });
      if (String(url).includes('/tasks/mine')) return json({ data: [task('2', 'New inspection')] });
      return json({ data: [] });
    }));
    renderPage();
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText('New inspection')).not.toBeInTheDocument();
    checklist(json({ data: [] }));
    expect(await screen.findByText('New inspection')).toBeInTheDocument();
  });

  it('a device that knows the room (here: none) shows the remembered list at once', async () => {
    localStorage.setItem('mico360.h.my-tasks-top.u1', '0');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/me/checklist-items')) return new Promise<Response>(() => {});
      if (String(url).includes('/tasks/mine')) return json({ data: [task('2', 'New inspection')] });
      return json({ data: [] });
    }));
    renderPage();
    expect(await screen.findByText('New inspection')).toBeInTheDocument();
  });

  it('never more than two seconds', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/me/checklist-items')) return new Promise<Response>(() => {});
      if (String(url).includes('/tasks/mine')) return json({ data: [task('2', 'New inspection')] });
      return json({ data: [] });
    }));
    renderPage();
    expect(await screen.findByText('New inspection', undefined, { timeout: 4000 })).toBeInTheDocument();
  });
});
