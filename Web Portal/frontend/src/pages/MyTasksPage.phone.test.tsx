import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MyTasksPage } from './MyTasksPage';
import { useAuthStore } from '../stores/auth-store';
import { windowWidth } from '../test/window-width';
import { writeUserValue } from '../lib/user-storage';

// Phone app (owner, 15 Dec 2026: "looks so big and zoomed … a real app feel"): a phone starts My Tasks on
// List — compact rows, several tasks to a screen — and a computer on Grid, until the person picks a view.
const task = (id: string, title: string) => ({ id, key: `MICO-${id}`, title, description: null, projectId: 'p1', columnId: 'c1', position: 0, priority: 'HIGH', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '' });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({ user: { id: 'u1', roles: ['EMPLOYEE'] } as never });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/tasks/mine') ? json({ data: [task('1', 'Site walk')] }) : json({ data: [] }))));
});
afterEach(() => {
  vi.unstubAllGlobals();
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

describe('My Tasks on a phone', () => {
  it('starts on List', async () => {
    windowWidth(390);
    renderPage();
    expect(await screen.findByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('a computer still starts on Grid', async () => {
    windowWidth(1280);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the person’s own choice wins on a phone too', async () => {
    windowWidth(390);
    writeUserValue('u1', 'mytasks.view', 'grid');
    renderPage();
    expect(await screen.findByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the status counts and saved views stay one line that scrolls sideways', async () => {
    windowWidth(390);
    renderPage();
    const all = await screen.findByRole('button', { name: /^All/ });
    expect(all.parentElement!.className).toContain('phone-scroll-row');
  });
});
