import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppShell } from './AppShell';
import { useAuthStore } from '../stores/auth-store';

vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }) }));
// The panel itself is tested on its own: here, only what the shell hands it and how it closes.
vi.mock('./TaskDrawerContainer', () => ({
  TaskDrawerContainer: ({ taskId, focusCommentId, onClose }: { taskId: string; focusCommentId?: string | null; onClose: () => void }) => (
    <div role="dialog" aria-label={`Task ${taskId}`}>
      <span data-testid="focus-comment">{focusCommentId ?? 'none'}</span>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

function Where() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

/** Another task opened the way Next, a notification or search does: only task= changes. */
function OpenOther() {
  const [, setParams] = useSearchParams();
  return (
    <button
      type="button"
      onClick={() =>
        setParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('task', 't2');
          return next;
        })
      }
    >
      Open t2
    </button>
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { count: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } })));
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: [] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AppShell: a task opened at a comment (1.25.0 bookmarks)', () => {
  it('hands …&comment=<id> to the task panel, and closing the panel takes it off the address too', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/dashboard?view=x&task=t1&comment=c9']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route
                path="/dashboard"
                element={
                  <>
                    <div>Dashboard content</div>
                    <Where />
                  </>
                }
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('focus-comment')).toHaveTextContent('c9');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Task t1' })).toBeNull();
    expect(screen.getByTestId('search')).toHaveTextContent('?view=x');
  });

  it('review I2: opening another task (Next, a notification, search) leaves the comment behind', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/dashboard?task=t1&comment=c9']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route
                path="/dashboard"
                element={
                  <>
                    <OpenOther />
                    <Where />
                  </>
                }
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('focus-comment')).toHaveTextContent('c9');
    await userEvent.click(screen.getByRole('button', { name: 'Open t2' }));
    expect(screen.getByRole('dialog', { name: 'Task t2' })).toBeInTheDocument();
    expect(screen.getByTestId('focus-comment')).toHaveTextContent('none');
    await waitFor(() => expect(screen.getByTestId('search').textContent).not.toContain('comment='));
  });
});
