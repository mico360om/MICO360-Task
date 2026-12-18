import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BoardPage } from './BoardPage';
import { useAuthStore } from '../stores/auth-store';
import { userStorageKey } from '../lib/user-storage';
import { windowWidth } from '../test/window-width';

// Speed and ease-of-use check (18 Dec 2026, 4.1 item 2): on a phone the board's less-used buttons fold into one
// "More board options" button, so the first card is near the top. Tablets and computers keep the toolbar as it was.
vi.mock('../lib/useBoardRealtime', () => ({ useBoardRealtime: () => {} }));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
const project = (id: string, code: string, name: string) => ({
  id, code, name, number: null, description: null, clientName: null, status: 'ACTIVE', priority: 'HIGH', color: '#8B1E1E', icon: null, imageUrl: null, ownerId: 'u9', startDate: null, targetDate: null, createdAt: '', updatedAt: '',
});

beforeEach(() => {
  localStorage.clear();
  useAuthStore.getState().setSession({ user: { id: 'u1', email: 'a@b.c', username: 'ada', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
  localStorage.setItem(userStorageKey('u1', 'board.projectId'), 'p1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u.endsWith('/config')) return json({ data: { timeZone: 'UTC', productName: 'x', companyName: 'y', serverTime: new Date().toISOString() } });
      if (u.includes('/columns')) return json({ data: [{ id: 'c1', projectId: 'p1', name: 'To Do', category: 'TODO', position: 0, color: '', enabled: true }] });
      if (u.includes('/members')) return json({ data: [] });
      if (u.includes('/tasks?')) return json({ data: [] });
      if (u.endsWith('/projects')) return json({ data: [project('p1', 'MICO', 'MICO360 Platform'), project('p2', 'OPS', 'Operations')] });
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/board']}>
        <BoardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Kanban board on a phone: one “More board options” button', () => {
  it('a phone: Select, Board/Table, column width and Download PDF wait behind the button; it opens and closes them', async () => {
    windowWidth(390);
    renderPage();
    const more = await screen.findByRole('button', { name: 'More board options' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Show the board as' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download PDF' })).toBeNull();
    // Day / Month and the date stay out (they are the board's main choice).
    expect(screen.getByRole('group', { name: 'Show the board for' })).toBeInTheDocument();
    await userEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(more.getAttribute('aria-controls')!)!;
    expect(within(panel).getByRole('button', { name: 'Select' })).toBeInTheDocument();
    expect(within(panel).getByRole('group', { name: 'Show the board as' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    await userEvent.click(more);
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
  });

  it('a computer: no such button — the toolbar is as it was', async () => {
    windowWidth(1440);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Select' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Show the board as' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More board options' })).toBeNull();
  });
});
